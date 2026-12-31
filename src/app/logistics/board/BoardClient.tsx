"use client";

import { useMemo, useState } from "react";
import { stopClient } from "@/lib/stopClient";
import { formatDate } from "@/lib/dates";
import { groupByLoadingDate } from "@/lib/loadGrouping";
import type { LoadCharge } from "@/lib/loadCharges";
import type { LoadRejection } from "@/lib/loadRejections";
import {
  LOAD_STATUSES,
  type Broker,
  type Load,
  type LoadStatus,
} from "@/lib/types";
import type { Submissions } from "@/lib/brokerPortal/staffReview";
import BrokerSubmissions from "./BrokerSubmissions";
import BrokerOrdersPopout from "../BrokerOrdersPopout";
import CanceledPanel from "./CanceledPanel";
import LoadCard from "./LoadCard";
import LoadRow from "./LoadRow";
import { DOT_LEGEND, loadFlags } from "./loadAttention";
import LoadModal from "./LoadModal";
import PendingOrdersCheck from "./PendingOrdersCheck";
import { pendingPods } from "./pendingPod";
import PendingPodReport from "./PendingPodReport";
import RateConfirmationImport from "./RateConfirmationImport";

// The three working stages plus Canceled (trucks canceled with a reason and a note, kept rather than deleted).
const TABS: { value: LoadStatus; label: string }[] = [...LOAD_STATUSES, { value: "canceled", label: "Canceled" }];

