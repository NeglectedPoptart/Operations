"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { useConfirm } from "@/components/ConfirmProvider";
import { formatDate } from "@/lib/dates";
import { createClient } from "@/lib/supabase/client";
import {
  type LoadDocumentLink,
  createDestinationCity,
  createHub,
  createLoad,
  assignPodToStop,
  getLoadDocuments,
  recordLoadDeliveryBol,
  recordLoadPod,
  recordStopPod,
  recordLoadRateCon,
  replaceLoadCarrier,
  removeLoadDocument,
  resetRateConSignature,
  setPodPending,
  updateLoad,
} from "./actions";
import { splitDestinationLabel, validateCityStateLabel } from "@/lib/destination";
import { LOAD_STATUSES, type Broker, type Load, type LoadContract, type LoadStatus } from "@/lib/types";
import { listActiveContracts } from "../contracts/actions";
import NewContractForm from "../contracts/NewContractForm";
import LockedCombobox from "@/components/LockedCombobox";
import { StopPodControls } from "./LoadExtras";
import PickupsEditor, { emptyPickup, type PickupFormState } from "./PickupsEditor";
import { isHbwName, useCustomers } from "./CustomerFields";
import StopsEditor, { emptyStop, type StopFormState } from "./StopsEditor";
import AddDropFromRateCon from "./AddDropFromRateCon";
import { computeLoadChanges, type LoadChange } from "./loadChanges";

function stopsFromLoad(load: Load | null): StopFormState[] {
  if (!load || load.load_stops.length === 0) return [{ ...emptyStop }];
  return [...load.load_stops]
    .sort((a, b) => a.position - b.position)
    .map((s) => ({
      order_number: s.order_number ?? "",
      po_number: s.po_number ?? "",
      client_name: s.client_name ?? "",
      deliver_to: s.deliver_to ?? "",
      destination: [s.destination_city, s.destination_state].filter(Boolean).join(", "),
      delivery_date: s.delivery_date ?? "",
      delivery_time: s.delivery_time ?? "",
      appointment: s.appointment ?? "",
    }));
}

function pickupsFromLoad(load: Load | null): PickupFormState[] {
  if (!load || load.load_pickups.length === 0) return [{ ...emptyPickup }];
  return [...load.load_pickups]
    .sort((a, b) => a.position - b.position)
    .map((p) => ({
      pu_number: p.pu_number ?? "",
      vendor: p.vendor ?? "",
      location: p.location ?? "",
    }));
}

