"use client";

import { useEffect, useRef, useState } from "react";
import { DOC_NAMES, docsToPdf, drawPage, layoutDoc, type DocData, type DocKind, type DocPage } from "@/lib/orderDocs";
import type { OrderCharge, Warehouse } from "@/lib/orderCharges";
import type { Customer, SrSalesOrder } from "@/lib/types";
import { emailDocuments, saveShipping } from "./actions";

export interface DocOrder {
  order: SrSalesOrder;
  customer: Customer | null;
  warehouse: Warehouse | null;
  lines: { description: string; cases: number; price: number | null }[];
  charges: OrderCharge[];
  po?: boolean; // a purchase order: order holds the PO's number and date, customer the vendor
}

const field = "w-full rounded border border-gray-300 bg-white px-2 py-1 text-sm text-black";
const button = "rounded-md border border-black/20 px-3 py-1.5 text-sm font-medium hover:bg-black/5 disabled:opacity-50 dark:border-white/25 dark:hover:bg-white/10";
const lines = (v: string | null | undefined) => (v ?? "").split("\n").map((l) => l.trim()).filter(Boolean);
const usDate = (iso: string | null | undefined) => (iso ? `${iso.slice(5, 7)}/${iso.slice(8, 10)}/${iso.slice(0, 4)}` : "");

const SHIPPING_FIELDS = [
  ["loadTime", "Load time"],
  ["broker", "Broker"],
  ["truck", "Truck"],
  ["trailer", "Trailer lic."],
  ["driver", "Driver"],
  ["chep", "CHEP pallets"],
  ["tempLow", "Temp low"],
  ["tempHigh", "Temp high"],
  ["recorder", "Temp recorder #"],
  ["grossWeight", "Gross weight"],
  ["productOf", "Product of (country)"],
] as const;

function docData({ order: o, customer, warehouse, lines: items, charges }: DocOrder, shipping: Record<string, string>): DocData {
  const name = customer?.name ?? "";
  const address = lines(warehouse?.address);
  const shipTo = lines(o.ship_to || customer?.ship_address || customer?.bill_address);
  const appt = o.sales_terms === "delivered" && o.delivery_date ? `DELIVER ${usDate(o.delivery_date)}${o.delivery_time ? ` - ${o.delivery_type === "fcfs" ? "FCFS" : "APPT"} ${o.delivery_time}` : ""}` : "";
  const notes = (k: "cs" | "bol") => [appt, ...(o.order_notes ?? []).filter((n) => n[k]).map((n) => n.text.trim())].filter(Boolean);
  return {
    orderNumber: o.order_number,
    shipDate: usDate(o.ship_date ?? o.order_date),
    payTerms: o.pay_terms ?? "",
    salesperson: o.salesperson ?? "",
    buyer: o.buyer ?? "",
    customerPo: o.customer_po ?? "",
    delivered: o.sales_terms === "delivered",
    soldTo: [name, ...lines(customer?.bill_address)],
    soldPhone: customer?.phone ?? "",
    shipTo: [name, ...shipTo],
    warehouse: { name: warehouse?.name ?? "", address, phone: warehouse?.phone ?? "", fax: warehouse?.fax ?? "", directions: warehouse?.directions ?? "", hours: lines(warehouse?.hours) },
    lines: items,
    charges: charges.filter((c) => c.method === "flat").map((c) => ({ name: c.name, qty: Number(c.qty), price: Number(c.price) })),
    notes: { cs: notes("cs"), bol: notes("bol"), po: lines(o.notes) },
    shipping: { ...shipping, broker: shipping.broker || (o.freight_vendor ?? ""), origin: address.slice(1).join(", ") },
  };
}

function download(blob: Blob, name: string) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

const toBase64 = (bytes: Uint8Array) => {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
};

function Preview({ ops }: { ops: DocPage }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (ref.current) drawPage(ref.current, ops);
  }, [ops]);
  return <canvas ref={ref} className="w-full max-w-[760px] bg-white shadow-lg" />;
}

