"use client";

import { useState } from "react";
import { parseRateConfirmationText } from "@/lib/rateConfirmationParse";
import { splitDestinationLabel } from "@/lib/destination";
import { createClient } from "@/lib/supabase/client";
import type { Load } from "@/lib/types";
import { isHbwName, useCustomers } from "./CustomerFields";
import StopsEditor, { emptyStop, type StopFormState } from "./StopsEditor";
import { addStopsToLoad, extractRateConfirmationText, lookupZipCityState, recordLoadRateCon } from "./actions";

// Adds another order to a load that is already on the list: the new order's rate confirmation fills in the drop, and the
// revised rate confirmation (the whole truck) replaces the current one for the carrier to sign.
export default function AddDropFromRateCon({
  load,
  hubOptions,
  cityOptions,
  onAddCityOption,
  onDone,
}: {
  load: Load;
  hubOptions: string[];
  cityOptions: string[];
  onAddCityOption: (label: string) => void;
  onDone: () => void;
}) {
  const customerList = useCustomers();
  const [open, setOpen] = useState(false);
  const [orderFile, setOrderFile] = useState<File | null>(null);
  const [revisedFile, setRevisedFile] = useState<File | null>(null);
  const [stops, setStops] = useState<StopFormState[]>([{ ...emptyStop }]);
  const [rate, setRate] = useState(load.rate != null ? String(load.rate) : "");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function read(file: File) {
    const formData = new FormData();
    formData.append("file", file);
    const result = await extractRateConfirmationText(formData);
    if ("error" in result) throw new Error(result.error);
    return parseRateConfirmationText(result.text, hubOptions);
  }

  async function pickOrderFile(file: File) {
    setOrderFile(file);
    setError(null);
    setBusy("Reading the rate confirmation...");
    try {
      const p = await read(file);
      let destination = "";
      if (p.destinationZip) {
        const zip = await lookupZipCityState(p.destinationZip).catch(() => null);
        if (zip) {
          const label = `${zip.city}, ${zip.state}`;
          destination = cityOptions.find((c) => c.toLowerCase() === label.toLowerCase()) ?? label;
        }
      }
      setStops([{ ...emptyStop, order_number: p.orderNumber ?? "", po_number: p.poNumber ?? "", client_name: p.clientName ?? "", destination, delivery_date: p.deliveryDate ?? "", appointment: p.appointment ?? "" }]);
    } catch (e) {
      setError(`Couldn't read it - type the drop in below. (${e instanceof Error ? e.message : "unreadable"})`);
    } finally {
      setBusy(null);
    }
  }

  async function pickRevisedFile(file: File) {
    setRevisedFile(file);
    setError(null);
    setBusy("Reading the revised rate confirmation...");
    try {
      const p = await read(file);
      if (p.rate !== null) setRate(String(p.rate));
    } catch {
      // The rate box stays as it is - it can be typed.
    } finally {
      setBusy(null);
    }
  }

  async function attach(file: File, revision?: { note: string | null }) {
    const storagePath = `ratecons/${load.id}/${crypto.randomUUID()}.pdf`;
    const { error: uploadError } = await createClient().storage.from("load-documents").upload(storagePath, file, { contentType: "application/pdf" });
    if (uploadError) throw new Error(uploadError.message);
    const r = await recordLoadRateCon({ loadId: load.id, fileName: file.name, storagePath, contentType: "application/pdf", sizeBytes: file.size, revision });
    if ("error" in r) throw new Error(r.error);
  }

  async function save() {
    setError(null);
    const added = stops.filter((s) => s.order_number.trim() || s.client_name.trim() || s.destination.trim());
    if (added.length === 0) return setError("Fill in the new drop first.");
    if (added.some((s) => isHbwName(s.client_name, customerList) && !s.deliver_to.trim())) return setError("That drop is HBW - enter who HBW is selling to (Delivering to).");
    const what = added.map((s) => [s.order_number && `order ${s.order_number}`, s.destination].filter(Boolean).join(" to ")).join("; ");
    if (!confirm(`Add ${what || "this drop"} to this load${revisedFile ? " and send the carrier the revised rate confirmation to sign" : " and let the carrier know"}?`)) return;
    setBusy("Adding the drop...");
    try {
      const r = await addStopsToLoad(
        load.id,
        added.map((s) => {
          const { city, state } = splitDestinationLabel(s.destination);
          return {
            order_number: s.order_number || null,
            po_number: s.po_number || null,
            client_name: s.client_name || null,
            deliver_to: s.deliver_to.trim() || null,
            destination_city: city || null,
            destination_state: state || null,
            delivery_date: s.delivery_date || null,
            delivery_time: s.delivery_time || null,
            appointment: s.appointment || null,
          };
        }),
        // With a revised rate con the carrier gets that one email instead of two.
        { rate: rate.trim() && !Number.isNaN(Number(rate)) ? Number(rate) : undefined, quiet: !!revisedFile },
      );
      if ("error" in r) throw new Error(r.error);
      try {
        // The revision goes first: it clears the earlier rate cons, and the new order's is added after it.
        if (revisedFile) await attach(revisedFile, { note: `Added ${what}` });
        if (orderFile) await attach(orderFile);
      } catch (e) {
        alert(`The drop was added, but a rate confirmation didn't upload (${e instanceof Error ? e.message : "upload failed"}). Attach it on the load.`);
      }
      onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't add the drop.");
      setBusy(null);
    }
  }

  if (!open) {
    return (
      <div className="col-span-2 sm:col-span-4">
        <button type="button" onClick={() => setOpen(true)} className="w-full rounded-md border border-dashed border-green-600 px-3 py-2 text-sm font-semibold text-green-600 hover:bg-green-600/10">
          + Add another order to this load (upload rate cons)
        </button>
      </div>
    );
  }

  const pick = (title: string, file: File | null, onPick: (f: File) => void) => (
    <label className="block cursor-pointer rounded-md border border-dashed border-black/30 px-3 py-2 text-xs dark:border-white/30">
      <span className="font-semibold">{title}</span>
      <span className="mt-0.5 block text-black/50 dark:text-white/50">{file ? `📄 ${file.name}` : "Choose PDF"}</span>
      <input
        type="file"
        accept="application/pdf"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = "";
          if (f) onPick(f);
        }}
      />
    </label>
  );

  return (
    <div
      className="col-span-2 space-y-3 rounded-md border border-green-600 p-3 sm:col-span-4"
      // Enter here must not save the whole Edit Load form.
      onKeyDown={(e) => {
        if (e.key === "Enter" && (e.target as HTMLElement).tagName === "INPUT") e.preventDefault();
      }}
    >
      <div className="flex items-center justify-between">
        <p className="text-sm font-bold">Add another order to this load</p>
        <button type="button" onClick={() => setOpen(false)} className="text-xs text-black/50 hover:underline dark:text-white/50">
          Close
        </button>
      </div>
      <div className="grid gap-2 sm:grid-cols-2">
        {pick("1. New order's rate con", orderFile, (f) => void pickOrderFile(f))}
        {pick("2. Revised rate con (carrier re-signs)", revisedFile, (f) => void pickRevisedFile(f))}
      </div>
      <p className="text-xs text-black/50 dark:text-white/50">New drop - check it before adding:</p>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <StopsEditor stops={stops} onChange={setStops} cityOptions={cityOptions} onAddCityOption={onAddCityOption} />
      </div>
      <label className="block text-xs font-medium">
        New total rate for the truck
        <input value={rate} onChange={(e) => setRate(e.target.value)} inputMode="decimal" className="mt-0.5 block w-40 rounded-md border border-black/20 px-2 py-1.5 text-sm dark:border-white/20 dark:bg-black/20" />
      </label>
      {error && <p className="text-xs font-semibold text-red-600">{error}</p>}
      <div className="flex items-center justify-end gap-3">
        <span className="mr-auto text-xs text-black/50 dark:text-white/50">Saves right away. Other unsaved changes on this window are not saved.</span>
        <button type="button" disabled={!!busy} onClick={() => void save()} className="rounded-md bg-green-600 px-3 py-1.5 text-sm font-semibold text-white hover:bg-green-700 disabled:opacity-50">
          {busy ?? "Add to this load"}
        </button>
      </div>
    </div>
  );
}
