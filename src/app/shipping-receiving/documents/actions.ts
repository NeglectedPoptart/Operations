"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { canOpenPage } from "@/lib/pageAccess";
import { sendOrSchedule } from "@/lib/scheduledEmail";
import { personName } from "@/lib/displayName";
import { itemDocName } from "@/lib/itemName";
import type { OrderCharge, Warehouse } from "@/lib/orderCharges";
import type { Customer, SrItem, SrPoLine, SrPurchaseOrder, SrSalesOrder, SrSoLine, SrVendor } from "@/lib/types";
import type { DocOrder } from "./DocumentsClient";

async function staff() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  return { supabase, user, ok: await canOpenPage(supabase, user, "/shipping-receiving/documents") };
}

// One saved sales order or purchase order, ready to lay out, for the Documents tab in its window.
export async function loadDocument(type: "so" | "po", id: string): Promise<{ doc: DocOrder } | { error: string }> {
  const { supabase, ok } = await staff();
  if (!ok) return { error: "You don't have access to Documents." };
  const [houses, items] = await Promise.all([supabase.from("warehouses").select("*"), supabase.from("sr_items").select("*")]);
  const warehouses = (houses.data ?? []) as Warehouse[];
  const fallback = warehouses.find((w) => w.is_default) ?? null;
  const itemName = new Map(((items.data ?? []) as SrItem[]).map((i) => [i.id, itemDocName(i)]));
  if (type === "so") {
    const [{ data: order, error }, lines, charges] = await Promise.all([
      supabase.from("sr_sales_orders").select("*").eq("id", id).single(),
      supabase.from("sr_so_lines").select("*").eq("so_id", id).order("position", { ascending: true }),
      supabase.from("sr_so_charges").select("*").eq("so_id", id).order("position", { ascending: true }),
    ]);
    if (error || !order) return { error: error?.message ?? "Order not found." };
    const o = order as SrSalesOrder;
    const { data: customer } = o.db_customer_id ? await supabase.from("customers").select("*").eq("id", o.db_customer_id).maybeSingle() : { data: null };
    return {
      doc: {
        order: o,
        customer: (customer as Customer | null) ?? null,
        warehouse: warehouses.find((w) => w.id === o.warehouse_id) ?? fallback,
        lines: ((lines.data ?? []) as SrSoLine[]).map((l) => ({ description: itemName.get(l.item_id ?? "") ?? "Item", cases: Number(l.qty_ordered ?? 0), price: l.unit_price == null ? null : Number(l.unit_price) })),
        charges: (charges.data ?? []) as OrderCharge[],
      },
    };
  }
  const [{ data: po, error }, lines] = await Promise.all([
    supabase.from("sr_purchase_orders").select("*").eq("id", id).single(),
    supabase.from("sr_po_lines").select("*").eq("po_id", id).order("position", { ascending: true }),
  ]);
  if (error || !po) return { error: error?.message ?? "Purchase order not found." };
  const p = po as SrPurchaseOrder;
  const { data: vendor } = p.vendor_id ? await supabase.from("sr_vendors").select("*").eq("id", p.vendor_id).maybeSingle() : { data: null };
  const v = vendor as (SrVendor & { email?: string | null; address?: string | null }) | null;
  return {
    doc: {
      po: true,
      order: { id: p.id, order_number: p.po_number, order_date: p.order_date, notes: p.notes } as unknown as SrSalesOrder,
      customer: v ? ({ name: v.name, email: v.email ?? "", bill_address: v.address ?? "" } as unknown as Customer) : null,
      warehouse: warehouses.find((w) => w.name.toLowerCase() === (p.warehouse ?? "").toLowerCase()) ?? fallback,
      lines: ((lines.data ?? []) as SrPoLine[]).map((l) => ({ description: itemName.get(l.item_id ?? "") ?? "Item", cases: Number(l.qty_ordered ?? 0), price: l.unit_cost == null ? null : Number(l.unit_cost) })),
      charges: [],
    },
  };
}

export async function saveShipping(orderId: string, shipping: Record<string, string>): Promise<{ ok: true } | { error: string }> {
  const { supabase, ok } = await staff();
  if (!ok) return { error: "You don't have access to this page." };
  const { error } = await supabase.from("sr_sales_orders").update({ shipping }).eq("id", orderId);
  if (error) return { error: error.message };
  revalidatePath("/shipping-receiving/documents");
  return { ok: true };
}

// Emails the PDFs made in the browser. Nothing goes out until Send is clicked.
export async function emailDocuments(input: {
  orderId: string;
  to: string;
  cc: string;
  subject: string;
  message: string;
  files: { name: string; base64: string }[];
  sendAtLocal: string | null;
}): Promise<{ ok: true; note: string } | { error: string }> {
  const { supabase, user, ok } = await staff();
  if (!ok || !user) return { error: "You don't have access to this page." };
  const split = (v: string) => v.split(/[,;\s]+/).map((x) => x.trim()).filter(Boolean);
  const to = split(input.to);
  const cc = split(input.cc);
  if (to.length === 0) return { error: "Enter who to send it to." };
  const bad = [...to, ...cc].find((a) => !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(a));
  if (bad) return { error: `"${bad}" isn't an email address.` };
  if (input.files.length === 0) return { error: "Pick at least one document." };
  try {
    const name = await personName(supabase, user);
    const res = await sendOrSchedule(
      supabase,
      {
        to,
        cc,
        replyTo: user.email ? [user.email] : [],
        subject: input.subject.trim() || "Harvest Best order documents",
        body: input.message.trim() || `Attached are the documents for your order.\n\nThank you,\n${name}\nHarvest Best Inc.`,
        attachments: input.files.map((f) => ({ name: f.name, contentType: "application/pdf", data: new Uint8Array(Buffer.from(f.base64, "base64")) })),
      },
      { sendAtLocal: input.sendAtLocal, kind: "order_document", ref: { orderId: input.orderId }, createdBy: name },
    );
    return { ok: true, note: res.scheduled ? `Scheduled for ${res.when}.` : "Email sent." };
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Couldn't send the email." };
  }
}
