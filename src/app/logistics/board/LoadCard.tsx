"use client";

import { useState, useTransition } from "react";
import { useConfirm } from "@/components/ConfirmProvider";
import {
  clearPodFlag,
  deleteLoad,
  setPodPending,
  updateEtaNote,
  updateLoadRateConSent,
  updateLoadReady,
  updateLoadStatus,
} from "./actions";
import { PodRow } from "./BrokerSubmissions";
import type { Submissions } from "@/lib/brokerPortal/staffReview";
import { AddPodButton, ClaimBanner, LoadClaimCharges, OnSiteButton, RequestUpdateButton, SendCustomerUpdateButton, SendDeliveredNoticeButton, StopPodControls } from "./LoadExtras";
import type { LoadCharge } from "@/lib/loadCharges";
import type { LoadRejection } from "@/lib/loadRejections";
import { RejectionBanner } from "./RejectionPanel";
import { LOAD_STATUSES, type Load, type LoadStatus } from "@/lib/types";
import LoadSummary from "@/components/LoadSummary";
import { APP_TIMEZONE } from "@/lib/dates";
import { stopClient } from "@/lib/stopClient";

// The Delivery ETA tile: click it to type a new ETA right here (Enter or Save to keep it, Esc to cancel).
function EditableEta({ load, size, set, missing, tag }: { load: Load; size: string; set: string; missing: string; tag: string }) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(load.eta_note ?? "");
  const [saving, startSave] = useTransition();
  const [error, setError] = useState<string | null>(null);
  function save() {
    if (value.trim() === (load.eta_note ?? "").trim()) {
      setEditing(false);
      return;
    }
    setError(null);
    startSave(async () => {
      try {
        await updateEtaNote(load.id, value);
        setEditing(false);
      } catch (e) {
        setError(e instanceof Error ? e.message : "Couldn't save");
      }
    });
  }
  if (editing) {
    return (
      <div className={`rounded ${size} ${set}`} onClick={(e) => e.stopPropagation()}>
        <span className={tag}>🚚 Delivery ETA</span>
        <div className="mt-1 flex flex-wrap items-center gap-2">
          <input
            autoFocus
            value={value}
            onChange={(e) => setValue(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") save();
              if (e.key === "Escape") {
                setValue(load.eta_note ?? "");
                setEditing(false);
              }
            }}
            placeholder="e.g. Memphis TN - ETA 12/11 9am"
            className="min-w-[16rem] flex-1 rounded border border-black/20 bg-white px-2 py-1 text-sm font-normal text-black"
          />
          <button type="button" disabled={saving} onClick={save} className="rounded bg-green-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-green-700 disabled:opacity-50">
            {saving ? "Saving..." : "Save"}
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={() => {
              setValue(load.eta_note ?? "");
              setEditing(false);
            }}
            className="rounded px-2 py-1 text-xs font-medium hover:bg-black/10"
          >
            Cancel
          </button>
        </div>
        {error && <p className="mt-1 text-xs font-normal text-red-700">{error}</p>}
      </div>
    );
  }
  const has = Boolean(load.eta_note?.trim());
  return (
    <p
      className={`cursor-pointer rounded ${size} ${has ? set : missing} hover:ring-2 hover:ring-blue-400/60`}
      title="Click to edit the ETA"
      onClick={(e) => {
        e.stopPropagation();
        setValue(load.eta_note ?? "");
        setEditing(true);
      }}
    >
      {has ? (
        <>
          <span className={tag}>🚚 Delivery ETA</span> {load.eta_note} <span className="ml-1 text-xs font-normal opacity-60">✎</span>
        </>
      ) : (
        <b>⚠ No delivery ETA yet - click to add</b>
      )}
    </p>
  );
}

