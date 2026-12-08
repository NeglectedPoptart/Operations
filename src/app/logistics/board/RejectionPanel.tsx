"use client";

import { useState } from "react";
import { formatDate } from "@/lib/dates";
import { splitDestinationLabel } from "@/lib/destination";
import { CHARGE_KINDS } from "@/lib/loadCharges";
import type { LoadRejection } from "@/lib/loadRejections";
import { createClient } from "@/lib/supabase/client";
import type { Load } from "@/lib/types";
import { addLoadCharge, recordLoadDeliveryBol, recordRejection, updateRejection } from "./actions";
import ChargePayerPicker, { emptyPayer } from "./ChargePayerPicker";
import { inputClass } from "./LoadExtras";

const today = () => new Date().toISOString().slice(0, 10);

// Uploads Delivery BOL files straight to storage and records each against the redelivery drop.
async function uploadBols(loadId: string, stopId: string, files: File[]): Promise<string | null> {
  for (const file of files) {
    const ext = file.name.includes(".") ? file.name.slice(file.name.lastIndexOf(".")) : "";
    const storagePath = `manual/${loadId}/${crypto.randomUUID()}${ext}`;
    const { error } = await createClient().storage.from("load-documents").upload(storagePath, file, { contentType: file.type || undefined });
    if (error) return error.message;
    const r = await recordLoadDeliveryBol({ loadId, stopId, fileName: file.name, storagePath, contentType: file.type || null, sizeBytes: file.size });
    if ("error" in r) return r.error;
  }
  return null;
}

