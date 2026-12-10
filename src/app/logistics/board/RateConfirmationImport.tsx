"use client";

import { useEffect, useState, type ChangeEvent } from "react";
import { parseRateConfirmationText } from "@/lib/rateConfirmationParse";
import { splitDestinationLabel, validateCityStateLabel } from "@/lib/destination";
import LockedCombobox from "@/components/LockedCombobox";
import { formatMilitaryInput } from "@/lib/dates";
import { LOAD_STATUSES, type Broker, type LoadContract, type LoadStatus } from "@/lib/types";
import { listActiveContracts } from "../contracts/actions";
import NewContractForm from "../contracts/NewContractForm";
import CustomerFields, { isHbwName, useCustomers } from "./CustomerFields";
import PickupsEditor, { emptyPickup, type PickupFormState } from "./PickupsEditor";
import { createClient } from "@/lib/supabase/client";
import {
  createBroker,
  createDestinationCity,
  createHub,
  addStopsToLoad,
  createLoad,
  extractRateConfirmationText,
  lookupZipCityState,
  recordLoadDeliveryBol,
  recordLoadRateCon,
  updateLoadRateConSent,
} from "./actions";

const field = "w-full rounded-md border border-black/20 px-2 py-1.5 text-sm dark:border-white/20 dark:bg-black/20";
const label = "text-xs font-medium text-black/60 dark:text-white/60";

type BrokerChoice = { mode: "existing"; brokerId: string } | { mode: "new"; newName: string } | { mode: "none" };

// Same normalize-and-check-substrings approach as the Price Sheets vendor
// matcher - a best guess shown for confirmation, never trusted blindly.
function guessBrokerId(brokerName: string | null, brokers: Broker[]): string | null {
  if (!brokerName) return null;
  const norm = (s: string) => s.trim().toLowerCase().replace(/[^a-z0-9]/g, "");
  const target = norm(brokerName);
  const exact = brokers.find((b) => norm(b.name) === target);
  if (exact) return exact.id;
  const partial = brokers.find((b) => {
    const nb = norm(b.name);
    return nb.length > 2 && target.length > 2 && (target.includes(nb) || nb.includes(target));
  });
  return partial?.id ?? null;
}

// One rate con PDF = one delivery stop. A LoadDraft is the truck: its own
// pickup date/source/rate/broker, plus one or more stops - multiple stops
// only happen when the user combines drafts that are riding the same
// truck (see combineInto below).
interface StopDraft {
  id: string;
  fileName: string;
  // The uploaded PDF itself, kept on the load so the carrier can read and e-sign it.
  file?: File;
  orderNumber: string;
  poNumber: string;
  clientName: string;
  // Only when the client is HBW: who HBW is selling to (migration 214).
  deliverTo?: string;
  destination: string;
  deliveryDate: string;
  deliveryTime: string;
  appointment: string;
  warnings: string[];
}

interface LoadDraft {
  id: string;
  // Set when this rate confirmation is another order for a truck that's already on the list: its drops are
  // added to that load instead of creating a new one.
  existingLoadId: string;
  loadingDate: string;
  source: string;
  rate: string;
  notes: string;
  // Same options as Add Load: its status, buying from vendors (the source isn't a pickup) and extra pickups.
  status: LoadStatus;
  pickups: PickupFormState[];
  // The rest of the Edit Load options: ready / ETAs, contract truck, delivery ETA note and the Delivery BOL.
  ready: boolean;
  readyEta: string;
  pickupEta: string;
  etaNote: string;
  isContract: boolean;
  contractId: string;
  bolFiles: File[];
  brokerChoice: BrokerChoice;
  warnings: string[];
  stops: StopDraft[];
  error: string | null;
}

function draftLabel(draft: LoadDraft, index: number): string {
  const first = draft.stops[0];
  const bits = [first?.orderNumber, first?.clientName].filter(Boolean);
  return bits.length > 0 ? `Load ${index + 1} - ${bits.join(" / ")}` : `Load ${index + 1} (${first?.fileName ?? "untitled"})`;
}

