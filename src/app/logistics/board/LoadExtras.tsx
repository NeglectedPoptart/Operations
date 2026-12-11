"use client";

import { useState, type ReactNode } from "react";
import { useConfirm } from "@/components/ConfirmProvider";
import { formatDate } from "@/lib/dates";
import { stopClient } from "@/lib/stopClient";
import { createClient } from "@/lib/supabase/client";
import { CHARGE_KINDS, payerSummary, payerTone, type LoadCharge } from "@/lib/loadCharges";
import type { Load, LoadStop } from "@/lib/types";
import { addLoadCharge, deleteLoadCharge, markStopDelivered, recordLoadPod, recordStopPod, cancelLoad, requestCarrierUpdate, setStopOnSite, sendCustomerDeliveredNotice, previewCustomerUpdate, sendCustomerUpdate, setLoadClaim } from "./actions";
import ChargePayerPicker, { emptyPayer } from "./ChargePayerPicker";
import { RejectionPanel } from "./RejectionPanel";

// The Claim flag and the extra freight charges on a load - shared by the List's load
// cards and the Order Check window, so they work the same in both.

export const money = (n: number) => `${n < 0 ? "-" : ""}$${Math.abs(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export const smallBtn = "rounded-md border border-black/20 px-2.5 py-1 text-xs font-medium hover:bg-black/5 disabled:opacity-50 dark:border-white/20 dark:hover:bg-white/10";
export const inputClass = "rounded border border-gray-300 bg-white px-2 py-1 text-sm text-black placeholder:text-black/40";

// Runs a server action, shows its error if it returns one, and tracks "busy".
export function useRun(onDone?: () => void) {
  const [busy, setBusy] = useState(false);
  async function run(fn: () => Promise<unknown>) {
    setBusy(true);
    try {
      const result = await fn();
      if (result && typeof result === "object" && "error" in result) alert(String((result as { error: string }).error));
      else onDone?.();
    } catch {
      alert("Couldn't save that - try again.");
    } finally {
      setBusy(false);
    }
  }
  return { busy, run };
}

// Emails the load's carrier asking for a location / ETA (and the signed POD if it is delivered).
// Sends the same email the Load ETA agent sends, right now; replies are read back the same way.
export function RequestUpdateButton({ load, className = smallBtn }: { load: Load; className?: string }) {
  const confirm = useConfirm();
  const [state, setState] = useState<"idle" | "sending" | "sent">("idle");
  const carrier = load.brokers?.name ?? "the carrier";

  async function send() {
    if (!(await confirm(`Email ${carrier} asking for a location and ETA on this load?`))) return;
    setState("sending");
    try {
      const result = await requestCarrierUpdate(load.id);
      if ("error" in result) {
        alert(result.error);
        setState("idle");
      } else {
        setState("sent");
        setTimeout(() => setState("idle"), 8000);
      }
    } catch {
      alert("Couldn't send the email - try again.");
      setState("idle");
    }
  }

  return (
    <button
      onClick={() => void send()}
      disabled={state === "sending"}
      title={`Email ${carrier} asking for a current location and ETA (and the POD if delivered)`}
      className={`${className} ${state === "sent" ? "!border-green-600 !text-green-700" : ""}`}
    >
      {state === "sending" ? "Sending..." : state === "sent" ? "✓ Update requested" : "✉ Request update"}
    </button>
  );
}

// "On site" on an On the Road load: the truck is at a drop (the driver called, or the carrier said so). Pick the drop when
// there are several. While a drop is on site and undelivered, the carrier isn't asked for updates. Click again to clear.
export function OnSiteButton({ load, className = smallBtn }: { load: Load; className?: string }) {
  const [busy, setBusy] = useState(false);
  const [picking, setPicking] = useState(false);
  const stops = [...(load.load_stops ?? [])].sort((a, b) => a.position - b.position).filter((s) => !s.delivered_at);
  const onSite = stops.filter((s) => s.on_site_at);
  if (stops.length === 0) return null;

  async function go(stopId: string, on: boolean) {
    setBusy(true);
    setPicking(false);
    try {
      const r = await setStopOnSite(stopId, on);
      if ("error" in r) alert(r.error);
    } catch {
      alert("Couldn't save - try again.");
    } finally {
      setBusy(false);
    }
  }

  if (picking) {
    return (
      <span className="flex flex-wrap items-center gap-1">
        {stops.map((s, i) => (
          <button key={s.id} disabled={busy} onClick={() => void go(s.id, !s.on_site_at)} className={className}>
            {s.on_site_at ? "Clear " : ""}
            {stopClient(s) || `Drop ${i + 1}`}
          </button>
        ))}
        <button onClick={() => setPicking(false)} className="text-[11px] text-black/50 hover:underline dark:text-white/50">
          cancel
        </button>
      </span>
    );
  }
  return (
    <button
      disabled={busy}
      onClick={() => (stops.length > 1 ? setPicking(true) : void go(stops[0].id, !stops[0].on_site_at))}
      title={onSite.length > 0 ? "Clear On site (update requests resume)" : "The truck is at the receiver - pauses update requests until it's delivered"}
      className={`${className} ${onSite.length > 0 ? "!border-green-600 !text-green-700" : ""}`}
    >
      {onSite.length > 0 ? (stops.length > 1 ? "📍 On site - change" : "📍 On site ✓ (clear)") : "📍 On site"}
    </button>
  );
}

// "Update customer" on an On the Road load: opens the email(s) the customer(s) would get - To, CC, subject and
// message, all editable - and Send emails them right now. No agent approval needed.
type CustomerDraft = { customer: string; to: string[]; cc: string[]; subject: string; body: string };

export function SendCustomerUpdateButton({ load, className = smallBtn }: { load: Load; className?: string }) {
  const [state, setState] = useState<"idle" | "loading" | "sent">("idle");
  const [drafts, setDrafts] = useState<CustomerDraft[] | null>(null);
  const [sending, setSending] = useState(false);

  async function openPreview() {
    setState("loading");
    try {
      const r = await previewCustomerUpdate(load.id);
      if ("error" in r) {
        alert(r.error);
        setState("idle");
        return;
      }
      setDrafts(r.drafts);
      setState("idle");
    } catch {
      alert("Couldn't prepare the email - try again.");
      setState("idle");
    }
  }

  function edit(i: number, patch: Partial<CustomerDraft>) {
    setDrafts((prev) => (prev ? prev.map((d, j) => (j === i ? { ...d, ...patch } : d)) : prev));
  }
  const list = (s: string) => s.split(/[;,\s]+/).filter(Boolean);

  async function send() {
    if (!drafts) return;
    setSending(true);
    try {
      const r = await sendCustomerUpdate(load.id, drafts);
      if ("error" in r) {
        alert(r.error);
      } else {
        setDrafts(null);
        setState("sent");
        setTimeout(() => setState("idle"), 8000);
      }
    } catch {
      alert("Couldn't send the email - try again.");
    } finally {
      setSending(false);
    }
  }

  const box = "w-full rounded border border-gray-300 bg-white px-2 py-1 text-sm text-black";
  return (
    <>
      <button
        onClick={() => void openPreview()}
        disabled={state === "loading"}
        title="Preview and send the customer the carrier's latest ETA on this load"
        className={`${className} ${state === "sent" ? "!border-green-600 !text-green-700" : ""}`}
      >
        {state === "loading" ? "Preparing..." : state === "sent" ? "✓ Customer updated" : "✉ Update customer"}
      </button>
      {drafts && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" onClick={() => !sending && setDrafts(null)}>
          <div className="max-h-[90vh] w-full max-w-2xl space-y-4 overflow-y-auto rounded-lg border border-white/15 bg-[#1f2329] p-4 text-white shadow-xl" onClick={(e) => e.stopPropagation()}>
            <p className="text-base font-semibold">Update customer - preview</p>
            {drafts.map((d, i) => (
              <div key={i} className="space-y-2 rounded-md border border-white/15 p-3">
                {drafts.length > 1 && <p className="text-xs font-semibold text-white/60">{d.customer}</p>}
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <div>
                    <label className="text-xs text-white/60">To</label>
                    <input value={d.to.join(", ")} onChange={(e) => edit(i, { to: list(e.target.value) })} className={box} />
                  </div>
                  <div>
                    <label className="text-xs text-white/60">CC</label>
                    <input value={d.cc.join(", ")} onChange={(e) => edit(i, { cc: list(e.target.value) })} className={box} />
                  </div>
                </div>
                <div>
                  <label className="text-xs text-white/60">Subject</label>
                  <input value={d.subject} onChange={(e) => edit(i, { subject: e.target.value })} className={box} />
                </div>
                <div>
                  <label className="text-xs text-white/60">Message</label>
                  <textarea value={d.body} onChange={(e) => edit(i, { body: e.target.value })} rows={11} className={`${box} font-mono`} />
                </div>
              </div>
            ))}
            <div className="flex justify-end gap-2">
              <button onClick={() => setDrafts(null)} disabled={sending} className="rounded-md px-3 py-1.5 text-sm text-white/70 hover:bg-white/10">
                Cancel
              </button>
              <button onClick={() => void send()} disabled={sending} className="rounded-md bg-green-600 px-4 py-1.5 text-sm font-semibold text-white hover:bg-green-700 disabled:opacity-50">
                {sending ? "Sending..." : drafts.length > 1 ? `Send ${drafts.length} emails` : "Send"}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

// "Send delivered notice" on a Delivered load's tile: emails the customer(s) that it was delivered, with the POD
// attached, right now. Works as a resend too.
export function SendDeliveredNoticeButton({ load, className = smallBtn }: { load: Load; className?: string }) {
  const confirm = useConfirm();
  const [state, setState] = useState<"idle" | "sending" | "sent">("idle");

  async function send() {
    if (!(await confirm("Email the customer a delivered notice with the POD attached?"))) return;
    setState("sending");
    try {
      const result = await sendCustomerDeliveredNotice(load.id);
      if ("error" in result) {
        alert(result.error);
        setState("idle");
      } else {
        setState("sent");
        setTimeout(() => setState("idle"), 8000);
      }
    } catch {
      alert("Couldn't send the email - try again.");
      setState("idle");
    }
  }

  return (
    <button
      onClick={() => void send()}
      disabled={state === "sending"}
      title="Email the customer that this order was delivered, with the POD attached"
      className={`${className} ${state === "sent" ? "!border-green-600 !text-green-700" : ""}`}
    >
      {state === "sending" ? "Sending..." : state === "sent" ? "✓ Notice sent" : "✉ Send delivered notice"}
    </button>
  );
}

// Attach a signed POD straight from a load tile (List or Order Check) - no need to open Full edit. Uploads
// straight to storage the same way the Edit Load window does, then marks the load Complete. Works on a load
// that's already Complete too, so a POD missed earlier (or never attached) can always be backfilled.
export function AddPodButton({ load, className = smallBtn }: { load: Load; className?: string }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleFile(files: File[]) {
    setError(null);
    setBusy(true);
    try {
      for (const file of files) {
        const ext = file.name.includes(".") ? file.name.slice(file.name.lastIndexOf(".")) : "";
        const storagePath = `manual/${load.id}/${crypto.randomUUID()}${ext}`;
        const { error: uploadError } = await createClient()
          .storage.from("load-documents")
          .upload(storagePath, file, { contentType: file.type || undefined });
        if (uploadError) throw new Error(uploadError.message);
        await recordLoadPod({ loadId: load.id, fileName: file.name, storagePath, contentType: file.type || null, sizeBytes: file.size });
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Upload failed.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <span className="inline-flex items-center gap-1.5">
      <label className={`${className} cursor-pointer`} title="Attach the signed POD - marks this load Complete">
        {busy ? "Uploading..." : "📎 Add POD"}
        <input
          type="file"
          accept="application/pdf,image/*"
          multiple
          className="hidden"
          disabled={busy}
          onChange={(e) => {
            const fs = Array.from(e.target.files ?? []);
            e.target.value = "";
            if (fs.length > 0) void handleFile(fs);
          }}
        />
      </label>
      {error && <span className="text-xs text-red-600">{error}</span>}
    </span>
  );
}

// Per-drop "Mark delivered" / "Add POD", shown next to each drop on a multi-drop load's tile (List and
// Order Check). Once every drop on the load is marked delivered (with or without a POD attached), the load
// itself goes Complete automatically - see syncLoadCompletion in actions.ts.
export function StopPodControls({ stop, loadId }: { stop: LoadStop; loadId: string }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const delivered = Boolean(stop.delivered_at);

  async function toggle() {
    setError(null);
    setBusy(true);
    try {
      const r = await markStopDelivered(stop.id, !delivered);
      if ("error" in r) setError(r.error);
    } finally {
      setBusy(false);
    }
  }

  async function handleFile(files: File[]) {
    setError(null);
    setBusy(true);
    try {
      for (const file of files) {
        const ext = file.name.includes(".") ? file.name.slice(file.name.lastIndexOf(".")) : "";
        const storagePath = `manual/${loadId}/${crypto.randomUUID()}${ext}`;
        const { error: uploadError } = await createClient()
          .storage.from("load-documents")
          .upload(storagePath, file, { contentType: file.type || undefined });
        if (uploadError) throw new Error(uploadError.message);
        const r = await recordStopPod({ stopId: stop.id, loadId, fileName: file.name, storagePath, contentType: file.type || null, sizeBytes: file.size });
        if ("error" in r) throw new Error(r.error);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Upload failed.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <span className="ml-1.5 inline-flex flex-wrap items-center gap-1.5 align-middle">
      <button
        type="button"
        onClick={() => void toggle()}
        disabled={busy}
        title={delivered ? `Delivered${stop.delivered_by ? ` - ${stop.delivered_by}` : ""}` : "Mark this drop delivered"}
        className={`rounded px-1.5 py-0.5 text-[11px] font-medium ${delivered ? "bg-green-100 text-green-700 dark:bg-green-900/40 dark:text-green-300" : "border border-black/20 hover:bg-black/5 dark:border-white/20"}`}
      >
        {delivered ? "✓ Delivered" : "Mark delivered"}
      </button>
      <label className="cursor-pointer rounded border border-black/20 px-1.5 py-0.5 text-[11px] font-medium hover:bg-black/5 dark:border-white/20 dark:hover:bg-white/10">
        {busy ? "..." : "📎 Add POD"}
        <input
          type="file"
          accept="application/pdf,image/*"
          multiple
          className="hidden"
          disabled={busy}
          onChange={(e) => {
            const fs = Array.from(e.target.files ?? []);
            e.target.value = "";
            if (fs.length > 0) void handleFile(fs);
          }}
        />
      </label>
      {error && <span className="text-[11px] text-red-600">{error}</span>}
    </span>
  );
}

// The red bar across a load that is flagged as a Claim.
export function ClaimBanner({ load }: { load: Load }) {
  const { busy, run } = useRun();
  if (!load.claim_flag) return null;
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded bg-red-600 px-2.5 py-1.5 text-xs font-semibold text-white">
      <span>
        🚩 CLAIM{load.claim_note ? ` - ${load.claim_note}` : ""}
        {load.claim_flagged_by ? ` (flagged by ${load.claim_flagged_by}${load.claim_flagged_at ? `, ${formatDate(load.claim_flagged_at.slice(0, 10))}` : ""})` : ""}
      </span>
      <button onClick={() => void run(() => setLoadClaim(load.id, false, ""))} disabled={busy} className="rounded bg-white/20 px-2 py-0.5 hover:bg-white/30">
        Clear claim
      </button>
    </div>
  );
}

// "Flag as Claim" plus the charges box (freight + extra charges = total) with its add form.
// `flags` are the load's other flag buttons, shown on the same row as the Claim one.
export function LoadClaimCharges({ load, charges, flags }: { load: Load; charges: LoadCharge[]; flags?: ReactNode }) {
  const confirm = useConfirm();
  const [panel, setPanel] = useState<null | "charge" | "claim" | "rejection" | "cancel">(null);
  const [cancelReason, setCancelReason] = useState<"" | "us" | "carrier">("");
  const [cancelNote, setCancelNote] = useState("");
  const [cancelEmail, setCancelEmail] = useState(true);
  const { busy, run } = useRun(() => setPanel(null));
  const [charge, setCharge] = useState({ kind: CHARGE_KINDS[0] as string, amount: "", note: "" });
  const [payer, setPayer] = useState(emptyPayer());
  const [claimNote, setClaimNote] = useState("");
  const chargeTotal = charges.reduce((s, c) => s + Number(c.amount), 0);

  return (
    <div className="space-y-2">
      {(flags || !load.claim_flag || load.status !== "pending_to_load") && (
        <div className="flex flex-wrap items-center gap-1.5">
          {flags}
          {!load.claim_flag && (
            <button onClick={() => setPanel(panel === "claim" ? null : "claim")} disabled={busy} className={`${smallBtn} text-red-700 dark:text-red-300`}>
              🚩 Flag as Claim
            </button>
          )}
          {(load.status === "pending_to_load" || load.status === "on_the_road") && (
            <button onClick={() => setPanel(panel === "cancel" ? null : "cancel")} disabled={busy} className={`${smallBtn} text-red-700 dark:text-red-300`} title="Cancel this truck without deleting it">
              ✕ Cancel truck
            </button>
          )}
          {load.status !== "pending_to_load" && (
            <button onClick={() => setPanel(panel === "rejection" ? null : "rejection")} disabled={busy} className={`${smallBtn} text-orange-700 dark:text-orange-300`} title="A customer rejected all or part of a delivery and it is going to someone else">
              ↩ Rejection
            </button>
          )}
        </div>
      )}

      <div className="rounded border border-black/10 bg-white/60 px-2.5 py-1.5 text-xs dark:border-white/10 dark:bg-white/5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="font-medium">
            Freight {load.rate !== null ? money(Number(load.rate)) : "-"}
            {charges.length > 0 && (
              <>
                {" "}
                + charges {money(chargeTotal)} = <b>{money((load.rate !== null ? Number(load.rate) : 0) + chargeTotal)}</b>
              </>
            )}
          </span>
          <button onClick={() => setPanel(panel === "charge" ? null : "charge")} disabled={busy} className={smallBtn}>
            + Add charge
          </button>
        </div>
        {charges.length > 0 && (
          <ul className="mt-1 space-y-0.5">
            {charges.map((c) => (
              <li key={c.id} className="flex items-center justify-between gap-2">
                <span>
                  <b>{c.kind}</b> {money(Number(c.amount))}{" "}
                  <span className={`rounded-full border px-1.5 py-px text-[10px] font-semibold ${payerTone(c.payer)}`}>{payerSummary(c, load.brokers?.name)}</span>
                  {c.note ? ` - ${c.note}` : ""}
                  <span className="text-black/40 dark:text-white/40">{c.created_by ? ` · ${c.created_by}` : ""}</span>
                </span>
                <button
                  onClick={async () => {
                    if (await confirm(`Remove the ${c.kind} charge of ${money(Number(c.amount))}?`)) void run(() => deleteLoadCharge(c.id));
                  }}
                  disabled={busy}
                  title="Remove this charge"
                  className="text-red-600 hover:underline"
                >
                  ✕
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      {panel === "charge" && (
        <div className="space-y-2 rounded border border-black/15 bg-white/70 p-2 dark:border-white/15 dark:bg-white/5">
        <div className="flex flex-wrap items-end gap-2">
          <label className="text-xs font-medium">
            Charge
            <select value={charge.kind} onChange={(e) => setCharge({ ...charge, kind: e.target.value })} className={`${inputClass} mt-0.5 block`}>
              {CHARGE_KINDS.map((k) => (
                <option key={k}>{k}</option>
              ))}
            </select>
          </label>
          <label className="text-xs font-medium">
            Amount $ (minus = credit)
            <input type="number" step="0.01" value={charge.amount} onChange={(e) => setCharge({ ...charge, amount: e.target.value })} className={`${inputClass} mt-0.5 block w-28`} />
          </label>
          <label className="min-w-[10rem] flex-1 text-xs font-medium">
            Note
            <input value={charge.note} onChange={(e) => setCharge({ ...charge, note: e.target.value })} placeholder="What happened" className={`${inputClass} mt-0.5 block w-full`} />
          </label>
        </div>
          <ChargePayerPicker value={payer} onChange={setPayer} carrierName={load.brokers?.name} warehouseHint={load.source} />
          <button
            disabled={busy || !payer.payer}
            onClick={() =>
              void run(async () => {
                if (!payer.payer) return { error: "Pick who should pay this charge." };
                const result = await addLoadCharge({
                  loadId: load.id,
                  kind: charge.kind,
                  amount: Number(charge.amount),
                  note: charge.note,
                  payer: payer.payer,
                  payerName: payer.payerName,
                  cause: payer.cause,
                });
                if (!("error" in result)) {
                  setCharge({ kind: CHARGE_KINDS[0], amount: "", note: "" });
                  setPayer(emptyPayer());
                }
                return result;
              })
            }
            title={payer.payer ? "" : "Pick who should pay this charge first"}
            className="rounded-md bg-green-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-green-700 disabled:opacity-50"
          >
            Add charge
          </button>
        </div>
      )}

      {panel === "rejection" && <RejectionPanel load={load} onDone={() => setPanel(null)} />}

      {panel === "cancel" && (
        <div className="space-y-2 rounded border border-red-300 bg-white/70 p-2 text-xs dark:border-red-800 dark:bg-white/5">
          <p className="font-medium">Who canceled this truck?</p>
          <div className="flex flex-wrap gap-2">
            {(
              [
                ["us", "Our end"],
                ["carrier", "Carrier's end"],
              ] as const
            ).map(([value, label]) => (
              <label key={value} className={`cursor-pointer rounded-md border px-3 py-1.5 font-medium ${cancelReason === value ? "border-red-600 bg-red-600 text-white" : "border-black/20 hover:bg-black/5 dark:border-white/20 dark:hover:bg-white/10"}`}>
                <input type="radio" name={`cancel-reason-${load.id}`} value={value} checked={cancelReason === value} onChange={() => setCancelReason(value)} className="sr-only" />
                {label}
              </label>
            ))}
          </div>
          <label className="block font-medium">
            Note (what happened{cancelEmail ? " - the carrier gets this" : ""})
            <input value={cancelNote} onChange={(e) => setCancelNote(e.target.value)} placeholder="e.g. Customer pushed the order a week, carrier had no driver..." className={`${inputClass} mt-0.5 block w-full`} />
          </label>
          {load.broker_id && (
            <label className="flex items-center gap-2 font-medium">
              <input type="checkbox" checked={cancelEmail} onChange={(e) => setCancelEmail(e.target.checked)} />
              Email the carrier that this load is canceled and why
            </label>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <button
              disabled={busy || !cancelReason}
              onClick={() =>
                void run(async () => {
                  if (!cancelReason) return { error: "Pick whose end it was first." };
                  const result = await cancelLoad(load.id, cancelReason, cancelNote, !!load.broker_id && cancelEmail);
                  if (!("error" in result)) {
                    setCancelReason("");
                    setCancelNote("");
                  }
                  return result;
                })
              }
              title={cancelReason ? "" : "Pick whose end it was first"}
              className="rounded-md bg-red-600 px-3 py-1.5 font-semibold text-white hover:bg-red-700 disabled:opacity-50"
            >
              Cancel truck
            </button>
            <span className="text-black/55 dark:text-white/55">It moves to the Canceled tab - nothing is deleted, and you can reinstate it.</span>
          </div>
        </div>
      )}

      {panel === "claim" && (
        <div className="flex flex-wrap items-end gap-2 rounded border border-red-300 bg-white/70 p-2 dark:bg-white/5">
          <label className="min-w-[12rem] flex-1 text-xs font-medium">
            What happened? (so it can be reviewed later)
            <input value={claimNote} onChange={(e) => setClaimNote(e.target.value)} placeholder="e.g. Product arrived warm, driver late..." className={`${inputClass} mt-0.5 block w-full`} />
          </label>
          <button
            disabled={busy}
            onClick={() =>
              void run(async () => {
                const result = await setLoadClaim(load.id, true, claimNote);
                if (!("error" in result)) setClaimNote("");
                return result;
              })
            }
            className="rounded-md bg-red-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-50"
          >
            Flag as Claim
          </button>
        </div>
      )}
    </div>
  );
}