export default function BoardClient({
  loads,
  brokers,
  hubOptions,
  cityOptions,
  initialOverdueLoads,
  chargesByLoadId,
  rejectionsByLoadId,
  selectedLotsByLoadId,
  submissions,
  customerUpdateByLoadId,
}: {
  loads: Load[];
  brokers: Broker[];
  hubOptions: string[];
  cityOptions: string[];
  initialOverdueLoads: Load[] | null;
  chargesByLoadId: Record<string, LoadCharge[]>;
  rejectionsByLoadId: Record<string, LoadRejection[]>;
  selectedLotsByLoadId: Record<string, string[]>;
  submissions: Submissions;
  customerUpdateByLoadId: Record<string, { sentAt: string; body: string }>;
}) {
  const [editingLoad, setEditingLoad] = useState<Load | null | undefined>(
    undefined,
  );
  const [newStatus, setNewStatus] = useState<LoadStatus>("pending_to_load");
  const [customerFilter, setCustomerFilter] = useState("");
  const [orderSearch, setOrderSearch] = useState("");
  const [carrierFilter, setCarrierFilter] = useState("");
  const [tab, setTab] = useState<LoadStatus>("pending_to_load");
  const [attentionOnly, setAttentionOnly] = useState(false);
  const [openIds, setOpenIds] = useState<Set<string>>(new Set());
  const [completeShown, setCompleteShown] = useState(40);
  const [podReportOpen, setPodReportOpen] = useState(false);
  const podsPending = useMemo(() => pendingPods(loads), [loads]);

  const modalOpen = editingLoad !== undefined;

  // Only customers who actually have a stop on the list right now - never a
  // static/fixed list, so it always reflects what's actually on the board.
  const customerOptions = useMemo(() => {
    const names = new Set<string>();
    for (const load of loads) {
      for (const stop of load.load_stops) {
        if (stopClient(stop)) names.add(stopClient(stop));
      }
    }
    return Array.from(names).sort((a, b) => a.localeCompare(b));
  }, [loads]);

  // Trucks a new rate confirmation can still be added to: everything not yet Delivered.
  const existingLoads = useMemo(
    () =>
      loads
        .filter((l) => l.status !== "complete" && l.status !== "canceled")
        .map((l) => {
          const stops = [...l.load_stops].sort((a, b) => a.position - b.position);
          const orders = stops.map((s) => (s.order_number ? `#${s.order_number}` : stopClient(s))).filter(Boolean).join(" + ");
          const date = l.loading_date ? l.loading_date.slice(5).replace("-", "/") : "";
          return { id: l.id, label: [orders || "Load", l.brokers?.name, date && `loads ${date}`].filter(Boolean).join(" · ") };
        }),
    [loads],
  );

  const carrierOptions = useMemo(() => {
    const names = new Set<string>();
    for (const load of loads) if (load.brokers?.name?.trim()) names.add(load.brokers.name.trim());
    return Array.from(names).sort((a, b) => a.localeCompare(b));
  }, [loads]);

  // Everything except the "needs attention" switch - so its count always shows how many loads it would narrow to.
  const searched = useMemo(() => {
    const q = orderSearch.trim().toLowerCase().replace(/^#/, "");
    return loads.filter(
      (l) =>
        (!customerFilter || l.load_stops.some((s) => stopClient(s) === customerFilter || s.client_name?.trim() === customerFilter)) &&
        (!carrierFilter || l.brokers?.name?.trim() === carrierFilter) &&
        (!q ||
          l.load_stops.some((s) => (s.order_number ?? "").toLowerCase().includes(q) || (s.po_number ?? "").toLowerCase().includes(q))),
    );
  }, [loads, customerFilter, carrierFilter, orderSearch]);

  const needsAttention = (l: Load) => loadFlags(l, rejectionsByLoadId[l.id]?.length ?? 0).length > 0;
  const attentionCount = useMemo(
    () => searched.filter((l) => loadFlags(l, rejectionsByLoadId[l.id]?.length ?? 0).length > 0).length,
    [searched, rejectionsByLoadId],
  );
  const filteredLoads = attentionOnly ? searched.filter(needsAttention) : searched;
  const countOf = (status: LoadStatus) => filteredLoads.filter((l) => l.status === status).length;
  const anyFilter = Boolean(customerFilter || carrierFilter || orderSearch.trim() || attentionOnly);

  function toggleOpen(id: string) {
    setOpenIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  const podsByLoad = new Map(submissions.pods.map((p) => [p.loadId, p]));

  function renderRow(load: Load) {
    return (
      <LoadRow
        key={load.id}
        load={load}
        rejectionCount={rejectionsByLoadId[load.id]?.length ?? 0}
        chargeTotal={(chargesByLoadId[load.id] ?? []).reduce((sum, c) => sum + Number(c.amount), 0)}
        hasSelectedLot={(selectedLotsByLoadId[load.id] ?? []).length > 0}
        customerUpdate={customerUpdateByLoadId[load.id] ?? null}
        open={openIds.has(load.id)}
        onToggle={() => toggleOpen(load.id)}
      >
        {load.status === "canceled" ? (
          <CanceledPanel load={load} onEdit={() => setEditingLoad(load)} />
        ) : (
          <LoadCard
            load={load}
            onEdit={() => setEditingLoad(load)}
            charges={chargesByLoadId[load.id]}
            rejections={rejectionsByLoadId[load.id]}
            selectedLotGrowers={selectedLotsByLoadId[load.id]}
            podReview={podsByLoad.get(load.id)}
          />
        )}
      </LoadRow>
    );
  }

  const rawTabLoads = filteredLoads.filter((l) => l.status === tab);
  // Delivered loads read newest-first; everything else keeps the server's oldest-first order (loads are fetched sorted
  // ascending by loading_date, which is what Pending to Load's day-by-day grouping expects).
  const tabLoads =
    tab === "complete"
      ? [...rawTabLoads].sort((a, b) => (b.loading_date ?? "").localeCompare(a.loading_date ?? ""))
      : tab === "canceled"
        ? [...rawTabLoads].sort((a, b) => (b.canceled_at ?? "").localeCompare(a.canceled_at ?? ""))
        : rawTabLoads;
  const otherHits = TABS.filter((st) => st.value !== tab && countOf(st.value) > 0);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-2">
        <BrokerOrdersPopout loads={loads} />
        {/* The check opens by itself the first time each day; this button opens it any time. */}
        <PendingOrdersCheck
          loads={loads}
          chargesByLoadId={chargesByLoadId}
          brokers={brokers}
          hubOptions={hubOptions}
          cityOptions={cityOptions}
          autoOpen={initialOverdueLoads !== null}
        />
      </div>

      <BrokerSubmissions submissions={submissions} loads={loads} />

      <RateConfirmationImport
        brokers={brokers}
        hubOptions={hubOptions}
        cityOptions={cityOptions}
        existingLoads={existingLoads}
      />

      <div className="@container space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <input
            value={orderSearch}
            onChange={(e) => setOrderSearch(e.target.value)}
            placeholder="Search order or PO #"
            aria-label="Search order or PO number"
            className="w-44 rounded-md border border-gray-300 bg-white px-2 py-1.5 text-sm text-black"
          />
          <select
            value={customerFilter}
            onChange={(e) => setCustomerFilter(e.target.value)}
            aria-label="Filter by customer"
            className="rounded-md border border-gray-300 bg-white px-2 py-1.5 text-sm text-black"
          >
            <option value="">All customers</option>
            {customerOptions.map((name) => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
          </select>
          <select
            value={carrierFilter}
            onChange={(e) => setCarrierFilter(e.target.value)}
            aria-label="Filter by carrier"
            className="rounded-md border border-gray-300 bg-white px-2 py-1.5 text-sm text-black"
          >
            <option value="">All carriers</option>
            {carrierOptions.map((name) => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
          </select>
          <button
            onClick={() => setAttentionOnly((v) => !v)}
            aria-pressed={attentionOnly}
            title="Show only the loads with something that needs you: not ready, missing appointment, rate con not sent, no ETA, POD to review, claims, rejections"
            className={`rounded-md border px-2.5 py-1.5 text-sm font-medium ${
              attentionOnly
                ? "border-red-600 bg-red-600 text-white"
                : "border-red-300 bg-red-50 text-red-700 hover:bg-red-100 dark:border-red-800 dark:bg-red-900/30 dark:text-red-300"
            }`}
          >
            ⚠ Needs attention {attentionCount}
          </button>
          <button
            onClick={() => setPodReportOpen(true)}
            title="Which loads and carriers still owe a POD - sort, filter and print"
            className="rounded-md border border-amber-400 bg-amber-50 px-2.5 py-1.5 text-sm font-medium text-amber-800 hover:bg-amber-100 dark:border-amber-700 dark:bg-amber-900/30 dark:text-amber-300"
          >
            Pending POD {podsPending.length}
          </button>
          {anyFilter && (
            <button
              onClick={() => {
                setOrderSearch("");
                setCustomerFilter("");
                setCarrierFilter("");
                setAttentionOnly(false);
              }}
              className="text-xs font-medium text-black/50 hover:underline dark:text-white/50"
            >
              Clear filters
            </button>
          )}
          <span className="flex-1" />
          <button
            onClick={() => {
              setNewStatus(tab);
              setEditingLoad(null);
            }}
            className="rounded-md bg-green-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-green-700"
          >
            + Add Load
          </button>
        </div>

        <div className="flex flex-wrap gap-1.5 border-b-2 border-green-600 pb-2">
          {TABS.map((st) => (
            <button
              key={st.value}
              onClick={() => setTab(st.value)}
              aria-pressed={tab === st.value}
              className={`rounded-md border px-3 py-1.5 text-sm font-medium ${
                tab === st.value
                  ? "border-green-600 bg-green-600 text-white"
                  : "border-black/15 hover:bg-black/5 dark:border-white/20 dark:hover:bg-white/10"
              }`}
            >
              {st.label} <span className={tab === st.value ? "opacity-80" : "text-black/45 dark:text-white/45"}>{countOf(st.value)}</span>
            </button>
          ))}
        </div>

        {tabLoads.length === 0 ? (
          <div className="py-6 text-sm text-black/50 dark:text-white/50">
            <p>{anyFilter ? "No loads here match the filters." : "No loads here."}</p>
            {otherHits.length > 0 && (
              <p className="mt-1">
                Matches in:{" "}
                {otherHits.map((st, i) => (
                  <span key={st.value}>
                    {i > 0 && ", "}
                    <button onClick={() => setTab(st.value)} className="font-medium text-green-700 hover:underline dark:text-green-400">
                      {st.label} ({countOf(st.value)})
                    </button>
                  </span>
                ))}
              </p>
            )}
          </div>
        ) : tab === "pending_to_load" ? (
          <div>
            {groupByLoadingDate(tabLoads).map((group) => {
              const ready = group.loads.filter((l) => l.ready_to_load).length;
              return (
                <div key={group.date ?? "no-date"}>
                  <h3 className="mb-1 mt-4 flex flex-wrap items-baseline justify-between gap-2 text-sm font-semibold">
                    <span>{group.date ? formatDate(group.date) : "No Date Set"}</span>
                    <span className="text-xs font-normal text-black/55 dark:text-white/55">
                      {group.loads.length} {group.loads.length === 1 ? "load" : "loads"} · {ready} ready
                      {group.loads.length - ready > 0 ? ` · ${group.loads.length - ready} not ready` : ""}
                    </span>
                  </h3>
                  <div className="border-t border-black/10 dark:border-white/10">{group.loads.map(renderRow)}</div>
                </div>
              );
            })}
          </div>
        ) : (
          <div className="border-t border-black/10 dark:border-white/10">
            {(tab === "complete" ? tabLoads.slice(0, completeShown) : tabLoads).map(renderRow)}
            {tab === "complete" && tabLoads.length > completeShown && (
              <div className="py-3 text-center">
                <button
                  onClick={() => setCompleteShown((n) => n + 40)}
                  className="rounded-md border border-black/20 px-3 py-1.5 text-sm font-medium hover:bg-black/5 dark:border-white/20 dark:hover:bg-white/10"
                >
                  Show {Math.min(40, tabLoads.length - completeShown)} more ({tabLoads.length - completeShown} older)
                </button>
              </div>
            )}
          </div>
        )}

        {tab !== "canceled" && (
        <p className="text-[11px] text-black/50 dark:text-white/50">
          Dots, left to right: {DOT_LEGEND[tab]}. Green is done, red is not done yet (not ready, rate con not sent, not signed, not confirmed), amber is a POD waiting for your review, grey does not apply. A red bar on the left means something needs you.
        </p>
        )}
      </div>

      {podReportOpen && (
        <PendingPodReport
          rows={podsPending}
          initialCarrier={carrierFilter}
          onClose={() => setPodReportOpen(false)}
          onOpenLoad={(load) => {
            setPodReportOpen(false);
            setEditingLoad(load);
          }}
        />
      )}
      {modalOpen && (
        <LoadModal
          load={editingLoad ?? null}
          brokers={brokers}
          hubOptions={hubOptions}
          cityOptions={cityOptions}
          initialStatus={newStatus}
          onClose={() => setEditingLoad(undefined)}
        />
      )}
    </div>
  );
}
