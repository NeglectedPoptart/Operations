"use server";

import { revalidatePath } from "next/cache";
import { canOpenPage } from "@/lib/pageAccess";
import { createClient } from "@/lib/supabase/server";
import { fillColdAges, readColdInventoryBuffer, replaceColdInventory, saveColdSnapshot } from "@/lib/coldInventoryImport";
import { listXlsxAttachments } from "@/lib/agents/graph";
import type { ColdInventoryItem, ColdInventoryStatus } from "@/lib/types";
import type { ParsedColdInventoryItem } from "@/lib/coldInventoryParse";

function revalidateAll() {
  revalidatePath("/warehouse/cold-inventory");
  revalidatePath("/");
}

export interface ColdInventoryXlsxResult {
  items: ParsedColdInventoryItem[];
  reportDate: string | null; // YYYY-MM-DD, from the report's own "Date:" line
  customer: string | null;
  fileName: string;
}

// Reads the cold storage "Inventory Report" .xlsx - the same pivot report that used to be copied
// and pasted - into the line items the import shows for review. Nothing is saved here.
export async function readColdInventoryXlsx(formData: FormData): Promise<ColdInventoryXlsxResult | { error: string }> {
  const file = formData.get("file");
  if (!(file instanceof Blob)) return { error: "No file received." };
  const fileName = file instanceof File ? file.name : "inventory.xlsx";
  if (/\.xls$/i.test(fileName)) return { error: "That is an old .xls file - open it in Excel and Save As .xlsx, then upload that." };

  const read = await readColdInventoryBuffer(await file.arrayBuffer());
  if ("error" in read) return read;
  return { ...read, fileName };
}

// Full-replace import, reviewed fresh every day (see replaceColdInventory).
export async function importColdInventory(items: ParsedColdInventoryItem[], reportDate?: string | null): Promise<ColdInventoryItem[]> {
  const supabase = await createClient();
  const rows = await replaceColdInventory(supabase, items, reportDate);
  revalidateAll();
  return rows;
}

// "Apply anyway" on an emailed report that was held back (older report, or a second file for a
// date already loaded). Uses the lines saved with that email.
export async function applyColdInventoryEmail(importId: string): Promise<{ count: number } | { error: string }> {
  const supabase = await createClient();
  const { data: row, error } = await supabase.from("cold_inventory_imports").select("items, report_date").eq("id", importId).maybeSingle();
  if (error || !row) return { error: error?.message ?? "That email is no longer on file." };
  const items = (row.items ?? []) as ParsedColdInventoryItem[];
  if (items.length === 0) return { error: "That email has no inventory lines saved." };
  try {
    await replaceColdInventory(supabase, items, (row.report_date as string | null) ?? null);
    await supabase.from("cold_inventory_imports").update({ status: "applied", note: "Applied by hand." }).eq("id", importId);
    revalidateAll();
    return { count: items.length };
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Could not apply that report." };
  }
}

// Any manual status change is a fresh action taken today, so it clears
// carried_over regardless of the new status.
export async function updateColdInventoryStatus(id: string, status: ColdInventoryStatus | null) {
  const supabase = await createClient();
  const { error } = await supabase.from("cold_inventory_items").update({ status, carried_over: false }).eq("id", id);
  if (error) throw new Error(error.message);
  await saveColdSnapshot(supabase);
  revalidateAll();
}

export async function updateColdInventoryNotes(id: string, notes: string) {
  const supabase = await createClient();
  const { error } = await supabase
    .from("cold_inventory_items")
    .update({ notes: notes.trim() === "" ? null : notes.trim() })
    .eq("id", id);
  if (error) throw new Error(error.message);
  await saveColdSnapshot(supabase);
  revalidateAll();
}

// An earlier day's saved list, for paging back through Cold Inventory.
export async function loadColdSnapshot(date: string): Promise<ColdInventoryItem[] | null> {
  const supabase = await createClient();
  const { data } = await supabase.from("cold_inventory_snapshots").select("items").eq("snapshot_date", date).maybeSingle();
  return data ? ((data.items ?? []) as ColdInventoryItem[]) : null;
}

// "Fill in ages": re-reads the newest emailed report and writes only the age of each line -
// highlights, notes and quantities stay as they are.
export async function fillColdInventoryAges(): Promise<{ filled: number; reportDate: string | null } | { error: string }> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!(await canOpenPage(supabase, user, "/warehouse/cold-inventory"))) return { error: "Not allowed." };
  const { data: row, error } = await supabase
    .from("cold_inventory_imports")
    .select("graph_message_id, report_date")
    .neq("status", "error")
    .order("received_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error || !row) return { error: error?.message ?? "No emailed report is on file." };
  try {
    for (const file of await listXlsxAttachments(row.graph_message_id as string)) {
      const read = await readColdInventoryBuffer(file.data);
      if ("error" in read) continue;
      const filled = await fillColdAges(supabase, read.items, read.reportDate);
      revalidateAll();
      return { filled, reportDate: read.reportDate };
    }
    return { error: "No inventory report was found on that email." };
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Could not read that report." };
  }
}