// The ETA tiles on a load: before pickup, when it will be ready (if it isn't) and the carrier's ETA to the pickup; once
// the load is On the Road the same spot becomes the Delivery ETA.
function EtaTiles({ load, compact }: { load: Load; compact?: boolean }) {
  const size = compact ? "px-2 py-0.5 text-xs" : "px-2.5 py-2 text-sm";
  const set = compact ? "bg-blue-100 font-semibold text-blue-950 dark:bg-blue-900/40 dark:text-blue-100" : "border-l-4 border-blue-600 bg-blue-100 text-base font-semibold text-blue-950 dark:bg-blue-900/40 dark:text-blue-100";
  const missing = "bg-red-50 text-red-700 dark:bg-red-900/30 dark:text-red-300";
  const tag = "text-xs font-bold uppercase text-blue-700 dark:text-blue-300";
  const tiles: React.ReactNode[] = [];
  if (load.status === "pending_to_load") {
    if (!load.ready_to_load) {
      tiles.push(
        load.ready_eta?.trim() ? (
          <p key="ready" className={`rounded ${size} bg-amber-100 font-semibold text-amber-900 dark:bg-amber-900/40 dark:text-amber-200`}>
            <span className="text-xs font-bold uppercase">🕐 Ready ETA</span> {load.ready_eta}
          </p>
        ) : (
          <p key="ready" className={`rounded ${size} ${missing}`}>
            <b>⚠ Not ready - no ready ETA yet</b>
          </p>
        ),
      );
    }
    if (load.broker_id) {
      tiles.push(
        load.pickup_eta?.trim() ? (
          <p key="pickup" className={`rounded ${size} ${set}`}>
            <span className={tag}>🚛 Carrier ETA to load</span> {load.pickup_eta}
            {load.pickup_eta_updated_by ? <span className="ml-1 text-xs font-normal opacity-70">· {load.pickup_eta_updated_by}</span> : null}
          </p>
        ) : (
          <p key="pickup" className={`rounded ${size} bg-black/5 text-black/60 dark:bg-white/10 dark:text-white/60`}>
            No carrier ETA to load yet
          </p>
        ),
      );
    }
  } else if (load.status === "on_the_road") {
    // The truck is at a drop: shown first, in green, so it's the first thing seen on the tile.
    const onSite = [...(load.load_stops ?? [])].sort((a, b) => a.position - b.position).filter((s) => s.on_site_at && !s.delivered_at);
    const multi = (load.load_stops ?? []).length > 1;
    for (const s of onSite) {
      const t = new Date(s.on_site_at as string).toLocaleString("en-US", { timeZone: APP_TIMEZONE, month: "numeric", day: "numeric", hour: "numeric", minute: "2-digit" });
      tiles.push(
        <p key={`site-${s.id}`} className={`rounded ${size} ${compact ? "bg-green-100 font-semibold text-green-900 dark:bg-green-900/40 dark:text-green-100" : "border-l-4 border-green-600 bg-green-100 text-base font-semibold text-green-900 dark:bg-green-900/40 dark:text-green-100"}`}>
          <span className="text-xs font-bold uppercase text-green-700 dark:text-green-300">📍 On site</span> {multi ? `${stopClient(s) || "a drop"} - ` : ""}since {t}
          {s.on_site_by ? <span className="ml-1 text-xs font-normal opacity-70">· {s.on_site_by}</span> : null}
          <span className="ml-2 text-xs font-normal opacity-80">waiting on POD</span>
        </p>,
      );
    }
    tiles.push(<EditableEta key="delivery" load={load} size={size} set={set} missing={missing} tag={tag} />);
  }
  if (tiles.length === 0) return null;
  return <div className={`flex flex-wrap gap-1.5 ${compact ? "mt-1" : "mt-2"}`}>{tiles}</div>;
}

// The alert says a POD is waiting, but there is no pending POD file to review here (it was already handled, replaced by a
// rejection, or this window doesn't list carrier submissions): offer to clear the alert.
function StalePodAlert({ loadId, onDone }: { loadId: string; onDone: () => void }) {
  const [busy, startClear] = useTransition();
  return (
    <div className="space-y-2 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-black dark:border-amber-800 dark:bg-amber-900/20 dark:text-white">
      <p>
        There&apos;s no POD file waiting for review on this load right now (look for it under <b>Carrier submissions to review</b> at the top of the Logistics List if you expect one). If you&apos;ve dealt with it, clear the alert.
      </p>
      <button
        disabled={busy}
        onClick={() =>
          startClear(async () => {
            await clearPodFlag(loadId);
            onDone();
          })
        }
        className="rounded-md bg-green-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-green-700 disabled:opacity-50"
      >
        Clear the alert
      </button>
    </div>
  );
}

