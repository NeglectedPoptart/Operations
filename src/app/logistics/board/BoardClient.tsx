"use client";

import { useMemo, useState } from "react";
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
import LoadCard from "./LoadCard";
import LoadModal from "./LoadModal";
import PendingOrdersCheck from "./PendingOrdersCheck";
import RateConfirmationImport from "./RateConfirmationImport";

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
}) {
  const [editingLoad, setEditingLoad] = useState<Load | null | undefined>(
    undefined,
  );
  const [newStatus, setNewStatus] = useState<LoadStatus>("pending_to_load");
  const [customerFilter, setCustomerFilter] = useState("");
  const [orderSearch, setOrderSearch] = useState("");

  const modalOpen = editingLoad !== undefined;

  // Only customers who actually have a stop on the list right now - never a
  // static/fixed list, so it always reflects what's actually on the board.
  const customerOptions = useMemo(() => {
    const names = new Set<string>();
    for (const load of loads) {
      for (const stop of load.load_stops) {
        if (stop.client_name?.trim()) names.add(stop.client_name.trim());
      }
    }
    return Array.from(names).sort((a, b) => a.localeCompare(b));
  }, [loads]);

  // Trucks a new rate confirmation can still be added to: everything not yet Delivered.
  const existingLoads = useMemo(
    () =>
      loads
        .filter((l) => l.status !== "complete")
        .map((l) => {
          const stops = [...l.load_stops].sort((a, b) => a.position - b.position);
          const orders = stops.map((s) => (s.order_number ? `#${s.order_number}` : s.client_name)).filter(Boolean).join(" + ");
          const date = l.loading_date ? l.loading_date.slice(5).replace("-", "/") : "";
          return { id: l.id, label: [orders || "Load", l.brokers?.name, date && `loads ${date}`].filter(Boolean).join(" · ") };
        }),
    [loads],
  );

  const filteredLoads = useMemo(() => {
    const q = orderSearch.trim().toLowerCase().replace(/^#/, "");
    return loads.filter(
      (l) =>
        (!customerFilter || l.load_stops.some((s) => s.client_name?.trim() === customerFilter)) &&
        (!q ||
          l.load_stops.some((s) => (s.order_number ?? "").toLowerCase().includes(q) || (s.po_number ?? "").toLowerCase().includes(q))),
    );
  }, [loads, customerFilter, orderSearch]);

  return (
    <div className="space-y-8">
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
        <label className="flex items-center gap-2 text-sm">
          <span className="font-medium">Search order #</span>
          <input
            value={orderSearch}
            onChange={(e) => setOrderSearch(e.target.value)}
            placeholder="Order or PO number"
            className="w-44 rounded-md border border-gray-300 bg-white px-2 py-1.5 text-sm text-black"
          />
        </label>
        {orderSearch && (
          <button onClick={() => setOrderSearch("")} className="text-xs font-medium text-black/50 hover:underline dark:text-white/50">
            Clear
          </button>
        )}
        <label className="flex items-center gap-2 text-sm">
          <span className="font-medium">Filter by customer</span>
          <select
            value={customerFilter}
            onChange={(e) => setCustomerFilter(e.target.value)}
            className="rounded-md border border-gray-300 bg-white px-2 py-1.5 text-sm text-black"
          >
            <option value="">All customers</option>
            {customerOptions.map((name) => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
          </select>
        </label>
        {customerFilter && (
          <button
            onClick={() => setCustomerFilter("")}
            className="text-xs font-medium text-black/50 hover:underline dark:text-white/50"
          >
            Clear
          </button>
        )}
      </div>

      <BrokerSubmissions submissions={submissions} loads={loads} />

      <RateConfirmationImport
        brokers={brokers}
        hubOptions={hubOptions}
        cityOptions={cityOptions}
        existingLoads={existingLoads}
      />

      {LOAD_STATUSES.map((section) => {
        const rawSectionLoads = filteredLoads.filter(
          (l) => l.status === section.value,
        );
        // Completed loads read newest-first - everything else keeps the
        // server's oldest-first order (loads are fetched sorted ascending by
        // loading_date, which is what "Pending to Load"'s day-by-day
        // grouping below expects).
        const sectionLoads =
          section.value === "complete"
            ? [...rawSectionLoads].sort((a, b) =>
                (b.loading_date ?? "").localeCompare(a.loading_date ?? ""),
              )
            : rawSectionLoads;
        return (
          <section key={section.value}>
            <div className="mb-3 flex items-center justify-between border-b-2 border-green-600 pb-2">
              <h2 className="text-lg font-bold text-green-700 dark:text-green-400">
                {section.label}{" "}
                <span className="text-sm font-normal text-black/40">
                  ({sectionLoads.length})
                </span>
              </h2>
              <button
                onClick={() => {
                  setNewStatus(section.value);
                  setEditingLoad(null);
                }}
                className="rounded-md bg-green-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-green-700"
              >
                + Add Load
              </button>
            </div>
            {sectionLoads.length === 0 ? (
              <p className="text-sm text-black/40 dark:text-white/40">
                No loads here.
              </p>
            ) : section.value === "pending_to_load" ? (
              <div className="space-y-5">
                {groupByLoadingDate(sectionLoads).map((group, idx) => (
                  <div
                    key={group.date ?? "no-date"}
                    className={
                      idx > 0
                        ? "border-t border-dashed border-black/15 pt-4 dark:border-white/20"
                        : undefined
                    }
                  >
                    <h3 className="mb-2 text-sm font-semibold text-black/60 dark:text-white/60">
                      {group.date ? formatDate(group.date) : "No Date Set"}{" "}
                      <span className="font-normal text-black/40">
                        ({group.loads.length})
                      </span>
                    </h3>
                    <div className="grid gap-3 sm:grid-cols-2">
                      {group.loads.map((load) => (
                        <LoadCard
                          key={load.id}
                          load={load}
                          onEdit={() => setEditingLoad(load)}
                          dateFirst
                          charges={chargesByLoadId[load.id]}
                          rejections={rejectionsByLoadId[load.id]}
                          selectedLotGrowers={selectedLotsByLoadId[load.id]}
                        />
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div
                className={
                  section.value === "complete"
                    ? "space-y-1.5"
                    : "grid gap-3 sm:grid-cols-2"
                }
              >
                {sectionLoads.map((load) => (
                  <LoadCard
                    key={load.id}
                    load={load}
                    compact={section.value === "complete"}
                    onEdit={() => setEditingLoad(load)}
                    charges={chargesByLoadId[load.id]}
                    rejections={rejectionsByLoadId[load.id]}
                    selectedLotGrowers={selectedLotsByLoadId[load.id]}
                  />
                ))}
              </div>
            )}
          </section>
        );
      })}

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