// embedded: shown as a tab inside one order's window, so there is no order picker.
export default function DocumentsClient({ orders, initialId, embedded = false }: { orders: DocOrder[]; initialId: string | null; embedded?: boolean }) {
  const [id, setId] = useState(initialId ?? orders[0]?.order.id ?? "");
  const current = orders.find((o) => o.order.id === id);
  const [picked, setPicked] = useState<Record<DocKind, boolean>>({ cs: true, bol: false, po: true });
  const [shipping, setShipping] = useState<Record<string, string>>(current?.order.shipping ?? {});
  const [layouts, setLayouts] = useState<{ kind: DocKind; pages: DocPage[] }[]>([]);
  const [mail, setMail] = useState<{ to: string; cc: string; subject: string; message: string; sendAt: string } | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const offered: DocKind[] = current?.po ? ["po"] : ["cs", "bol"];
  const kinds = offered.filter((k) => picked[k]);
  const kindKey = kinds.join();

  useEffect(() => {
    let live = true;
    if (!current) return;
    const data = docData(current, shipping);
    // A purchase order names the vendor and the receiving warehouse, not a customer.
    if (current.po) {
      data.soldTo = [current.customer?.name ?? "", ...lines(current.customer?.bill_address)];
      data.shipTo = [data.warehouse.name, ...data.warehouse.address];
    }
    void Promise.all(kindKey.split(",").filter(Boolean).map(async (k) => ({ kind: k as DocKind, pages: await layoutDoc(k as DocKind, data) }))).then((r) => live && setLayouts(r));
    return () => {
      live = false;
    };
  }, [current, shipping, kindKey]);

  function choose(next: string) {
    setId(next);
    setShipping(orders.find((o) => o.order.id === next)?.order.shipping ?? {});
    setMail(null);
    setStatus(null);
  }

  const fileName = (k: DocKind) => `${current?.order.order_number} ${k.toUpperCase()}`;

  async function savePdf() {
    const bytes = await docsToPdf(layouts.map((l) => l.pages));
    download(new Blob([bytes as BlobPart], { type: "application/pdf" }), `${layouts.length === 1 ? fileName(layouts[0].kind) : `${current?.order.order_number} documents`}.pdf`);
  }

  function saveImage() {
    for (const l of layouts)
      l.pages.forEach((ops, i) => {
        const canvas = document.createElement("canvas");
        drawPage(canvas, ops);
        canvas.toBlob((b) => b && download(b, `${fileName(l.kind)}${l.pages.length > 1 ? ` page ${i + 1}` : ""}.png`), "image/png");
      });
  }

  function openMail() {
    if (!current) return;
    const c = current.customer;
    setStatus(null);
    setMail({ to: c?.email || c?.to_emails || "", cc: "", subject: `${layouts.map((l) => DOC_NAMES[l.kind]).join(" and ")} - ${current.po ? "PO" : "Order"} ${current.order.order_number}${current.order.customer_po ? ` - PO ${current.order.customer_po}` : ""}`, message: "", sendAt: "" });
  }

  async function send() {
    if (!current || !mail) return;
    setBusy(true);
    setStatus(null);
    try {
      const files = await Promise.all(layouts.map(async (l) => ({ name: `${fileName(l.kind)}.pdf`, base64: toBase64(await docsToPdf([l.pages])) })));
      const res = await emailDocuments({ orderId: current.order.id, to: mail.to, cc: mail.cc, subject: mail.subject, message: mail.message, files, sendAtLocal: mail.sendAt || null });
      if ("error" in res) setStatus(res.error);
      else {
        setStatus(res.note);
        setMail(null);
      }
    } finally {
      setBusy(false);
    }
  }

  async function keepShipping() {
    if (!current) return;
    const res = await saveShipping(current.order.id, shipping);
    setStatus("error" in res ? res.error : "Shipping details saved.");
  }

  if (!current) return <p>No sales orders yet.</p>;

  return (
    <div className="space-y-3">
      {!embedded && <h1 className="text-2xl font-bold">Documents</h1>}
      <div className="flex flex-wrap items-center gap-3">
        {!embedded && (
        <select value={id} onChange={(e) => choose(e.target.value)} className={`${field} !w-auto`} aria-label="Order">
          {orders.map((o) => (
            <option key={o.order.id} value={o.order.id}>
              {o.order.order_number} - {o.customer?.name ?? "No customer"}
              {o.order.ship_date ? ` - ships ${usDate(o.order.ship_date)}` : ""}
            </option>
          ))}
        </select>
        )}
        {offered.map((k) => (
          <label key={k} className="flex items-center gap-1.5 text-sm">
            <input type="checkbox" checked={picked[k]} onChange={(e) => setPicked({ ...picked, [k]: e.target.checked })} /> {DOC_NAMES[k]}
          </label>
        ))}
        {!current.po && <span className="text-sm opacity-50">Loading chart and Rate con - soon</span>}
        <span className="ml-auto flex gap-2">
          <button onClick={() => void savePdf()} disabled={!layouts.length} className={button}>
            Save PDF
          </button>
          <button onClick={saveImage} disabled={!layouts.length} className={button}>
            Save image
          </button>
          <button onClick={openMail} disabled={!layouts.length} className="rounded-md bg-green-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-green-700 disabled:opacity-50">
            Email PDF
          </button>
        </span>
      </div>
      {status && <p className="text-sm font-medium">{status}</p>}

      {picked.bol && !current.po && (
        <div className="rounded-lg border border-black/10 p-3 dark:border-white/10">
          <div className="mb-1 text-xs font-semibold">Truck details for the Bill of Lading</div>
          <div className="grid gap-2 sm:grid-cols-3 lg:grid-cols-5">
            {SHIPPING_FIELDS.map(([k, title]) => (
              <label key={k} className="text-[11px] opacity-90">
                {title}
                <input value={shipping[k] ?? ""} onChange={(e) => setShipping({ ...shipping, [k]: e.target.value })} className={field} />
              </label>
            ))}
          </div>
          <button onClick={() => void keepShipping()} className={`${button} mt-2`}>
            Save truck details
          </button>
        </div>
      )}

      {mail && (
        <div className="max-w-2xl space-y-2 rounded-lg border border-green-600/50 p-3">
          {(
            [
              ["to", "To"],
              ["cc", "CC"],
              ["subject", "Subject"],
            ] as const
          ).map(([k, title]) => (
            <label key={k} className="block text-xs">
              {title}
              <input value={mail[k]} onChange={(e) => setMail({ ...mail, [k]: e.target.value })} className={field} />
            </label>
          ))}
          <label className="block text-xs">
            Message
            <textarea rows={3} value={mail.message} onChange={(e) => setMail({ ...mail, message: e.target.value })} placeholder="Leave blank for the standard note" className={field} />
          </label>
          <label className="block text-xs">
            Send later (leave blank to send now)
            <input type="datetime-local" value={mail.sendAt} onChange={(e) => setMail({ ...mail, sendAt: e.target.value })} className={`${field} !w-auto`} />
          </label>
          <div className="flex items-center gap-2 text-xs">
            Attaching: {layouts.map((l) => `${fileName(l.kind)}.pdf`).join(", ")}
            <button onClick={() => setMail(null)} className={`${button} ml-auto`}>
              Cancel
            </button>
            <button onClick={() => void send()} disabled={busy} className="rounded-md bg-green-600 px-3 py-1.5 text-sm font-medium text-white disabled:opacity-60">
              {busy ? "Sending..." : mail.sendAt ? "Schedule" : "Send"}
            </button>
          </div>
        </div>
      )}

      <div className="flex flex-col items-center gap-4">
        {layouts.flatMap((l) => l.pages.map((ops, i) => <Preview key={`${l.kind}-${i}`} ops={ops} />))}
      </div>
    </div>
  );
}