// "A customer rejected part of a delivery": which drop, what and why, the new order it is going to, its Delivery BOL
// (always needed) and any charges for the rejection / redelivery.
// With `rejection` it edits one already saved (the new order's fields are that drop's own).
export function RejectionPanel({ load, onDone, rejection }: { load: Load; onDone: () => void; rejection?: LoadRejection }) {
  const editing = !!rejection;
  const stops = [...load.load_stops].sort((a, b) => a.position - b.position);
  const redelivery = rejection ? stops.find((s) => s.id === rejection.redelivery_stop_id) : undefined;
  const [stopId, setStopId] = useState(rejection ? (rejection.stop_id ?? "") : stops.length === 1 ? stops[0].id : "");
  const [what, setWhat] = useState(rejection?.what ?? "");
  const [reason, setReason] = useState(rejection?.reason ?? "");
  const [rejectedOn, setRejectedOn] = useState(rejection?.rejected_on ?? today());
  const [customer, setCustomer] = useState(redelivery?.client_name ?? rejection?.redelivery_customer ?? "");
  const [orderNo, setOrderNo] = useState(redelivery?.order_number ?? rejection?.redelivery_order ?? "");
  const [po, setPo] = useState(redelivery?.po_number ?? "");
  const [destination, setDestination] = useState(redelivery?.destination_city ? `${redelivery.destination_city}${redelivery.destination_state ? `, ${redelivery.destination_state}` : ""}` : "");
  const [deliveryDate, setDeliveryDate] = useState(redelivery?.delivery_date ?? "");
  const [appointment, setAppointment] = useState(redelivery?.appointment ?? "");
  const [files, setFiles] = useState<File[]>([]);
  const [chargeKind, setChargeKind] = useState<string>("Reconsignment / redelivery");
  const [chargeAmount, setChargeAmount] = useState("");
  const [chargeNote, setChargeNote] = useState("");
  const [payer, setPayer] = useState(emptyPayer());
  const [reopen, setReopen] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const hasCharge = chargeAmount.trim() !== "" && Number(chargeAmount) !== 0;
  const label = "text-xs font-medium";

  async function save() {
    setError(null);
    if (!customer.trim()) return setError("Enter the customer the freight is being redelivered to.");
    if (stops.length > 1 && !stopId) return setError("Pick which drop rejected it.");
    if (hasCharge && !payer.payer) return setError("Pick who should pay the charge.");
    setBusy(true);
    try {
      const { city, state } = splitDestinationLabel(destination);
      if (rejection) {
        const u = await updateRejection({
          rejectionId: rejection.id,
          stopId: stopId || null,
          what,
          reason,
          rejectedOn,
          newStop: {
            order_number: orderNo.trim() || null,
            po_number: po.trim() || null,
            client_name: customer.trim(),
            destination_city: city || null,
            destination_state: state || null,
            delivery_date: deliveryDate || null,
            delivery_time: redelivery?.delivery_time ?? null,
            appointment: appointment.trim() || null,
          },
        });
        if ("error" in u) return setError(u.error);
        if (files.length > 0 && rejection.redelivery_stop_id) {
          const bolError = await uploadBols(load.id, rejection.redelivery_stop_id, files);
          if (bolError) return setError(`Saved, but the Delivery BOL didn't upload (${bolError}).`);
        }
        onDone();
        return;
      }
      const r = await recordRejection({
        loadId: load.id,
        stopId: stopId || null,
        what,
        reason,
        rejectedOn,
        reopen,
        newStop: {
          order_number: orderNo.trim() || null,
          po_number: po.trim() || null,
          client_name: customer.trim(),
          destination_city: city || null,
          destination_state: state || null,
          delivery_date: deliveryDate || null,
          delivery_time: null,
          appointment: appointment.trim() || null,
        },
      });
      if ("error" in r) return setError(r.error);

      // The rejection is saved; the BOL and the charge are saved against the new drop next.
      const problems: string[] = [];
      if (files.length > 0) {
        const bolError = await uploadBols(load.id, r.stopId, files);
        if (bolError) problems.push(`the Delivery BOL didn't upload (${bolError}) - attach it from the rejection note`);
      }
      if (hasCharge && payer.payer) {
        const c = await addLoadCharge({ loadId: load.id, kind: chargeKind, amount: Number(chargeAmount), note: chargeNote, payer: payer.payer, payerName: payer.payerName, cause: payer.cause });
        if ("error" in c) problems.push(`the charge wasn't added (${c.error}) - add it with + Add charge`);
      }
      if (problems.length > 0) alert(`The rejection was saved, but ${problems.join("; and ")}.`);
      onDone();
    } catch {
      setError("Couldn't save the rejection - try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-3 rounded border-2 border-orange-400 bg-orange-50/60 p-3 dark:bg-orange-900/10">
      <p className="text-sm font-bold text-orange-800 dark:text-orange-300">{editing ? "↩ Edit rejection" : "↩ Process a rejection"}</p>

      <div className="grid gap-2 sm:grid-cols-2">
        {stops.length > 1 && (
          <label className={`${label} sm:col-span-2`}>
            Which drop rejected it?
            <select value={stopId} onChange={(e) => setStopId(e.target.value)} className={`${inputClass} mt-0.5 block w-full`}>
              <option value="">- choose -</option>
              {stops.map((s, i) => (
                <option key={s.id} value={s.id}>
                  Drop {i + 1}: {s.client_name || "(no client)"}
                  {s.order_number ? ` #${s.order_number}` : ""}
                </option>
              ))}
            </select>
          </label>
        )}
        <label className={label}>
          What was rejected
          <input value={what} onChange={(e) => setWhat(e.target.value)} placeholder="e.g. 6 of 22 pallets of broccoli" className={`${inputClass} mt-0.5 block w-full`} />
        </label>
        <label className={label}>
          Why
          <input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. quality, temperature, late" className={`${inputClass} mt-0.5 block w-full`} />
        </label>
        <label className={label}>
          Date rejected
          <input type="date" value={rejectedOn} onChange={(e) => setRejectedOn(e.target.value)} className={`${inputClass} mt-0.5 block`} />
        </label>
      </div>

      <div className="space-y-2 rounded border border-black/10 bg-white/70 p-2 dark:border-white/10 dark:bg-white/5">
        <p className="text-xs font-bold">New order - where it is going now</p>
        <div className="grid gap-2 sm:grid-cols-4">
          <label className={`${label} sm:col-span-2`}>
            Customer
            <input value={customer} onChange={(e) => setCustomer(e.target.value)} className={`${inputClass} mt-0.5 block w-full`} />
          </label>
          <label className={label}>
            Order #
            <input value={orderNo} onChange={(e) => setOrderNo(e.target.value)} className={`${inputClass} mt-0.5 block w-full`} />
          </label>
          <label className={label}>
            PO #
            <input value={po} onChange={(e) => setPo(e.target.value)} className={`${inputClass} mt-0.5 block w-full`} />
          </label>
          <label className={`${label} sm:col-span-2`}>
            Destination (City, ST)
            <input value={destination} onChange={(e) => setDestination(e.target.value)} placeholder="Houston, TX" className={`${inputClass} mt-0.5 block w-full`} />
          </label>
          <label className={label}>
            Delivery date
            <input type="date" value={deliveryDate} onChange={(e) => setDeliveryDate(e.target.value)} className={`${inputClass} mt-0.5 block w-full`} />
          </label>
          <label className={label}>
            Appointment
            <input value={appointment} onChange={(e) => setAppointment(e.target.value)} placeholder="e.g. 830am" className={`${inputClass} mt-0.5 block w-full`} />
          </label>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <label className="cursor-pointer rounded-md border border-black/20 px-2.5 py-1 font-medium hover:bg-black/5 dark:border-white/20 dark:hover:bg-white/10">
            {files.length > 0 ? "Add another file" : "Attach new Delivery BOL"} <span className="font-normal text-red-600">(always needed)</span>
            <input
              type="file"
              accept="application/pdf,image/*"
              multiple
              className="hidden"
              onChange={(e) => {
                const fs = Array.from(e.target.files ?? []);
                e.target.value = "";
                if (fs.length > 0) setFiles((prev) => [...prev, ...fs]);
              }}
            />
          </label>
          {files.length > 0 ? (
            <>
              <span>📎 {files.map((f) => f.name).join(", ")}</span>
              <button type="button" onClick={() => setFiles([])} className="text-red-600 hover:underline">
                clear
              </button>
            </>
          ) : (
            <span className="text-black/50 dark:text-white/50">You can also attach it later from the rejection note.</span>
          )}
        </div>
      </div>

      {!editing && (
      <div className="space-y-2 rounded border border-black/10 bg-white/70 p-2 dark:border-white/10 dark:bg-white/5">
        <p className="text-xs font-bold">Charges for the rejection / redelivery (optional - more can be added with + Add charge)</p>
        <div className="flex flex-wrap items-end gap-2">
          <label className={label}>
            Charge
            <select value={chargeKind} onChange={(e) => setChargeKind(e.target.value)} className={`${inputClass} mt-0.5 block`}>
              {CHARGE_KINDS.map((k) => (
                <option key={k}>{k}</option>
              ))}
            </select>
          </label>
          <label className={label}>
            Amount $
            <input type="number" step="0.01" value={chargeAmount} onChange={(e) => setChargeAmount(e.target.value)} className={`${inputClass} mt-0.5 block w-28`} />
          </label>
          <label className={`${label} min-w-[10rem] flex-1`}>
            Note
            <input value={chargeNote} onChange={(e) => setChargeNote(e.target.value)} placeholder="What it covers" className={`${inputClass} mt-0.5 block w-full`} />
          </label>
        </div>
        {hasCharge && <ChargePayerPicker value={payer} onChange={setPayer} carrierName={load.brokers?.name} warehouseHint={load.source} />}
      </div>
      )}

      {!editing && load.status === "complete" && (
        <label className="flex items-center gap-2 text-xs">
          <input type="checkbox" checked={reopen} onChange={(e) => setReopen(e.target.checked)} />
          Move this load back to On the Road while the freight is redelivered
        </label>
      )}
      {error && <p className="text-xs font-semibold text-red-600">{error}</p>}
      <div className="flex gap-2">
        <button disabled={busy} onClick={() => void save()} className="rounded-md bg-orange-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-orange-700 disabled:opacity-50">
          {busy ? "Saving..." : editing ? "Save changes" : "Save rejection"}
        </button>
        <button disabled={busy} onClick={onDone} className="rounded-md px-3 py-1.5 text-xs font-medium text-black/60 hover:bg-black/5 dark:text-white/60">
          Cancel
        </button>
      </div>
      <p className="text-xs text-black/50 dark:text-white/50">
        {editing ? "Changes update the redelivery drop on this load too. The carrier is not emailed again." : "The new order is added to this load as another drop. The carrier is emailed about the redelivery."}
      </p>
    </div>
  );
}

// The rejection on the tile: what was rejected, where it went, and whether its Delivery BOL is on file.
// Names and order numbers come from the drops themselves, so editing a drop updates the banner.
export function RejectionBanner({ rejection: r, load }: { rejection: LoadRejection; load: Load }) {
  const loadId = load.id;
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const hasBol = r.has_bol || done;
  const rejectedStop = r.stop_id ? load.load_stops.find((s) => s.id === r.stop_id) : undefined;
  const redeliveryStop = r.redelivery_stop_id ? load.load_stops.find((s) => s.id === r.redelivery_stop_id) : undefined;
  const rejectedCustomer = rejectedStop ? rejectedStop.client_name : r.rejected_customer;
  const rejectedOrder = rejectedStop ? rejectedStop.order_number : r.rejected_order;
  const redeliveryCustomer = redeliveryStop ? redeliveryStop.client_name : r.redelivery_customer;
  const redeliveryOrder = redeliveryStop ? redeliveryStop.order_number : r.redelivery_order;

  async function attach(files: File[]) {
    if (!r.redelivery_stop_id || files.length === 0) return;
    setBusy(true);
    const problem = await uploadBols(loadId, r.redelivery_stop_id, files);
    setBusy(false);
    if (problem) alert(`Couldn't attach the Delivery BOL: ${problem}`);
    else setDone(true);
  }

  if (editOpen) return <RejectionPanel load={load} rejection={r} onDone={() => setEditOpen(false)} />;

  return (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded border-l-4 border-orange-500 bg-orange-100 px-2.5 py-1.5 text-xs text-orange-950 dark:bg-orange-900/30 dark:text-orange-100">
      <span>
        <b>↩ REJECTED</b> {formatDate(r.rejected_on)}: {rejectedCustomer ?? "a drop"}
        {rejectedOrder ? ` #${rejectedOrder}` : ""}
        {r.what ? ` - ${r.what}` : ""}
        {r.reason ? ` (${r.reason})` : ""} → redelivering to <b>{redeliveryCustomer}</b>
        {redeliveryOrder ? ` #${redeliveryOrder}` : ""}
      </span>
      <span className="flex items-center gap-1.5">
      <button type="button" onClick={() => setEditOpen(true)} className="rounded border border-orange-700/40 px-2 py-0.5 font-semibold hover:bg-orange-200 dark:border-orange-300/40 dark:hover:bg-orange-900/50">
        ✎ Edit
      </button>
      {hasBol ? (
        <span className="rounded bg-green-200 px-1.5 py-0.5 font-semibold text-green-900">✓ Delivery BOL attached</span>
      ) : (
        <label className="cursor-pointer rounded bg-red-600 px-2 py-0.5 font-semibold text-white hover:bg-red-700">
          {busy ? "Uploading..." : "⚠ Attach new Delivery BOL"}
          <input
            type="file"
            accept="application/pdf,image/*"
            multiple
            disabled={busy}
            className="hidden"
            onChange={(e) => {
              const fs = Array.from(e.target.files ?? []);
              e.target.value = "";
              void attach(fs);
            }}
          />
        </label>
      )}
      </span>
    </div>
  );
}