export default function LoadModal({
  load,
  brokers,
  hubOptions: initialHubOptions,
  cityOptions: initialCityOptions,
  initialStatus,
  onClose,
}: {
  load: Load | null;
  brokers: Broker[];
  hubOptions: string[];
  cityOptions: string[];
  initialStatus: LoadStatus;
  onClose: () => void;
}) {
  const confirm = useConfirm();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  // Editing a load that's already with a carrier: the changes to review (and pick which the carrier is told) before it saves.
  const [review, setReview] = useState<{ formData: FormData; changes: LoadChange[]; picked: Set<string> } | null>(null);
  const [stops, setStops] = useState<StopFormState[]>(() => stopsFromLoad(load));
  const customerList = useCustomers();
  const [pickups, setPickups] = useState<PickupFormState[]>(() => pickupsFromLoad(load));
  const [source, setSource] = useState(load?.source ?? "");
  // Contract truck: picking a contract fills the price and locks it.
  const [contracts, setContracts] = useState<LoadContract[]>([]);
  const [isContract, setIsContract] = useState(Boolean(load?.contract_id));
  const [contractId, setContractId] = useState(load?.contract_id ?? "");
  const [rateValue, setRateValue] = useState(load?.rate !== null && load?.rate !== undefined ? String(load.rate) : "");
  useEffect(() => {
    listActiveContracts().then(setContracts).catch(() => {});
  }, []);
  const chosenContract = contracts.find((c) => c.id === contractId) ?? null;
  const rateLocked = isContract && contractId !== "";
  const [hubOptions, setHubOptions] = useState(initialHubOptions);
  const [cityOptions, setCityOptions] = useState(initialCityOptions);

  // Proof of delivery ------------------------------------------------------
  const [allDocs, setAllDocs] = useState<LoadDocumentLink[]>([]);
  // Paperwork from a carrier the load was taken away from is archived: listed under Archive, never in the live lists.
  const archivedDocs = allDocs.filter((d) => d.archived_at);
  const podDocs = allDocs.filter((d) => d.kind === "pod" && !d.archived_at);
  // Multi-drop loads: which drop a POD belongs to. The upload goes to the picked drop (default: the next
  // drop with no POD yet); "" = the whole load.
  const stopsSorted = load ? [...load.load_stops].sort((a, b) => a.position - b.position) : [];
  const multiDrop = stopsSorted.length > 1;
  const [podStopChoice, setPodStopChoice] = useState<string | null>(null);
  const defaultPodStop = stopsSorted.find((s) => !s.delivered_at && !podDocs.some((d) => d.stop_id === s.id)) ?? stopsSorted[0];
  const podStopId = !multiDrop ? "" : (podStopChoice ?? defaultPodStop?.id ?? "");
  const dropLabel = (i: number) => {
    const st = stopsSorted[i];
    return `Drop ${i + 1}: ${st.deliver_to || st.client_name || "(no client)"}${st.order_number ? ` #${st.order_number}` : st.po_number ? ` PO ${st.po_number}` : ""}`;
  };
  const rateConDocs = allDocs.filter((d) => (d.kind === "ratecon" || d.kind === "ratecon_signed") && !d.archived_at);
  const [swapOpen, setSwapOpen] = useState(false);
  const [swapBroker, setSwapBroker] = useState("");
  const [swapRate, setSwapRate] = useState("");
  const [swapReason, setSwapReason] = useState("");
  const [swapFile, setSwapFile] = useState<File | null>(null);
  const [swapBusy, setSwapBusy] = useState(false);
  const [rateConBusy, setRateConBusy] = useState(false);
  const [revisionNote, setRevisionNote] = useState("");
  // Delivery BOL (optional): on an existing load it uploads straight away; on a new load the chosen file is
  // uploaded right after the load is saved.
  const bolDocs = allDocs.filter((d) => d.kind === "delivery_bol" && !d.archived_at);
  const [bolBusy, setBolBusy] = useState(false);
  const [bolFiles, setBolFiles] = useState<File[]>([]);
  const createdLoadId = useRef<string | null>(null);
  const [podUploading, setPodUploading] = useState(false);
  const [podError, setPodError] = useState<string | null>(null);
  // Errors from "Replace carrier" show right under its button (the general error line is far below it).
  const [swapError, setSwapError] = useState<string | null>(null);
  const [swapStatus, setSwapStatus] = useState<string | null>(null);
  const loadId = load?.id ?? null;

  useEffect(() => {
    if (!loadId) return;
    getLoadDocuments(loadId).then(setAllDocs).catch(() => {});
  }, [loadId]);

  // The rate confirmation PDF kept on the load: the carrier reads and e-signs it on their Broker Pending List.
  async function handleRateConFile(file: File, revision?: { note: string | null }) {
    if (!load) return;
    setPodError(null);
    setRateConBusy(true);
    try {
      const storagePath = `ratecons/${load.id}/${crypto.randomUUID()}.pdf`;
      const { error: uploadError } = await createClient().storage.from("load-documents").upload(storagePath, file, { contentType: "application/pdf" });
      if (uploadError) throw new Error(uploadError.message);
      const r = await recordLoadRateCon({ loadId: load.id, fileName: file.name, storagePath, contentType: "application/pdf", sizeBytes: file.size, revision });
      if ("error" in r) throw new Error(r.error);
      setAllDocs(await getLoadDocuments(load.id));
      if (revision) setRevisionNote("");
    } catch (e) {
      setPodError(e instanceof Error ? e.message : "Upload failed.");
    } finally {
      setRateConBusy(false);
    }
  }

  // The truck fell out: a new carrier (and usually a new price) takes the load with a new rate confirmation.
  async function handleSwapCarrier() {
    if (!load) return;
    setSwapError(null);
    setSwapStatus("Checking...");
    const stop = (m: string) => {
      setSwapStatus(null);
      setSwapError(m);
    };
    if (!swapBroker) return stop("Pick the new carrier.");
    if (!swapFile) return stop("Attach the new rate confirmation PDF.");
    const newCarrier = brokers.find((b) => b.id === swapBroker)?.name ?? "the new carrier";
    const rate = swapRate.trim() === "" ? null : Number(swapRate);
    if (rate !== null && !Number.isFinite(rate)) return stop("The new rate isn't a number.");
    setSwapStatus("Waiting for you to confirm...");
    if (!(await confirm(`Move this load to ${newCarrier}? The current rate confirmation and everything ${load.brokers?.name ?? "the old carrier"} entered goes to the Archive - ${newCarrier} won't see any of it - and ${newCarrier} is emailed the new load.`))) {
      setSwapStatus(null);
      return;
    }
    setSwapStatus("Uploading the new rate confirmation...");
    setSwapBusy(true);
    try {
      const storagePath = `ratecons/${load.id}/${crypto.randomUUID()}.pdf`;
      const { error: uploadError } = await createClient().storage.from("load-documents").upload(storagePath, swapFile, { contentType: "application/pdf" });
      if (uploadError) throw new Error(uploadError.message);
      setSwapStatus("Moving the load and emailing the new carrier...");
      const r = await replaceLoadCarrier({ loadId: load.id, newBrokerId: swapBroker, newRate: rate, reason: swapReason.trim() || null, fileName: swapFile.name, storagePath, contentType: "application/pdf", sizeBytes: swapFile.size });
      if ("error" in r) throw new Error(r.error);
      onClose();
    } catch (e) {
      setSwapError(e instanceof Error ? e.message : "Couldn't change the carrier.");
    } finally {
      setSwapBusy(false);
      setSwapStatus(null);
    }
  }

  async function uploadDeliveryBol(forLoadId: string, file: File) {
    const ext = file.name.includes(".") ? file.name.slice(file.name.lastIndexOf(".")) : "";
    const storagePath = `bols/${forLoadId}/${crypto.randomUUID()}${ext}`;
    const { error: uploadError } = await createClient().storage.from("load-documents").upload(storagePath, file, { contentType: file.type || undefined });
    if (uploadError) throw new Error(uploadError.message);
    const r = await recordLoadDeliveryBol({ loadId: forLoadId, fileName: file.name, storagePath, contentType: file.type || null, sizeBytes: file.size });
    if ("error" in r) throw new Error(r.error);
  }

  async function handleBolFile(files: File[]) {
    if (!load) return;
    setPodError(null);
    setBolBusy(true);
    try {
      for (const file of files) await uploadDeliveryBol(load.id, file);
      setAllDocs(await getLoadDocuments(load.id));
    } catch (e) {
      setPodError(e instanceof Error ? e.message : "Upload failed.");
    } finally {
      setBolBusy(false);
    }
  }

  async function handlePodFile(files: File[]) {
    if (!load) return;
    setPodError(null);
    setPodUploading(true);
    try {
      // On a multi-drop load the POD is tied to the drop picked beside the button.
      if (podStopId) {
        for (const file of files) {
          const ext = file.name.includes(".") ? file.name.slice(file.name.lastIndexOf(".")) : "";
          const storagePath = `manual/${load.id}/${crypto.randomUUID()}${ext}`;
          const { error: uploadError } = await createClient()
            .storage.from("load-documents")
            .upload(storagePath, file, { contentType: file.type || undefined });
          if (uploadError) throw new Error(uploadError.message);
          const r = await recordStopPod({ stopId: podStopId, loadId: load.id, fileName: file.name, storagePath, contentType: file.type || null, sizeBytes: file.size });
          if ("error" in r) throw new Error(r.error);
        }
        setAllDocs(await getLoadDocuments(load.id));
        return;
      }
      // Straight to Storage from the browser (a server action's body is
      // capped far below a scan's size), then recorded against the load.
      for (const file of files) {
        const ext = file.name.includes(".") ? file.name.slice(file.name.lastIndexOf(".")) : "";
        const storagePath = `manual/${load.id}/${crypto.randomUUID()}${ext}`;
        const { error: uploadError } = await createClient()
          .storage.from("load-documents")
          .upload(storagePath, file, { contentType: file.type || undefined });
        if (uploadError) throw new Error(uploadError.message);
        await recordLoadPod({
          loadId: load.id,
          fileName: file.name,
          storagePath,
          contentType: file.type || null,
          sizeBytes: file.size,
        });
      }
      onClose();
    } catch (e) {
      setPodError(e instanceof Error ? e.message : "Upload failed.");
    } finally {
      setPodUploading(false);
    }
  }

  function addHubOption(name: string) {
    setHubOptions((prev) => (prev.includes(name) ? prev : [...prev, name].sort()));
    createHub(name).catch(() => {});
  }

  function addCityOption(label: string) {
    setCityOptions((prev) => (prev.includes(label) ? prev : [...prev, label].sort()));
    createDestinationCity(label).catch(() => {});
  }

  function handleSubmit(formData: FormData) {
    setError(null);
    if (isContract && !contractId) {
      setError("Pick which contract this load is on (or uncheck Contract truck).");
      return;
    }
    const missingDeliverTo = stops.findIndex((s) => isHbwName(s.client_name, customerList) && !s.deliver_to.trim());
    if (missingDeliverTo >= 0) {
      setError(`Drop ${missingDeliverTo + 1} is HBW - enter who HBW is selling to (Delivering to).`);
      return;
    }
    const stopsForSave = stops.map(({ destination, ...rest }) => {
      const { city, state } = splitDestinationLabel(destination);
      return { ...rest, destination_city: city, destination_state: state };
    });
    formData.set("stops_json", JSON.stringify(stopsForSave));
    formData.set("pickups_json", JSON.stringify(pickups));
    if (load && load.broker_id && String(formData.get("broker_id") ?? "") === load.broker_id) {
      const changes = computeLoadChanges(load, formData, stopsFromLoad(load), stops, pickupsFromLoad(load), pickups);
      if (changes.length > 0) {
        setReview({ formData, changes, picked: new Set(changes.filter((x) => x.defaultOn).map((x) => x.id)) });
        return;
      }
    }
    save(formData);
  }

  function save(formData: FormData) {
    startTransition(async () => {
      try {
        if (load) {
          await updateLoad(load.id, formData);
        } else {
          // If the BOL upload failed last time, the load already exists - only retry the file.
          const id = createdLoadId.current ?? (await createLoad(formData));
          createdLoadId.current = id;
          if (bolFiles.length > 0) {
            try {
              for (const f of [...bolFiles]) {
                await uploadDeliveryBol(id, f);
                setBolFiles((prev) => prev.filter((x) => x !== f));
              }
            } catch (e) {
              throw new Error(`The load was added, but the Delivery BOL didn't upload (${e instanceof Error ? e.message : "upload failed"}). Press Save to try the file again, or clear it and attach it later by editing the load.`);
            }
          }
        }
        onClose();
      } catch (e) {
        setError(e instanceof Error ? e.message : "Something went wrong");
      }
    });
  }

  function confirmReview(send: boolean) {
    if (!review) return;
    const { formData, changes, picked } = review;
    if (send) {
      const lines = changes.filter((x) => picked.has(x.id)).map((x) => ({ label: x.label, from: x.from, to: x.to }));
      if (lines.length > 0) formData.set("notify_changes", JSON.stringify(lines));
    }
    setReview(null);
    save(formData);
  }

  const field = "w-full rounded-md border border-black/20 px-2 py-1.5 text-sm dark:border-white/20 dark:bg-black/20";
  const selectField = "w-full rounded-md border border-gray-300 bg-white px-2 py-1.5 text-sm text-black";
  const label = "text-xs font-medium text-black/60 dark:text-white/60";

  return (
    <div className="fixed inset-0 z-20 flex items-start justify-center overflow-y-auto bg-black/40 p-4 pt-10">
      {review && (
        <div className="fixed inset-0 z-30 flex items-start justify-center overflow-y-auto bg-black/50 p-4 pt-16">
          <div className="w-full max-w-2xl rounded-lg bg-white p-5 shadow-xl dark:bg-neutral-900">
            <h3 className="text-lg font-semibold">Review changes</h3>
            <p className="mt-1 text-sm text-black/60 dark:text-white/60">
              Tick the changes to tell {load?.brokers?.name ?? "the carrier"} about. Everything below is saved either way.
            </p>
            <div className="mt-3 flex gap-3 text-xs">
              <button type="button" className="font-medium text-green-700 hover:underline dark:text-green-400" onClick={() => setReview({ ...review, picked: new Set(review.changes.map((x) => x.id)) })}>
                Select all
              </button>
              <button type="button" className="font-medium text-green-700 hover:underline dark:text-green-400" onClick={() => setReview({ ...review, picked: new Set() })}>
                Select none
              </button>
            </div>
            <ul className="mt-2 divide-y divide-black/10 rounded-md border border-black/10 dark:divide-white/10 dark:border-white/10">
              {review.changes.map((ch) => (
                <li key={ch.id}>
                  <label className="flex cursor-pointer items-start gap-3 px-3 py-2 text-sm hover:bg-black/5 dark:hover:bg-white/5">
                    <input
                      type="checkbox"
                      className="mt-1 h-4 w-4"
                      checked={review.picked.has(ch.id)}
                      onChange={(e) => {
                        const next = new Set(review.picked);
                        if (e.target.checked) next.add(ch.id);
                        else next.delete(ch.id);
                        setReview({ ...review, picked: next });
                      }}
                    />
                    <span className="min-w-0 flex-1">
                      <span className="block font-medium">{ch.label}</span>
                      <span className="block break-words text-xs text-black/60 dark:text-white/60">
                        <span className="line-through">{ch.from}</span> <span className="px-1">→</span> <span className="font-semibold text-black dark:text-white">{ch.to}</span>
                      </span>
                    </span>
                  </label>
                </li>
              ))}
            </ul>
            <div className="mt-4 flex flex-wrap justify-end gap-2">
              <button type="button" onClick={() => setReview(null)} className="rounded-md px-3 py-1.5 text-sm text-black/70 hover:bg-black/5 dark:text-white/70 dark:hover:bg-white/10">
                Back to edit
              </button>
              <button type="button" onClick={() => confirmReview(false)} disabled={pending} className="rounded-md border border-black/20 px-3 py-1.5 text-sm font-medium hover:bg-black/5 disabled:opacity-50 dark:border-white/20 dark:hover:bg-white/10">
                Save without sending
              </button>
              <button type="button" onClick={() => confirmReview(true)} disabled={pending || review.picked.size === 0} className="rounded-md bg-green-600 px-4 py-1.5 text-sm font-semibold text-white hover:bg-green-700 disabled:opacity-50">
                {review.picked.size === 0 ? "Save and send" : `Save and send ${review.picked.size} change${review.picked.size === 1 ? "" : "s"}`}
              </button>
            </div>
          </div>
        </div>
      )}
      <div className="w-full max-w-2xl rounded-lg bg-white p-5 shadow-lg dark:bg-neutral-900">
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-lg font-semibold">{load ? "Edit Load" : "Add Load"}</h2>
          <button onClick={onClose} className="text-black/50 hover:text-black dark:text-white/50 dark:hover:text-white">
            ✕
          </button>
        </div>

        <form action={handleSubmit} className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <div className="col-span-1">
            <label className={label}>Loading Date</label>
            <input type="date" name="loading_date" defaultValue={load?.loading_date ?? ""} className={field} />
          </div>
          <div className="col-span-1">
            <label className={label}>Source City</label>
            <input type="hidden" name="source" value={source} />
            <LockedCombobox
              value={source}
              onChange={setSource}
              options={hubOptions}
              onAddOption={addHubOption}
              validateNew={validateCityStateLabel}
              placeholder="Pharr, TX"
              className={field}
            />
          </div>
          <div className="col-span-1">
            <label className={label}>Status</label>
            <select name="status" defaultValue={load?.status ?? initialStatus} className={selectField}>
              {LOAD_STATUSES.map((s) => (
                <option key={s.value} value={s.value}>
                  {s.label}
                </option>
              ))}
            </select>
          </div>
          <div className="col-span-1">
            <label className={label}>Rate (total)</label>
            <input
              type="number"
              step="0.01"
              name="rate"
              value={rateValue}
              onChange={(e) => setRateValue(e.target.value)}
              readOnly={rateLocked}
              title={rateLocked ? "Set by the contract" : undefined}
              className={`${field} ${rateLocked ? "bg-blue-50 font-semibold text-blue-900" : ""}`}
            />
            {rateLocked && <p className="mt-0.5 text-[11px] text-blue-700">🔒 Set by the contract</p>}
          </div>

          <div className="col-span-2 sm:col-span-2">
            <label className={label}>Broker</label>
            <select name="broker_id" defaultValue={load?.broker_id ?? ""} className={selectField}>
              <option value="">--</option>
              {brokers
                .filter((b) => b.active || b.id === load?.broker_id)
                .map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                    {!b.active ? " (inactive)" : ""}
                  </option>
                ))}
            </select>
          </div>

          <div className="col-span-2 space-y-2 rounded-md border border-blue-300 bg-blue-50/50 p-3 dark:border-blue-800 dark:bg-blue-900/10 sm:col-span-4">
            <input type="hidden" name="contract_present" value="1" />
            <input type="hidden" name="contract_on" value={isContract ? "1" : "0"} />
            <label className="flex items-center gap-2 text-sm font-medium">
              <input
                type="checkbox"
                checked={isContract}
                onChange={(e) => {
                  setIsContract(e.target.checked);
                  if (!e.target.checked) setContractId("");
                }}
                className="h-4 w-4"
              />
              Contract truck
            </label>
            {isContract && (
              <>
                <select
                  name="contract_id"
                  value={contractId}
                  onChange={(e) => {
                    setContractId(e.target.value);
                    const c = contracts.find((x) => x.id === e.target.value);
                    if (c && c.rate !== null) setRateValue(String(c.rate));
                  }}
                  className={selectField}
                >
                  <option value="">-- Select the contract --</option>
                  {contracts.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name || "(unnamed)"}
                      {c.rate !== null ? ` - $${Number(c.rate).toLocaleString()}` : " - no price set"}
                    </option>
                  ))}
                  {load?.contract_id && !contracts.some((c) => c.id === load.contract_id) && <option value={load.contract_id}>{load.contract_name ?? "Contract"}</option>}
                </select>
                <NewContractForm
                  onCreated={(c) => {
                    setContracts((prev) => [...prev, c].sort((a, b) => a.name.localeCompare(b.name)));
                    setContractId(c.id);
                    if (c.rate !== null) setRateValue(String(c.rate));
                  }}
                />
                {chosenContract?.details && <p className="whitespace-pre-wrap text-xs text-blue-900 dark:text-blue-200">{chosenContract.details}</p>}
                {chosenContract && chosenContract.rate === null && <p className="text-xs font-semibold text-red-600">This contract has no price set yet - add it on Logistics &gt; Contracts.</p>}
              </>
            )}
          </div>

          <div className="col-span-2 grid gap-2 rounded-md border border-black/10 p-3 dark:border-white/10 sm:col-span-4 sm:grid-cols-3">
            <input type="hidden" name="ready_present" value="1" />
            <label className="flex items-center gap-2 text-sm font-medium">
              <input type="checkbox" name="ready_to_load" value="1" defaultChecked={load?.ready_to_load ?? false} className="h-4 w-4" />
              Ready to load
            </label>
            <div>
              <label className={label}>Ready ETA (if not ready yet)</label>
              <input name="ready_eta" defaultValue={load?.ready_eta ?? ""} placeholder="e.g. Thu 2pm" className={field} />
            </div>
            <div>
              <label className={label}>Carrier ETA to the pickup</label>
              <input name="pickup_eta" defaultValue={load?.pickup_eta ?? ""} placeholder="The carrier can enter this themselves" className={field} />
            </div>
          </div>

          <PickupsEditor pickups={pickups} onChange={setPickups} />

          <StopsEditor
            stops={stops}
            onChange={setStops}
            cityOptions={cityOptions}
            onAddCityOption={addCityOption}
          />

          {load && load.status !== "complete" && (
            <AddDropFromRateCon load={load} hubOptions={hubOptions} cityOptions={cityOptions} onAddCityOption={addCityOption} onDone={onClose} />
          )}

          <div className="col-span-2 sm:col-span-4">
            <label className={label}>Notes</label>
            <textarea name="notes" defaultValue={load?.notes ?? ""} rows={2} className={field} />
          </div>
          <div className="col-span-2 sm:col-span-4">
            <label className={label}>Delivery ETA / Location Update (once on the road)</label>
            <textarea name="eta_note" defaultValue={load?.eta_note ?? ""} rows={2} className={field} />
          </div>

          <div className="col-span-2 space-y-2 rounded-md border border-black/10 p-3 text-sm dark:border-white/10 sm:col-span-4">
            <p className="text-xs font-semibold text-black/70 dark:text-white/70">Delivery BOL (optional - the carrier can download it from their Broker Pending List)</p>
            {load ? (
              <>
                {bolDocs.length === 0 && <p className="text-xs text-black/50 dark:text-white/50">No Delivery BOL is attached to this load.</p>}
                {bolDocs.map((d) => (
                  <p key={d.id} className="text-xs">
                    {d.url ? (
                      <a href={d.url} target="_blank" rel="noreferrer" className="font-medium text-green-700 hover:underline dark:text-green-400">
                        📎 {d.file_name}
                      </a>
                    ) : (
                      <span>{d.file_name}</span>
                    )}{" "}
                    <button type="button" className="text-red-600 hover:underline" onClick={() => removeLoadDocument(d.id).then(() => getLoadDocuments(load.id).then(setAllDocs))}>
                      remove
                    </button>
                  </p>
                ))}
                <label className="inline-block cursor-pointer rounded-md border border-black/20 px-2 py-1 text-xs font-medium hover:bg-black/5 dark:border-white/20 dark:hover:bg-white/10">
                  {bolBusy ? "Uploading..." : bolDocs.length > 0 ? "Attach another Delivery BOL" : "Attach Delivery BOL"}
                  <input
                    type="file"
                    accept="application/pdf,image/*"
                    multiple
                    className="hidden"
                    disabled={bolBusy}
                    onChange={(e) => {
                      const fs = Array.from(e.target.files ?? []);
                      e.target.value = "";
                      if (fs.length > 0) void handleBolFile(fs);
                    }}
                  />
                </label>
              </>
            ) : (
              <div className="flex flex-wrap items-center gap-3 text-xs">
                <label className="cursor-pointer rounded-md border border-black/20 px-2 py-1 font-medium hover:bg-black/5 dark:border-white/20 dark:hover:bg-white/10">
                  {bolFiles.length > 0 ? "Attach another file" : "Attach Delivery BOL"}
                  <input
                    type="file"
                    accept="application/pdf,image/*"
                    multiple
                    className="hidden"
                    onChange={(e) => {
                      const fs = Array.from(e.target.files ?? []);
                      e.target.value = "";
                      if (fs.length > 0) setBolFiles((prev) => [...prev, ...fs]);
                    }}
                  />
                </label>
                {bolFiles.length > 0 ? (
                  <>
                    <span>📎 {bolFiles.map((f) => f.name).join(", ")}</span>
                    <button type="button" className="text-red-600 hover:underline" onClick={() => setBolFiles([])}>
                      clear
                    </button>
                  </>
                ) : (
                  <span className="text-black/50 dark:text-white/50">Only when there is one - leave blank otherwise.</span>
                )}
              </div>
            )}
          </div>

          {load && (
            <div className="col-span-2 space-y-2 rounded-md border border-black/10 p-3 text-sm dark:border-white/10 sm:col-span-4">
              <p className="text-xs font-semibold text-black/70 dark:text-white/70">Rate confirmation (what the carrier signs on their Broker Pending List)</p>
              {rateConDocs.length === 0 && <p className="text-xs text-black/50 dark:text-white/50">No rate confirmation PDF is attached to this load yet.</p>}
              {rateConDocs.map((d) => (
                <p key={d.id} className="text-xs">
                  {d.url ? (
                    <a href={d.url} target="_blank" rel="noreferrer" className="font-medium text-green-700 hover:underline dark:text-green-400">
                      {d.kind === "ratecon_signed" ? "✍" : "📄"} {d.file_name}
                    </a>
                  ) : (
                    <span>{d.file_name}</span>
                  )}{" "}
                  {d.kind === "ratecon" && (
                    <button type="button" className="text-red-600 hover:underline" onClick={() => removeLoadDocument(d.id).then(() => getLoadDocuments(load.id).then(setAllDocs))}>
                      remove
                    </button>
                  )}
                </p>
              ))}
              <div className="flex flex-wrap items-center gap-3 text-xs">
                <label className="cursor-pointer rounded-md border border-black/20 px-2 py-1 font-medium hover:bg-black/5 dark:border-white/20 dark:hover:bg-white/10">
                  {rateConBusy ? "Uploading..." : "Attach rate confirmation PDF"}
                  <input
                    type="file"
                    accept="application/pdf"
                    className="hidden"
                    disabled={rateConBusy}
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      e.target.value = "";
                      if (f) void handleRateConFile(f);
                    }}
                  />
                </label>
                <label
                  className="cursor-pointer rounded-md border border-amber-500 px-2 py-1 font-medium text-amber-700 hover:bg-amber-50 dark:text-amber-400 dark:hover:bg-amber-500/10"
                  title="Replaces the current rate confirmation, clears the carrier's signature and emails them to sign the new one"
                >
                  {rateConBusy ? "Uploading..." : "Upload revised rate con (carrier re-signs)"}
                  <input
                    type="file"
                    accept="application/pdf"
                    className="hidden"
                    disabled={rateConBusy}
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      e.target.value = "";
                      if (f) void handleRateConFile(f, { note: revisionNote.trim() || null });
                    }}
                  />
                </label>
                <input
                  value={revisionNote}
                  onChange={(e) => setRevisionNote(e.target.value)}
                  placeholder="What changed? (goes in the carrier's email)"
                  className="min-w-[14rem] flex-1 rounded-md border border-black/20 bg-white px-2 py-1 text-xs text-black"
                />
                {load.ratecon_signed_at && (
                  <>
                    <span className="text-green-700 dark:text-green-400">Signed by {load.ratecon_signed_by}</span>
                    <button type="button" className="text-red-600 hover:underline" onClick={() => startTransition(() => resetRateConSignature(load.id).then(onClose))}>
                      Let the carrier sign again
                    </button>
                  </>
                )}
              </div>
              {load.broker_id && load.status !== "complete" && (
                <div className="space-y-2 border-t border-black/10 pt-2 dark:border-white/10">
                  <button type="button" onClick={() => setSwapOpen((v) => !v)} className="text-xs font-medium text-red-700 hover:underline dark:text-red-400">
                    {swapOpen ? "Hide" : "⇄ Truck fell out? Replace the carrier"}
                  </button>
                  {swapOpen && (
                    <div className="space-y-2 rounded-md border border-red-300 bg-red-50/60 p-2 text-xs dark:border-red-900 dark:bg-red-900/10">
                      <p className="text-black/70 dark:text-white/70">
                        Same order and details, new carrier. The current rate con goes to the Archive on this load (you can still open it) and the new carrier never sees anything about {load.brokers?.name ?? "the old carrier"}.
                      </p>
                      <div className="flex flex-wrap items-end gap-2">
                        <label className="block">
                          <span className="block font-medium">New carrier</span>
                          <select value={swapBroker} onChange={(e) => setSwapBroker(e.target.value)} className="rounded-md border border-gray-300 bg-white px-2 py-1 text-black">
                            <option value="">-- Select --</option>
                            {brokers.filter((b) => b.id !== load.broker_id).map((b) => (
                              <option key={b.id} value={b.id}>
                                {b.name}
                              </option>
                            ))}
                          </select>
                        </label>
                        <label className="block">
                          <span className="block font-medium">New rate</span>
                          <input type="number" step="0.01" value={swapRate} onChange={(e) => setSwapRate(e.target.value)} placeholder={load.rate !== null ? `was ${load.rate}` : "$"} className="w-28 rounded-md border border-gray-300 bg-white px-2 py-1 text-black" />
                        </label>
                        <label className="block min-w-[12rem] flex-1">
                          <span className="block font-medium">Why (only you see this)</span>
                          <input value={swapReason} onChange={(e) => setSwapReason(e.target.value)} placeholder="e.g. driver no-show, truck broke down" className="w-full rounded-md border border-gray-300 bg-white px-2 py-1 text-black" />
                        </label>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <label className="cursor-pointer rounded-md border border-black/20 px-2 py-1 font-medium hover:bg-black/5 dark:border-white/20 dark:hover:bg-white/10">
                          {swapFile ? `📄 ${swapFile.name}` : "Attach the new rate confirmation PDF"}
                          <input type="file" accept="application/pdf" className="hidden" disabled={swapBusy} onChange={(e) => setSwapFile(e.target.files?.[0] ?? null)} />
                        </label>
                        <button type="button" disabled={swapBusy} onClick={() => void handleSwapCarrier()} className="rounded-md bg-red-600 px-3 py-1 font-semibold text-white hover:bg-red-700 disabled:opacity-50">
                          {swapBusy ? "Moving..." : "Replace carrier and archive the old rate con"}
                        </button>
                      </div>
                      {swapStatus && !swapError && <p className="font-semibold text-blue-700">{swapStatus}</p>}
                      {swapError && <p className="rounded bg-red-100 px-2 py-1 font-semibold text-red-700">{swapError}</p>}
                    </div>
                  )}
                </div>
              )}
              {(archivedDocs.length > 0 || (load.replaced_carriers ?? []).length > 0) && (
                <div className="space-y-1 border-t border-black/10 pt-2 text-xs dark:border-white/10">
                  <p className="font-semibold text-black/70 dark:text-white/70">Archive - previous carrier (only staff see this)</p>
                  {(load.replaced_carriers ?? []).map((h, i) => (
                    <p key={i} className="text-black/60 dark:text-white/60">
                      {h.broker_name}
                      {h.rate !== null ? ` at ${Number(h.rate).toLocaleString("en-US", { minimumFractionDigits: 2 })}` : ""} - replaced {formatDate(h.replaced_at.slice(0, 10))}
                      {h.replaced_by ? ` by ${h.replaced_by}` : ""}
                      {h.reason ? ` (${h.reason})` : ""}
                    </p>
                  ))}
                  {archivedDocs.map((d) => (
                    <p key={d.id}>
                      {d.url ? (
                        <a href={d.url} target="_blank" rel="noreferrer" className="font-medium text-black/70 hover:underline dark:text-white/70">
                          {d.kind === "ratecon_signed" ? "✍" : d.kind === "pod" ? "📦" : "📄"} {d.file_name}
                        </a>
                      ) : (
                        <span>{d.file_name}</span>
                      )}{" "}
                      <span className="text-black/45 dark:text-white/45">
                        {d.kind === "ratecon_signed" ? "signed rate con" : d.kind === "ratecon" ? "rate con" : d.kind === "pod" ? "POD" : "charge receipt"}
                      </span>
                    </p>
                  ))}
                </div>
              )}
            </div>
          )}

          {load && load.load_stops.length > 1 && (
            <div className="col-span-2 space-y-1.5 rounded-md border border-black/10 p-3 text-sm dark:border-white/10 sm:col-span-4">
              <p className="text-xs font-semibold text-black/70 dark:text-white/70">Per-drop delivery ({load.load_stops.length} drops)</p>
              {[...load.load_stops]
                .sort((a, b) => a.position - b.position)
                .map((stop, i) => (
                  <p key={stop.id} className="text-xs">
                    <span className="font-medium">Drop {i + 1}: {stop.client_name || "(no client)"}</span>
                    <StopPodControls stop={stop} loadId={load.id} />
                  </p>
                ))}
            </div>
          )}

          {load && (
            <div className="col-span-2 space-y-2 rounded-md border border-black/10 p-3 text-sm dark:border-white/10 sm:col-span-4">
              <p className="text-xs font-semibold text-black/70 dark:text-white/70">Proof of Delivery (POD)</p>
              {podDocs.map((d) => {
                const stopIndex = load.load_stops
                  .slice()
                  .sort((a, b) => a.position - b.position)
                  .findIndex((s) => s.id === d.stop_id);
                return (
                  <p key={d.id} className="text-xs">
                    {multiDrop ? (
                      <select
                        value={d.stop_id ?? ""}
                        disabled={podUploading}
                        onChange={(e) => {
                          const v = e.target.value || null;
                          void assignPodToStop(d.id, v).then(async (r) => {
                            if ("error" in r) setPodError(r.error);
                            else setAllDocs(await getLoadDocuments(load.id));
                          });
                        }}
                        className={`mr-1.5 rounded border px-1 py-0.5 text-[11px] ${d.stop_id ? "border-black/20 dark:border-white/20" : "border-amber-500 bg-amber-50 text-amber-900 dark:bg-amber-900/30 dark:text-amber-200"}`}
                        title="Which drop this POD is for - the delivered email sends each customer their own POD"
                      >
                        <option value="">Not tied to a drop</option>
                        {stopsSorted.map((st, i) => (
                          <option key={st.id} value={st.id}>{dropLabel(i)}</option>
                        ))}
                      </select>
                    ) : (
                      stopIndex >= 0 && <span className="font-medium">Drop {stopIndex + 1}: </span>
                    )}
                    {d.url ? (
                      <a href={d.url} target="_blank" rel="noreferrer" className="font-medium text-green-700 hover:underline dark:text-green-400">
                        📄 {d.file_name}
                      </a>
                    ) : (
                      <span>📄 {d.file_name}</span>
                    )}{" "}
                    <span className="text-black/40 dark:text-white/40">({d.source === "email" ? "from carrier email" : d.source === "carrier" ? "uploaded by the carrier" : "uploaded"}
                      {d.review_status === "pending" ? " - waiting for your review" : d.review_status === "rejected" ? " - sent back" : ""})</span>
                  </p>
                );
              })}
              {multiDrop && podDocs.some((d) => !d.stop_id) && (
                <p className="text-xs text-amber-700 dark:text-amber-300">A POD that isn&apos;t tied to a drop won&apos;t be emailed to customers - pick its drop above.</p>
              )}
              {podDocs.length === 0 && load.status === "complete" && (
                <p className="text-xs text-black/50 dark:text-white/50">No POD is attached to this load - attach one below.</p>
              )}
              <div className="flex flex-wrap items-center gap-3 text-xs">
                {load.status === "on_the_road" && (
                  <label className="flex items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={load.pod_pending}
                      disabled={pending}
                      onChange={(e) => startTransition(() => setPodPending(load.id, e.target.checked).then(onClose))}
                    />
                    Delivered - Pending POD
                  </label>
                )}
                {multiDrop && (
                  <label className="flex items-center gap-1.5">
                    POD is for
                    <select
                      value={podStopId}
                      onChange={(e) => setPodStopChoice(e.target.value)}
                      className="rounded border border-black/20 px-1 py-0.5 text-xs dark:border-white/20 dark:bg-transparent"
                    >
                      {stopsSorted.map((st, i) => (
                        <option key={st.id} value={st.id}>{dropLabel(i)}</option>
                      ))}
                      <option value="">Whole load (all drops)</option>
                    </select>
                  </label>
                )}
                <label className="cursor-pointer rounded-md border border-black/20 px-2 py-1 font-medium hover:bg-black/5 dark:border-white/20 dark:hover:bg-white/10">
                  {podUploading ? "Uploading..." : multiDrop && podStopId ? "Attach POD to this drop" : load.status === "complete" ? "Attach POD" : "Attach POD and mark Complete"}
                  <input
                    type="file"
                    accept="application/pdf,image/*,.doc,.docx"
                    multiple
                    className="hidden"
                    disabled={podUploading}
                    onChange={(e) => {
                      const fs = Array.from(e.target.files ?? []);
                      e.target.value = "";
                      if (fs.length > 0) void handlePodFile(fs);
                    }}
                  />
                </label>
              </div>
              {podError && <p className="text-xs text-red-600">{podError}</p>}
            </div>
          )}

          {error && <p className="col-span-2 text-sm text-red-600 sm:col-span-4">{error}</p>}

          <div className="col-span-2 flex justify-end gap-2 sm:col-span-4">
            <button
              type="button"
              onClick={onClose}
              className="rounded-md px-3 py-2 text-sm font-medium text-black/60 hover:bg-black/5 dark:text-white/60 dark:hover:bg-white/10"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={pending}
              className="rounded-md bg-green-600 px-3 py-2 text-sm font-medium text-white hover:bg-green-700 disabled:opacity-60"
            >
              {pending ? "Saving..." : "Save"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