export default function RateConfirmationImport({
  brokers,
  hubOptions: initialHubOptions,
  cityOptions: initialCityOptions,
  existingLoads,
}: {
  brokers: Broker[];
  hubOptions: string[];
  cityOptions: string[];
  existingLoads: { id: string; label: string }[];
}) {
  const customerList = useCustomers();
  const [open, setOpen] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<LoadDraft[]>([]);
  const [hubOptions, setHubOptions] = useState(initialHubOptions);
  const [cityOptions, setCityOptions] = useState(initialCityOptions);
  const [savingAll, setSavingAll] = useState(false);
  const [contracts, setContracts] = useState<LoadContract[]>([]);
  useEffect(() => {
    listActiveContracts().then(setContracts).catch(() => {});
  }, []);
  // Active brokers first, then ones marked "not actively using" - those are still real brokers (with logins, history),
  // so a rate con from one must match it instead of offering to create a duplicate.
  const activeBrokers = [...brokers.filter((b) => b.active), ...brokers.filter((b) => !b.active)];

  function reset() {
    setDrafts([]);
    setUploadError(null);
  }

  function addHubOption(name: string) {
    setHubOptions((prev) => (prev.includes(name) ? prev : [...prev, name].sort()));
    createHub(name).catch(() => {});
  }

  function addCityOption(name: string) {
    setCityOptions((prev) => (prev.includes(name) ? prev : [...prev, name].sort()));
    createDestinationCity(name).catch(() => {});
  }

  async function parseFileToDraft(file: File): Promise<LoadDraft> {
    const formData = new FormData();
    formData.append("file", file);
    const result = await extractRateConfirmationText(formData);
    if ("error" in result) throw new Error(result.error);
    if (!/Freight Confirmation/i.test(result.text)) {
      throw new Error(
        /Confirmation of Sale/i.test(result.text)
          ? "This is a Confirmation of Sale (the customer's copy), not a Freight Confirmation - upload the Freight Confirmation sent to the carrier."
          : "This doesn't look like a Freight Confirmation.",
      );
    }
    const parsed = parseRateConfirmationText(result.text, hubOptions);

    let destination = "";
    if (parsed.destinationZip) {
      const zipMatch = await lookupZipCityState(parsed.destinationZip).catch(() => null);
      if (zipMatch) {
        const exact = cityOptions.find(
          (c) => c.toLowerCase() === `${zipMatch.city}, ${zipMatch.state}`.toLowerCase(),
        );
        destination = exact ?? `${zipMatch.city}, ${zipMatch.state}`;
      }
    }

    const loadWarnings: string[] = [];
    if (!parsed.source) loadWarnings.push("Couldn't identify the source warehouse - pick it below.");
    if (!parsed.loadingDate) loadWarnings.push("Couldn't find a pick up date.");
    if (!parsed.rate) loadWarnings.push("Couldn't find the freight rate.");

    const stopWarnings: string[] = [];
    if (!destination) stopWarnings.push("Couldn't determine the destination city - pick it below.");
    if (!parsed.deliveryDate) stopWarnings.push("Couldn't find a delivery date.");

    const guessedBrokerId = guessBrokerId(parsed.brokerName, activeBrokers);

    return {
      id: crypto.randomUUID(),
      existingLoadId: "",
      loadingDate: parsed.loadingDate ?? "",
      source: parsed.source ?? "",
      rate: parsed.rate !== null ? String(parsed.rate) : "",
      notes: parsed.notes ?? "",
      status: "pending_to_load",
      pickups: [{ ...emptyPickup }],
      ready: false,
      readyEta: "",
      pickupEta: "",
      etaNote: "",
      isContract: false,
      contractId: "",
      bolFiles: [],
      brokerChoice: guessedBrokerId
        ? { mode: "existing", brokerId: guessedBrokerId }
        : { mode: "new", newName: parsed.brokerName ?? "" },
      warnings: loadWarnings,
      stops: [
        {
          id: crypto.randomUUID(),
          fileName: file.name,
          file,
          orderNumber: parsed.orderNumber ?? "",
          poNumber: parsed.poNumber ?? "",
          clientName: parsed.clientName ?? "",
          destination,
          deliveryDate: parsed.deliveryDate ?? "",
          deliveryTime: "",
          appointment: parsed.appointment ?? "",
          warnings: stopWarnings,
        },
      ],
      error: null,
    };
  }

  async function handleUpload(e: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files ?? []);
    e.target.value = "";
    if (files.length === 0) return;
    setUploading(true);
    setUploadError(null);
    const newDrafts: LoadDraft[] = [];
    const failures: string[] = [];
    for (const file of files) {
      try {
        newDrafts.push(await parseFileToDraft(file));
      } catch (err) {
        failures.push(`${file.name}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    setDrafts((prev) => [...prev, ...newDrafts]);
    if (failures.length > 0) {
      setUploadError(`Couldn't read ${failures.length} file(s) - ${failures.join("; ")}`);
    }
    setUploading(false);
  }

  function updateDraft(id: string, patch: Partial<LoadDraft>) {
    setDrafts((prev) => prev.map((d) => (d.id === id ? { ...d, ...patch } : d)));
  }

  function updateStop(draftId: string, stopId: string, patch: Partial<StopDraft>) {
    setDrafts((prev) =>
      prev.map((d) =>
        d.id === draftId ? { ...d, stops: d.stops.map((s) => (s.id === stopId ? { ...s, ...patch } : s)) } : d,
      ),
    );
  }

  // A drop typed in by hand (no rate confirmation behind it).
  function addTypedStop(draftId: string) {
    setDrafts((prev) =>
      prev.map((d) =>
        d.id === draftId
          ? {
              ...d,
              stops: [
                ...d.stops,
                { id: crypto.randomUUID(), fileName: "Typed in", orderNumber: "", poNumber: "", clientName: "", destination: "", deliveryDate: "", deliveryTime: "", appointment: "", warnings: [] },
              ],
            }
          : d,
      ),
    );
  }

  function removeStop(draftId: string, stopId: string) {
    setDrafts((prev) => prev.map((d) => (d.id === draftId && d.stops.length > 1 ? { ...d, stops: d.stops.filter((s) => s.id !== stopId) } : d)));
  }

  function removeDraft(id: string) {
    setDrafts((prev) => prev.filter((d) => d.id !== id));
  }

  // Merges every stop from `id` onto the end of `targetId`'s stop list (so
  // one truck carrying multiple rate cons becomes one load with multiple
  // stops) and drops the now-empty source draft. The target keeps its own
  // load-level fields (pickup date, source, rate, broker) - those apply to
  // the whole truck, not per stop, so there's nothing to merge there.
  function combineInto(id: string, targetId: string) {
    setDrafts((prev) => {
      const source = prev.find((d) => d.id === id);
      if (!source) return prev;
      return prev
        .map((d) => (d.id === targetId ? { ...d, stops: [...d.stops, ...source.stops] } : d))
        .filter((d) => d.id !== id);
    });
  }

  // Pulls one stop back out into its own load draft, inheriting the parent
  // draft's pickup date/source/rate/broker as a starting point since those
  // aren't stored per stop. Only meaningful (and only shown in the UI) when
  // the draft has more than one stop.
  function splitOut(draftId: string, stopId: string) {
    setDrafts((prev) => {
      const source = prev.find((d) => d.id === draftId);
      const stop = source?.stops.find((s) => s.id === stopId);
      if (!source || !stop || source.stops.length <= 1) return prev;
      const rest = source.stops.filter((s) => s.id !== stopId);
      const newDraft: LoadDraft = { ...source, id: crypto.randomUUID(), stops: [stop], bolFiles: [], error: null };
      return prev.map((d) => (d.id === draftId ? { ...d, stops: rest } : d)).concat(newDraft);
    });
  }

  // Attaches each rate confirmation PDF on the draft to a load (the carrier signs it on their Broker Pending List).
  async function attachRateCons(loadId: string, draft: LoadDraft) {
    const failed: string[] = [];
    for (const s of draft.stops) {
      if (!s.file) continue;
      try {
        const storagePath = `ratecons/${loadId}/${crypto.randomUUID()}.pdf`;
        const { error: uploadError } = await createClient().storage.from("load-documents").upload(storagePath, s.file, { contentType: "application/pdf" });
        if (uploadError) throw new Error(uploadError.message);
        const r = await recordLoadRateCon({ loadId, fileName: s.file.name, storagePath, contentType: "application/pdf", sizeBytes: s.file.size });
        if ("error" in r) throw new Error(r.error);
      } catch {
        failed.push(s.file.name);
      }
    }
    if (failed.length > 0) alert(`The load was saved, but the rate confirmation PDF could not be attached (${failed.join(", ")}). Open the load and use "Attach rate confirmation PDF".`);
  }

  async function saveDraft(draft: LoadDraft) {
    if (draft.existingLoadId) {
      const r = await addStopsToLoad(
        draft.existingLoadId,
        draft.stops.map((s) => {
          const { city, state } = splitDestinationLabel(s.destination);
          return {
            order_number: s.orderNumber || null,
            po_number: s.poNumber || null,
            client_name: s.clientName || null,
            deliver_to: s.deliverTo?.trim() || null,
            destination_city: city || null,
            destination_state: state || null,
            delivery_date: s.deliveryDate || null,
            delivery_time: s.deliveryTime || null,
            appointment: s.appointment || null,
          };
        }),
      );
      if ("error" in r) throw new Error(r.error);
      await attachRateCons(draft.existingLoadId, draft);
      return;
    }
    let brokerId = "";
    if (draft.brokerChoice.mode === "existing") {
      brokerId = draft.brokerChoice.brokerId;
    } else if (draft.brokerChoice.mode === "new") {
      const broker = await createBroker(draft.brokerChoice.newName.trim());
      brokerId = broker.id;
    }

    const stopsPayload = draft.stops.map((s) => {
      const { city, state } = splitDestinationLabel(s.destination);
      return {
        order_number: s.orderNumber || null,
        po_number: s.poNumber || null,
        client_name: s.clientName || null,
            deliver_to: s.deliverTo?.trim() || null,
        destination_city: city || null,
        destination_state: state || null,
        delivery_date: s.deliveryDate || null,
        delivery_time: s.deliveryTime || null,
        appointment: s.appointment || null,
      };
    });

    const formData = new FormData();
    formData.set("loading_date", draft.loadingDate);
    formData.set("source", draft.source);
    formData.set("status", draft.status);
    formData.set("pickups_json", JSON.stringify(draft.pickups));
    formData.set("rate", draft.rate);
    formData.set("broker_id", brokerId);
    formData.set("notes", draft.notes);
    formData.set("eta_note", draft.etaNote);
    // Same boxes as the Edit Load form: ready / ready ETA / carrier ETA to the pickup, and the contract (which sets the price).
    formData.set("ready_present", "1");
    if (draft.ready) formData.set("ready_to_load", "1");
    formData.set("ready_eta", draft.readyEta);
    formData.set("pickup_eta", draft.pickupEta);
    formData.set("contract_present", "1");
    formData.set("contract_on", draft.isContract ? "1" : "0");
    if (draft.isContract) formData.set("contract_id", draft.contractId);
    formData.set("stops_json", JSON.stringify(stopsPayload));

    const loadId = await createLoad(formData);
    // Carriers sign from their Broker Pending List, so the rate confirmation counts as sent to the
    // carrier as soon as it is on the load.
    await updateLoadRateConSent(loadId, true).catch(() => {});

    // Keep a scan of each rate confirmation on the load (the carrier signs it on their Broker Pending
    // List). The load is already saved, so a failure here only warns.
    await attachRateCons(loadId, draft);

    // Optional Delivery BOL(s), kept on the load for the carrier. The load is already saved, so a failure only warns.
    const bolFailed: string[] = [];
    for (const f of draft.bolFiles) {
      try {
        const ext = f.name.includes(".") ? f.name.slice(f.name.lastIndexOf(".")) : "";
        const storagePath = `bols/${loadId}/${crypto.randomUUID()}${ext}`;
        const { error: uploadError } = await createClient().storage.from("load-documents").upload(storagePath, f, { contentType: f.type || undefined });
        if (uploadError) throw new Error(uploadError.message);
        const r = await recordLoadDeliveryBol({ loadId, fileName: f.name, storagePath, contentType: f.type || null, sizeBytes: f.size });
        if ("error" in r) throw new Error(r.error);
      } catch {
        bolFailed.push(f.name);
      }
    }
    if (bolFailed.length > 0) alert(`The load was saved, but the Delivery BOL could not be attached (${bolFailed.join(", ")}). Open the load and attach it there.`);
  }

  async function handleConfirmAll() {
    const missingBrokerIndex = drafts.findIndex(
      (d) => !d.existingLoadId && d.brokerChoice.mode === "new" && !d.brokerChoice.newName.trim(),
    );
    if (missingBrokerIndex !== -1) {
      alert(`Enter a broker name for "${draftLabel(drafts[missingBrokerIndex], missingBrokerIndex)}", or pick an existing one.`);
      return;
    }
    const noContractIndex = drafts.findIndex((d) => !d.existingLoadId && d.isContract && !d.contractId);
    if (noContractIndex !== -1) {
      alert(`Pick which contract "${draftLabel(drafts[noContractIndex], noContractIndex)}" is on (or uncheck Contract truck).`);
      return;
    }
    for (const d of drafts) {
      const bad = d.stops.find((s) => isHbwName(s.clientName, customerList) && !(s.deliverTo ?? "").trim());
      if (bad) {
        alert(`${bad.orderNumber ? "Order " + bad.orderNumber : "A drop"} is for HBW - enter who HBW is selling to (Delivering to) before saving.`);
        return;
      }
    }
    setSavingAll(true);
    const remaining: LoadDraft[] = [];
    for (const draft of drafts) {
      try {
        await saveDraft(draft);
      } catch (e) {
        remaining.push({ ...draft, error: e instanceof Error ? e.message : "Something went wrong" });
      }
    }
    setDrafts(remaining);
    setSavingAll(false);
    if (remaining.length === 0) setOpen(false);
  }

  return (
    <div className="space-y-3 rounded-lg border border-black/10 p-4 dark:border-white/10">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-sm font-bold text-green-700 dark:text-green-400">Upload Rate Confirmation (PDF)</h2>
          <p className="text-xs text-black/50 dark:text-white/50">
            Upload one or more Freight Confirmation PDFs - each becomes its own load draft below. Combine drafts
            that are riding the same truck before saving, or leave them separate.
          </p>
        </div>
        <button
          onClick={() => {
            setOpen((o) => !o);
            if (open) reset();
          }}
          className="rounded-md border border-black/20 px-3 py-1.5 text-sm dark:border-white/20"
        >
          {open ? "Hide" : "Upload PDF(s)"}
        </button>
      </div>

      {open && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <label className="cursor-pointer rounded-md border border-black/20 px-3 py-1.5 text-sm font-medium hover:bg-black/5 dark:border-white/20 dark:hover:bg-white/10">
              {uploading ? "Reading files..." : "Upload .pdf(s)"}
              <input
                type="file"
                accept=".pdf"
                multiple
                onChange={handleUpload}
                disabled={uploading}
                className="hidden"
              />
            </label>
            {drafts.length > 0 && (
              <span className="text-xs text-black/50 dark:text-white/50">
                {drafts.length} load draft{drafts.length === 1 ? "" : "s"}
              </span>
            )}
          </div>
          {uploadError && <p className="whitespace-pre-line text-sm text-red-600">{uploadError}</p>}

          {drafts.map((draft, index) => (
            <div key={draft.id} className="space-y-3 rounded-md border border-black/15 p-3 dark:border-white/15">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-bold">{draftLabel(draft, index)}</h3>
                <div className="flex items-center gap-2">
                  {drafts.length > 1 && (
                    <select
                      value=""
                      onChange={(e) => {
                        if (e.target.value) combineInto(draft.id, e.target.value);
                      }}
                      className={`${field} w-auto bg-white text-xs text-black`}
                    >
                      <option value="">Combine into another load...</option>
                      {drafts
                        .filter((d) => d.id !== draft.id)
                        .map((d) => (
                          <option key={d.id} value={d.id}>
                            {draftLabel(d, drafts.indexOf(d))}
                          </option>
                        ))}
                    </select>
                  )}
                  <select
                    value={draft.existingLoadId}
                    onChange={(e) => updateDraft(draft.id, { existingLoadId: e.target.value })}
                    className={`${field} w-auto max-w-[16rem] bg-white text-xs text-black`}
                  >
                    <option value="">New truck (its own load)</option>
                    {existingLoads.map((l) => (
                      <option key={l.id} value={l.id}>
                        Add to: {l.label}
                      </option>
                    ))}
                  </select>
                  <button onClick={() => removeDraft(draft.id)} className="text-xs font-medium text-red-600 hover:underline">
                    Remove
                  </button>
                </div>
              </div>

              {draft.error && <p className="text-sm text-red-600">{draft.error}</p>}

              {draft.warnings.length > 0 && (
                <ul className="list-inside list-disc rounded-md border border-amber-500/30 bg-amber-50 p-2 text-xs text-amber-800 dark:border-amber-800/40 dark:bg-amber-950/20 dark:text-amber-300">
                  {draft.warnings.map((w) => (
                    <li key={w}>{w}</li>
                  ))}
                </ul>
              )}

              {draft.existingLoadId && (
                <p className="rounded-md border border-blue-500/30 bg-blue-50 p-2 text-xs text-blue-900 dark:bg-blue-950/20 dark:text-blue-200">
                  This order will be added as another drop on {existingLoads.find((l) => l.id === draft.existingLoadId)?.label ?? "that truck"}, and this rate
                  confirmation attached to it. Pick up date, source, rate and carrier stay as they are on that load. If the carrier already signed, they&apos;ll be
                  asked to sign the updated rate confirmation (and are emailed).
                </p>
              )}

              {!draft.existingLoadId && (
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <div>
                  <label className={label}>Pick up Date</label>
                  <input
                    type="date"
                    value={draft.loadingDate}
                    onChange={(e) => updateDraft(draft.id, { loadingDate: e.target.value })}
                    className={field}
                  />
                </div>
                <div>
                  <label className={label}>Source (Warehouse)</label>
                  <LockedCombobox
                    value={draft.source}
                    onChange={(v) => updateDraft(draft.id, { source: v })}
                    options={hubOptions}
                    onAddOption={addHubOption}
                    validateNew={validateCityStateLabel}
                    placeholder="Pharr, TX"
                    className={field}
                  />
                </div>
                <div>
                  <label className={label}>Freight Rate</label>
                  <input
                    type="number"
                    step="0.01"
                    value={draft.rate}
                    onChange={(e) => updateDraft(draft.id, { rate: e.target.value })}
                    readOnly={draft.isContract && draft.contractId !== ""}
                    className={`${field} ${draft.isContract && draft.contractId !== "" ? "bg-blue-50 font-semibold text-blue-900" : ""}`}
                  />
                  {draft.isContract && draft.contractId !== "" && <p className="mt-0.5 text-[11px] text-blue-700">🔒 Set by the contract</p>}
                </div>
                <div className="col-span-2 sm:col-span-1">
                  <label className={label}>Broker</label>
                  <select
                    value={draft.brokerChoice.mode === "existing" ? draft.brokerChoice.brokerId : "__new__"}
                    onChange={(e) =>
                      updateDraft(draft.id, {
                        brokerChoice:
                          e.target.value === "__new__"
                            ? { mode: "new", newName: "" }
                            : { mode: "existing", brokerId: e.target.value },
                      })
                    }
                    className={`${field} bg-white text-black`}
                  >
                    <option value="__new__">+ Create new broker</option>
                    {activeBrokers.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.name}
                        {b.active ? "" : " (not active)"}
                      </option>
                    ))}
                  </select>
                  {draft.brokerChoice.mode === "new" && (
                    <input
                      value={draft.brokerChoice.newName}
                      onChange={(e) => updateDraft(draft.id, { brokerChoice: { mode: "new", newName: e.target.value } })}
                      placeholder="Broker name"
                      className={`${field} mt-1`}
                    />
                  )}
                </div>
              </div>
              )}

              {!draft.existingLoadId && (
                <div className="space-y-3">
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                    <div>
                      <label className={label}>Status</label>
                      <select value={draft.status} onChange={(e) => updateDraft(draft.id, { status: e.target.value as LoadStatus })} className={`${field} bg-white text-black`}>
                        {LOAD_STATUSES.map((st) => (
                          <option key={st.value} value={st.value}>
                            {st.label}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                  <div className="space-y-2 rounded-md border border-blue-300 bg-blue-50/50 p-3 dark:border-blue-800 dark:bg-blue-900/10">
                    <label className="flex items-center gap-2 text-sm font-medium">
                      <input
                        type="checkbox"
                        checked={draft.isContract}
                        onChange={(e) => updateDraft(draft.id, e.target.checked ? { isContract: true } : { isContract: false, contractId: "" })}
                        className="h-4 w-4"
                      />
                      Contract truck
                    </label>
                    {draft.isContract && (
                      <>
                        <select
                          value={draft.contractId}
                          onChange={(e) => {
                            const c = contracts.find((x) => x.id === e.target.value);
                            updateDraft(draft.id, { contractId: e.target.value, ...(c && c.rate !== null ? { rate: String(c.rate) } : {}) });
                          }}
                          className={`${field} bg-white text-black`}
                        >
                          <option value="">-- Select the contract --</option>
                          {contracts.map((c) => (
                            <option key={c.id} value={c.id}>
                              {c.name || "(unnamed)"}
                              {c.rate !== null ? ` - $${Number(c.rate).toLocaleString()}` : " - no price set"}
                            </option>
                          ))}
                        </select>
                        <NewContractForm
                          onCreated={(c) => {
                            setContracts((prev) => [...prev, c].sort((a, b) => a.name.localeCompare(b.name)));
                            updateDraft(draft.id, { contractId: c.id, ...(c.rate !== null ? { rate: String(c.rate) } : {}) });
                          }}
                        />
                        {contracts.find((c) => c.id === draft.contractId)?.details && (
                          <p className="whitespace-pre-wrap text-xs text-blue-900 dark:text-blue-200">{contracts.find((c) => c.id === draft.contractId)?.details}</p>
                        )}
                      </>
                    )}
                  </div>
                  <div className="grid gap-2 rounded-md border border-black/10 p-3 dark:border-white/10 sm:grid-cols-3">
                    <label className="flex items-center gap-2 text-sm font-medium">
                      <input
                        type="checkbox"
                        checked={draft.ready}
                        onChange={(e) => updateDraft(draft.id, e.target.checked ? { ready: true, readyEta: "" } : { ready: false })}
                        className="h-4 w-4"
                      />
                      Ready to load
                    </label>
                    <div>
                      <label className={label}>Ready ETA (if not ready yet)</label>
                      <input value={draft.readyEta} onChange={(e) => updateDraft(draft.id, { readyEta: e.target.value })} placeholder="e.g. Thu 2pm" className={field} />
                    </div>
                    <div>
                      <label className={label}>Carrier ETA to the pickup</label>
                      <input value={draft.pickupEta} onChange={(e) => updateDraft(draft.id, { pickupEta: e.target.value })} placeholder="The carrier can enter this themselves" className={field} />
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                    <PickupsEditor pickups={draft.pickups} onChange={(pickups) => updateDraft(draft.id, { pickups })} />
                  </div>
                </div>
              )}

              <div className="space-y-3">
                {draft.stops.map((stop) => (
                  <div key={stop.id} className="space-y-2 rounded-md bg-black/5 p-2 dark:bg-white/5">
                    <div className="flex items-center justify-between">
                      <p className="text-xs font-medium text-black/50 dark:text-white/50">{stop.fileName}</p>
                      {draft.stops.length > 1 && (
                        <span className="flex items-center gap-3">
                          <button
                            onClick={() => splitOut(draft.id, stop.id)}
                            className="text-xs font-medium text-black/60 hover:underline dark:text-white/60"
                          >
                            Split into its own load
                          </button>
                          <button onClick={() => removeStop(draft.id, stop.id)} className="text-xs font-medium text-red-600 hover:underline">
                            Remove drop
                          </button>
                        </span>
                      )}
                    </div>
                    {stop.warnings.length > 0 && (
                      <ul className="list-inside list-disc rounded-md border border-amber-500/30 bg-amber-50 p-2 text-xs text-amber-800 dark:border-amber-800/40 dark:bg-amber-950/20 dark:text-amber-300">
                        {stop.warnings.map((w) => (
                          <li key={w}>{w}</li>
                        ))}
                      </ul>
                    )}
                    <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                      <div>
                        <label className={label}>Order #</label>
                        <input
                          value={stop.orderNumber}
                          onChange={(e) => updateStop(draft.id, stop.id, { orderNumber: e.target.value })}
                          className={field}
                        />
                      </div>
                      <div>
                        <label className={label}>PO #</label>
                        <input
                          value={stop.poNumber}
                          onChange={(e) => updateStop(draft.id, stop.id, { poNumber: e.target.value })}
                          className={field}
                        />
                      </div>
                      <CustomerFields
                        idPrefix={`rc${stop.id}`}
                        clientLabel="Client (Ship To)"
                        clientName={stop.clientName}
                        deliverTo={stop.deliverTo ?? ""}
                        onClient={(v) => updateStop(draft.id, stop.id, { clientName: v })}
                        onDeliverTo={(v) => updateStop(draft.id, stop.id, { deliverTo: v })}
                        inputClass={field}
                        labelClass={label}
                      />
                      <div>
                        <label className={label}>Destination City</label>
                        <LockedCombobox
                          value={stop.destination}
                          onChange={(v) => updateStop(draft.id, stop.id, { destination: v })}
                          options={cityOptions}
                          onAddOption={addCityOption}
                          validateNew={validateCityStateLabel}
                          placeholder="Houston, TX"
                          className={field}
                        />
                      </div>
                      <div>
                        <label className={label}>Delivery Date</label>
                        <input
                          type="date"
                          value={stop.deliveryDate}
                          onChange={(e) => updateStop(draft.id, stop.id, { deliveryDate: e.target.value })}
                          className={field}
                        />
                      </div>
                      <div>
                        <label className={label}>Delivery Time</label>
                        <input
                          value={stop.deliveryTime}
                          onChange={(e) => updateStop(draft.id, stop.id, { deliveryTime: formatMilitaryInput(e.target.value) })}
                          placeholder="e.g. 0830"
                          className={field}
                        />
                      </div>
                      <div>
                        <label className={label}>Appointment</label>
                        <input
                          value={stop.appointment}
                          onChange={(e) => updateStop(draft.id, stop.id, { appointment: e.target.value })}
                          placeholder="e.g. 830am"
                          className={field}
                        />
                      </div>
                    </div>
                  </div>
                ))}
                <button type="button" onClick={() => addTypedStop(draft.id)} className="text-xs font-medium text-green-600 hover:underline">
                  + Add a drop (type it in)
                </button>
              </div>

              {!draft.existingLoadId && (
              <div>
                <label className={label}>Notes</label>
                <textarea
                  value={draft.notes}
                  onChange={(e) => updateDraft(draft.id, { notes: e.target.value })}
                  rows={2}
                  className={field}
                />
              </div>
              )}

              {!draft.existingLoadId && (
                <>
                  <div>
                    <label className={label}>Delivery ETA / Location Update (once on the road)</label>
                    <textarea value={draft.etaNote} onChange={(e) => updateDraft(draft.id, { etaNote: e.target.value })} rows={2} className={field} />
                  </div>
                  <div className="space-y-1 rounded-md border border-black/10 p-3 text-sm dark:border-white/10">
                    <p className="text-xs font-semibold text-black/70 dark:text-white/70">Delivery BOL (optional - the carrier can download it from their Broker Pending List)</p>
                    <input
                      type="file"
                      multiple
                      onChange={(e) => {
                        const picked = Array.from(e.target.files ?? []);
                        e.target.value = "";
                        if (picked.length > 0) updateDraft(draft.id, { bolFiles: [...draft.bolFiles, ...picked] });
                      }}
                      className="block text-xs"
                    />
                    {draft.bolFiles.map((f, i) => (
                      <p key={`${f.name}-${i}`} className="flex items-center gap-2 text-xs">
                        📎 {f.name}
                        <button type="button" onClick={() => updateDraft(draft.id, { bolFiles: draft.bolFiles.filter((_, j) => j !== i) })} className="text-red-600 hover:underline">
                          Remove
                        </button>
                      </p>
                    ))}
                  </div>
                </>
              )}

            </div>
          ))}

          {drafts.length > 0 && (
            <div className="flex gap-2">
              <button
                onClick={handleConfirmAll}
                disabled={savingAll}
                className="rounded-md bg-green-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-green-700 disabled:opacity-60"
              >
                {savingAll ? "Saving..." : drafts.every((d) => d.existingLoadId) ? `Confirm & Add ${drafts.length} Order${drafts.length === 1 ? "" : "s"} to the Truck${drafts.length === 1 ? "" : "s"}` : `Confirm & Add ${drafts.length} Load${drafts.length === 1 ? "" : "s"} to Pending to Load`}
              </button>
              <button
                onClick={reset}
                className="rounded-md px-3 py-1.5 text-sm font-medium text-black/60 hover:bg-black/5 dark:text-white/60 dark:hover:bg-white/10"
              >
                Cancel All
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