export default function LoadCard({
  load,
  onEdit,
  dateFirst = false,
  compact = false,
  charges = [],
  rejections = [],
  selectedLotGrowers,
  podReview,
}: {
  load: Load;
  onEdit: () => void;
  dateFirst?: boolean;
  // One slim row (the same details across the width) instead of a tall card.
  compact?: boolean;
  // Extra freight charges on this load (migration 155).
  charges?: LoadCharge[];
  // Rejections recorded on this load (migration 181).
  rejections?: LoadRejection[];
  // Grower name(s) from any Mexico Arrivals row paired with this load -
  // undefined/empty means nothing's been paired to it.
  selectedLotGrowers?: string[];
  // The carrier's POD waiting for review on this load (from Carrier submissions), when the page has it.
  podReview?: Submissions["pods"][number];
}) {
  const [pending, startTransition] = useTransition();
  const confirm = useConfirm();
  const [showExtras, setShowExtras] = useState(false);
  const [showPod, setShowPod] = useState(false);
  const chargeTotal = charges.reduce((s, c) => s + Number(c.amount), 0);

  function handleStatusChange(status: LoadStatus) {
    startTransition(() => updateLoadStatus(load.id, status));
  }

  async function handleDelete() {
    if (!(await confirm("Delete this load?"))) return;
    startTransition(() => deleteLoad(load.id));
  }

  function handleToggleReady() {
    startTransition(() => updateLoadReady(load.id, !load.ready_to_load));
  }

  function handleTogglePod() {
    startTransition(() => setPodPending(load.id, !load.pod_pending));
  }

  function handleToggleRateCon() {
    startTransition(() => updateLoadRateConSent(load.id, !load.rate_con_sent));
  }

  // Delivered, but the carrier still hasn't signed the rate confirmation.
  const unsignedWhenDelivered = load.status === "complete" && Boolean(load.broker_id) && load.rate_con_sent && !load.ratecon_signed_at;

  const borderClass =
    load.status === "pending_to_load"
      ? load.ready_to_load
        ? "border-green-400 dark:border-green-600"
        : "border-red-300 dark:border-red-800"
      : "border-black/10 dark:border-white/10";

  const statusSelect = (
    <select
      value={load.status}
      disabled={pending}
      onChange={(e) => handleStatusChange(e.target.value as LoadStatus)}
      className="rounded-md border border-gray-300 bg-white px-2 py-1 text-xs text-black"
    >
      {LOAD_STATUSES.map((s) => (
        <option key={s.value} value={s.value}>
          {s.label}
        </option>
      ))}
    </select>
  );
  const actions = (
    <div className="flex gap-2 text-xs">
      <button
        onClick={onEdit}
        className="font-medium text-green-600 hover:underline"
      >
        Edit
      </button>
      <button
        onClick={handleDelete}
        disabled={pending}
        className="font-medium text-red-600 hover:underline"
      >
        Delete
      </button>
    </div>
  );

  if (compact) {
    return (
      <div className={`rounded-lg border px-3 py-1.5 shadow-sm ${borderClass}`}>
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
          <div className="min-w-0 flex-1">
            {selectedLotGrowers && selectedLotGrowers.length > 0 && (
              <p className="mb-1 inline-block rounded bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-800 dark:bg-amber-900/40 dark:text-amber-300">
                📦 Selected Lot: {selectedLotGrowers.join(", ")}
              </p>
            )}
            {load.claim_flag && (
              <div className="mb-1">
                <ClaimBanner load={load} />
              </div>
            )}
            {rejections.map((r) => (
              <div key={r.id} className="mb-1">
                <RejectionBanner rejection={r} load={load} />
              </div>
            ))}
            <LoadSummary load={load} dateFirst={dateFirst} compact chargeTotal={chargeTotal} />
            <EtaTiles load={load} compact />
            {unsignedWhenDelivered && (
              <p className="mt-1 inline-block rounded bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-800" title="Delivered, but the carrier hasn't signed the rate confirmation yet - it stays on their Broker Pending List until they do">
                ⚠ Delivered - rate con not signed yet
              </p>
            )}
          </div>
          <div className="flex shrink-0 items-center gap-3">
            {load.status === "complete" && (
              <SendDeliveredNoticeButton load={load} className="rounded-md border border-black/20 px-2 py-1 text-xs font-medium hover:bg-black/5 dark:border-white/20 dark:hover:bg-white/10" />
            )}
            <button
              onClick={() => setShowExtras((v) => !v)}
              className="rounded-md border border-black/20 px-2 py-1 text-xs font-medium hover:bg-black/5 dark:border-white/20 dark:hover:bg-white/10"
              title="Freight charges and claim flag"
            >
              💲 Charges{charges.length > 0 ? ` (${charges.length})` : ""}
            </button>
            {statusSelect}
            {actions}
          </div>
        </div>
        {showExtras && (
          <div className="mt-2">
            <LoadClaimCharges load={load} charges={charges} />
          </div>
        )}
      </div>
    );
  }

  return (
    <div className={`rounded-lg border p-3 shadow-sm ${borderClass}`}>
      {selectedLotGrowers && selectedLotGrowers.length > 0 && (
        <p className="mb-2 rounded bg-amber-100 px-2 py-1 text-xs font-medium text-amber-800 dark:bg-amber-900/40 dark:text-amber-300">
          📦 Selected Lot: {selectedLotGrowers.join(", ")}
        </p>
      )}
      {load.claim_flag && (
        <div className="mb-2">
          <ClaimBanner load={load} />
        </div>
      )}
      {rejections.map((r) => (
        <div key={r.id} className="mb-2">
          <RejectionBanner rejection={r} load={load} />
        </div>
      ))}
      <LoadSummary load={load} dateFirst={dateFirst} chargeTotal={chargeTotal} stopActions={(stop) => <StopPodControls stop={stop} loadId={load.id} />} />

      <EtaTiles load={load} />

      <div className="mt-2">
        <LoadClaimCharges
          load={load}
          charges={charges}
          flags={
            <>
              {load.status === "pending_to_load" && (
                <button
                  onClick={handleToggleReady}
                  disabled={pending}
                  className={`rounded px-2 py-0.5 text-xs font-medium ${
                    load.ready_to_load
                      ? "bg-green-100 text-green-700 dark:bg-green-900/40 dark:text-green-300"
                      : "bg-red-100 text-red-700 dark:bg-red-900/40 dark:text-red-300"
                  }`}
                >
                  {load.ready_to_load ? "Ready to Load" : "Not Ready"}
                </button>
              )}
              {load.status !== "complete" && (
                <button
                  onClick={handleToggleRateCon}
                  disabled={pending}
                  className={`rounded px-2 py-0.5 text-xs font-medium ${
                    load.rate_con_sent
                      ? "bg-green-100 text-green-700 dark:bg-green-900/40 dark:text-green-300"
                      : "bg-red-100 text-red-700 dark:bg-red-900/40 dark:text-red-300"
                  }`}
                >
                  {load.rate_con_sent ? "Rate Con Sent" : "⚠ Rate Con Not Sent"}
                </button>
              )}
              {load.status === "on_the_road" && (
                <button
                  onClick={handleTogglePod}
                  disabled={pending}
                  className={`rounded px-2 py-0.5 text-xs font-medium ${load.pod_pending ? "bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300" : "border border-black/20 hover:bg-black/5 dark:border-white/20"}`}
                  title="The carrier says this load is delivered - waiting on the signed POD"
                >
                  📄 {load.pod_pending ? "Pending POD" : "Mark pending POD"}
                </button>
              )}
              {load.status !== "pending_to_load" && (
                <AddPodButton load={load} className="rounded px-2 py-0.5 text-xs font-medium border border-black/20 hover:bg-black/5 dark:border-white/20" />
              )}
              {load.status === "complete" && (
                <SendDeliveredNoticeButton load={load} className="rounded px-2 py-0.5 text-xs font-medium border border-black/20 hover:bg-black/5 dark:border-white/20" />
              )}
              {load.status !== "complete" && load.broker_id && load.rate_con_sent && (
                <span
                  className={`rounded px-2 py-0.5 text-xs font-medium ${load.ratecon_signed_at ? "bg-green-100 text-green-700 dark:bg-green-900/40 dark:text-green-300" : "bg-black/5 text-black/60 dark:bg-white/10 dark:text-white/60"}`}
                  title={load.ratecon_signed_at ? `Signed by ${load.ratecon_signed_by ?? "the carrier"} on their Broker Pending List` : "The carrier hasn't e-signed the rate confirmation yet"}
                >
                  {load.ratecon_signed_at ? "✍ Carrier signed" : "✍ Not signed"}
                </span>
              )}
              {load.status !== "complete" && load.broker_id && load.rate !== null && (
                <span
                  className={`rounded px-2 py-0.5 text-xs font-medium ${load.rate_confirmed_at && Number(load.rate_confirmed_amount) === Number(load.rate) ? "bg-green-100 text-green-700 dark:bg-green-900/40 dark:text-green-300" : "bg-black/5 text-black/60 dark:bg-white/10 dark:text-white/60"}`}
                >
                  {load.rate_confirmed_at && Number(load.rate_confirmed_amount) === Number(load.rate) ? "✓ Rate confirmed" : "Rate not confirmed"}
                </span>
              )}
              {load.pod_submitted_at && (
                <button
                  onClick={() => setShowPod((v) => !v)}
                  aria-expanded={showPod}
                  className="rounded bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-800 hover:bg-amber-200 dark:bg-amber-900/40 dark:text-amber-300"
                  title="The carrier uploaded a POD - click to review it here"
                >
                  📎 POD to review {showPod ? "▴" : "▾"}
                </button>
              )}
              {load.status === "on_the_road" && <OnSiteButton load={load} className="rounded px-2 py-0.5 text-xs font-medium border border-black/20 hover:bg-black/5 dark:border-white/20" />}
              {load.status === "on_the_road" && <RequestUpdateButton load={load} className="rounded px-2 py-0.5 text-xs font-medium border border-black/20 hover:bg-black/5 dark:border-white/20" />}
              {load.status === "on_the_road" && <SendCustomerUpdateButton load={load} className="rounded px-2 py-0.5 text-xs font-medium border border-black/20 hover:bg-black/5 dark:border-white/20" />}
            </>
          }
        />
      </div>

      {load.pod_submitted_at && showPod && (
        <div className="mt-2">
          {podReview ? (
            <PodRow pod={podReview} label="this load" />
          ) : (
            <StalePodAlert loadId={load.id} onDone={() => setShowPod(false)} />
          )}
        </div>
      )}

      <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
        {statusSelect}
        {actions}
      </div>
    </div>
  );
}
