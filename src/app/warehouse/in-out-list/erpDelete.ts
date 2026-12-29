// The × on ERP > Inbounds/Outbounds deletes the order or PO itself, so it leaves Inventory too.
// Used by the delete actions only.
import type { createClient } from "@/lib/supabase/server";
import { leaveTruck } from "@/app/shipping-receiving/inventory/actions";

export async function deleteErpDocument(db: Awaited<ReturnType<typeof createClient>>, table: "erp_order_rows" | "erp_inbound_rows", rowId: string): Promise<{ ok: true } | { error: string }> {
  const { data: row, error: rowError } = await db.from(table).select("source_key").eq("id", rowId).single();
  if (rowError) return { error: rowError.message };
  const [kind, id] = String(row.source_key ?? "").split(":");

  if (kind === "so" && id) {
    const { data: lines, error } = await db.from("sr_so_lines").select("qty_shipped").eq("so_id", id);
    if (error) return { error: error.message };
    if ((lines ?? []).some((l) => Number(l.qty_shipped ?? 0) > 0)) return { error: "Product has already shipped on this order, so it can't be deleted." };
    await leaveTruck(id);
    const { error: gone } = await db.from("sr_sales_orders").delete().eq("id", id);
    if (gone) return { error: gone.message };
  } else if (kind === "po" && id) {
    const { data: lines, error } = await db.from("sr_po_lines").select("qty_received").eq("po_id", id);
    if (error) return { error: error.message };
    if ((lines ?? []).some((l) => Number(l.qty_received ?? 0) > 0)) return { error: "Product has already been received on this PO, so it can't be deleted." };
    const { error: gone } = await db.from("sr_purchase_orders").delete().eq("id", id);
    if (gone) return { error: gone.message };
  }

  // Off every day's list.
  const lines = db.from(table).delete();
  const { error } = await (row.source_key ? lines.eq("source_key", row.source_key) : lines.eq("id", rowId));
  return error ? { error: error.message } : { ok: true };
}
