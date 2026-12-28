import { createClient } from "@/lib/supabase/server";
import type { ColdInventoryImport, ColdInventoryItem } from "@/lib/types";
import ColdInventoryClient from "./ColdInventoryClient";

export const dynamic = "force-dynamic";

export default async function ColdInventoryPage() {
  const supabase = await createClient();

  const { data, error } = await supabase
    .from("cold_inventory_items")
    .select("*")
    .order("manifest_order", { ascending: true })
    .order("column_order", { ascending: true });

  if (error) {
    return <p className="text-red-600">Failed to load Cold Inventory: {error.message}</p>;
  }

  // The latest emailed Inventory Report - fetched on its own so the page works before migration 161.
  const { data: imports } = await supabase
    .from("cold_inventory_imports")
    .select("id, received_at, from_email, file_name, report_date, status, items_count, note, items")
    .order("received_at", { ascending: false })
    .limit(6);

  // The same report often arrives twice (the original and a forwarded copy). A held-back file whose lines match the one
  // already applied for that date is just that copy - nothing to warn about, so the applied one is shown instead.
  type Row = ColdInventoryImport & { items?: { manifest: string; commodity: string; size: string; qty: number }[] };
  const lines = (r: Row) => (r.items ?? []).map((i) => [i.manifest, i.commodity, i.size, i.qty].join("|")).sort().join("\n");
  const rows = (imports ?? []) as Row[];
  const latest = rows.find((r) => !(r.status === "skipped" && rows.some((a) => a.status === "applied" && a.report_date === r.report_date && lines(a) === lines(r))));
  let lastEmail: ColdInventoryImport | null = null;
  if (latest) {
    const { items: _items, ...rest } = latest;
    lastEmail = rest as ColdInventoryImport;
  }

  // Days with a saved copy (version history). Fetched on its own so the page works before migration 212.
  const { data: snaps } = await supabase.from("cold_inventory_snapshots").select("snapshot_date").order("snapshot_date", { ascending: false }).limit(400);
  const snapshotDates = (snaps ?? []).map((s) => s.snapshot_date as string);

  return <ColdInventoryClient snapshotDates={snapshotDates} initialItems={(data ?? []) as ColdInventoryItem[]} lastEmail={lastEmail} />;
}
