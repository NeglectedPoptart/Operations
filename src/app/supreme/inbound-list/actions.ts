"use server";

import { revalidatePath } from "next/cache";
import { personName } from "@/lib/displayName";
import { DAILY_INBOUND_COLUMNS, readDailyInboundScreenshot } from "@/lib/agents/dailyInboundScreenshot";
import { isSupremeUser } from "@/lib/roles";
import { createClient } from "@/lib/supabase/server";

export type InboundMark = "none" | "black" | "yellow" | "green";

const SETUP = "The Inbound List isn't set up yet - run migration 223.";

async function supreme() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user || !isSupremeUser(user.email ?? null)) return { supabase, user: null };
  return { supabase, user };
}

const keyOf = (r: { whse?: string | null; type?: string | null; document?: string | null; truck_ref?: string | null }) => [r.whse, r.type, r.document, r.truck_ref].map((v) => (v ?? "").trim().toLowerCase()).join("|");

// Reads the pasted screenshot and makes it the list for that day: the rows replace what was there, but a line that is still on the list
// keeps its colour and note.
export async function saveInboundScreenshot(listDate: string, base64: string, mediaType: string): Promise<{ ok: true; rows: number; kept: number } | { error: string }> {
  const { supabase, user } = await supreme();
  if (!user) return { error: "Only the Supreme account can use this page." };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(listDate)) return { error: "Pick the day this list is for." };
  const read = await readDailyInboundScreenshot(base64, mediaType);
  if ("error" in read) return read;

  const { data: old, error: oldError } = await supabase.from("daily_inbound_rows").select("*").eq("list_date", listDate);
  if (oldError) return { error: /daily_inbound_rows/.test(oldError.message) ? SETUP : oldError.message };
  const carried = new Map<string, { mark: string; note: string | null }[]>();
  for (const o of (old ?? []) as { whse: string | null; type: string | null; document: string | null; truck_ref: string | null; mark: string; note: string | null }[]) {
    if (o.mark === "none" && !o.note) continue;
    const k = keyOf(o);
    carried.set(k, [...(carried.get(k) ?? []), { mark: o.mark, note: o.note }]);
  }

  const by = await personName(supabase, user);
  let kept = 0;
  const rows = read.rows.map((cells, position) => {
    const carry = carried.get(keyOf(cells))?.shift();
    if (carry) kept++;
    const row: Record<string, unknown> = { list_date: listDate, position, created_by: by, mark: carry?.mark ?? "none", note: carry?.note ?? null };
    for (const c of DAILY_INBOUND_COLUMNS) row[c] = cells[c]?.toString().trim() || null;
    return row;
  });

  const { error: delError } = await supabase.from("daily_inbound_rows").delete().eq("list_date", listDate);
  if (delError) return { error: delError.message };
  for (let i = 0; i < rows.length; i += 200) {
    const { error } = await supabase.from("daily_inbound_rows").insert(rows.slice(i, i + 200));
    if (error) return { error: error.message };
  }
  revalidatePath("/supreme/inbound-list");
  return { ok: true, rows: rows.length, kept };
}

export async function setInboundMark(id: string, mark: InboundMark): Promise<{ ok: true } | { error: string }> {
  const { supabase, user } = await supreme();
  if (!user) return { error: "Only the Supreme account can use this page." };
  if (!["none", "black", "yellow", "green"].includes(mark)) return { error: "Unknown colour." };
  const { error } = await supabase.from("daily_inbound_rows").update({ mark }).eq("id", id);
  return error ? { error: error.message } : { ok: true };
}

export async function setInboundNote(id: string, note: string): Promise<{ ok: true } | { error: string }> {
  const { supabase, user } = await supreme();
  if (!user) return { error: "Only the Supreme account can use this page." };
  const { error } = await supabase.from("daily_inbound_rows").update({ note: note.trim() || null }).eq("id", id);
  return error ? { error: error.message } : { ok: true };
}

export async function clearInboundDay(listDate: string): Promise<{ ok: true } | { error: string }> {
  const { supabase, user } = await supreme();
  if (!user) return { error: "Only the Supreme account can use this page." };
  const { error } = await supabase.from("daily_inbound_rows").delete().eq("list_date", listDate);
  if (error) return { error: error.message };
  revalidatePath("/supreme/inbound-list");
  return { ok: true };
}
