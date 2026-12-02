"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useConfirm } from "@/components/ConfirmProvider";
import { formatDate } from "@/lib/dates";
import {
  SR_INBOUND_TERMS,
  termsLabel,
  type MxGrower,
  type SrInbound,
  type SrInboundLine,
  type SrInboundOrigin,
  type SrInboundTerms,
  type SrItem,
  type SrVendor,
} from "@/lib/types";
import { cancelInbound, createInbound, priceInboundLines, receiveInbound } from "./actions";
import { createVendor } from "../inventory/actions";

export interface LocalLink {
  id: string;
  label: string;
}
export interface MxLink {
  id: string;
  growerId: string | null;
  label: string;
}

const field = "w-full rounded border border-gray-300 bg-white px-2 py-1 text-sm text-black";
const label = "block text-xs font-medium text-black/60 dark:text-white/60";

const TERMS_BADGE: Record<string, string> = {
  standard: "bg-black/5 text-black/70 dark:bg-white/10 dark:text-white/70",
  consignment: "bg-purple-100 text-purple-800 dark:bg-purple-900/40 dark:text-purple-300",
  pas: "bg-sky-100 text-sky-800 dark:bg-sky-900/40 dark:text-sky-300",
  hard_money: "bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300",
};
const STATUS_BADGE: Record<string, string> = {
  expected: "bg-yellow-100 text-yellow-800 dark:bg-yellow-900/40 dark:text-yellow-300",
  partial: "bg-orange-100 text-orange-800 dark:bg-orange-900/40 dark:text-orange-300",
  received: "bg-green-100 text-green-700 dark:bg-green-900/40 dark:text-green-300",
  cancelled: "bg-black/10 text-black/50 dark:bg-white/10 dark:text-white/50",
};

function itemLabel(item: SrItem): string {
  return [item.name, item.pack_style, item.size].filter(Boolean).join(" - ");
}

interface LineDraft {
  key: string;
  itemId: string;
  qty: string;
  cost: string;
}
const blankLine = (): LineDraft => ({ key: crypto.randomUUID(), itemId: "", qty: "", cost: "" });

export default function InboundsClient({
  setupMissing,
  items,
  vendors: initialVendors,
  growers,
  inbounds,
  lines,
  localLinks,
  mxLinks,
}: {
  setupMissing: boolean;
  items: SrItem[];
  vendors: SrVendor[];
  growers: Pick<MxGrower, "id" | "name">[];
  inbounds: SrInbound[];
  lines: SrInboundLine[];
  localLinks: LocalLink[];
  mxLinks: MxLink[];
}) {
  const router = useRouter();
  const confirm = useConfirm();
  const [, startTransition] = useTransition();
  const [vendors, setVendors] = useState(initialVendors);

  // ---- new inbound form
  const [origin, setOrigin] = useState<SrInboundOrigin>("local");
  const [terms, setTerms] = useState<SrInboundTerms>("standard");
  const [vendorId, setVendorId] = useState("");
  const [growerId, setGrowerId] = useState("");
  const [reference, setReference] = useState("");
  const [expectedDate, setExpectedDate] = useState("");
  const [warehouse, setWarehouse] = useState("");
  const [notes, setNotes] = useState("");
  const [linkId, setLinkId] = useState("");
  const [draftLines, setDraftLines] = useState<LineDraft[]>([blankLine()]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const termOptions = SR_INBOUND_TERMS[origin];
  const priced = termOptions.find((t) => t.value === terms)?.priced ?? false;

  function pickOrigin(o: SrInboundOrigin) {
    setOrigin(o);
    setTerms(SR_INBOUND_TERMS[o][0].value);
    setLinkId("");
  }

  const mxLinkOptions = useMemo(() => mxLinks.filter((m) => !growerId || !m.growerId || m.growerId === growerId), [mxLinks, growerId]);

  async function addVendor() {
    const name = window.prompt("New vendor name?")?.trim();
    if (!name) return;
    try {
      const v = (await createVendor(name)) as SrVendor;
      setVendors((prev) => [...prev, v].sort((a, b) => a.name.localeCompare(b.name)));
      setVendorId(v.id);
    } catch {
      setError(`Couldn't add "${name}" - a vendor with that name may already exist.`);
    }
  }

  async function save(receiveNow: boolean) {
    setError(null);
    setBusy(true);
    const r = await createInbound({
      origin,
      terms,
      vendorId: vendorId || null,
      growerId: growerId || null,
      reference,
      expectedDate: expectedDate || null,
      warehouse,
      notes,
      linkedLocalInboundId: origin === "local" ? linkId || null : null,
      linkedMxArrivalId: origin === "mexican" ? linkId || null : null,
      lines: draftLines.map((l) => ({ itemId: l.itemId, qty: Number(l.qty), unitCost: l.cost.trim() === "" ? null : Number(l.cost) })),
      receiveNow,
    });
    setBusy(false);
    if ("error" in r) return setError(r.error);
    setReference("");
    setExpectedDate("");
    setNotes("");
    setLinkId("");
    setDraftLines([blankLine()]);
    startTransition(() => router.refresh());
  }

  function patchLine(key: string, patch: Partial<LineDraft>) {
    setDraftLines((prev) => prev.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  }

  // ---- list
  const [filter, setFilter] = useState<"open" | "received" | "all">("open");
  const [originFilter, setOriginFilter] = useState<"all" | SrInboundOrigin>("all");
  const [expanded, setExpanded] = useState<string | null>(null);
  const itemById = useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);
  const vendorName = useMemo(() => new Map(vendors.map((v) => [v.id, v.name])), [vendors]);
  const growerName = useMemo(() => new Map(growers.map((g) => [g.id, g.name])), [growers]);
  const linesByInbound = useMemo(() => {
    const m = new Map<string, SrInboundLine[]>();
    for (const l of lines) m.set(l.inbound_id, [...(m.get(l.inbound_id) ?? []), l]);
    return m;
  }, [lines]);

  const shown = inbounds.filter((i) => {
    if (originFilter !== "all" && i.origin !== originFilter) return false;
    if (filter === "open") return i.status === "expected" || i.status === "partial";
    if (filter === "received") return i.status === "received";
    return true;
  });

  const [recvQty, setRecvQty] = useState<Record<string, string>>({});
  const [recvLot, setRecvLot] = useState<Record<string, string>>({});
  const [costs, setCosts] = useState<Record<string, string>>({});
  const [rowError, setRowError] = useState<string | null>(null);

  async function receive(inbound: SrInbound, all: boolean) {
    setRowError(null);
    const ls = linesByInbound.get(inbound.id) ?? [];
    const quantities: Record<string, number> = {};
    for (const l of ls) quantities[l.id] = Number(recvQty[l.id] ?? 0);
    const r = await receiveInbound(inbound.id, { lotNumber: recvLot[inbound.id] ?? "", fullQty: all, quantities });
    if ("error" in r) return setRowError(r.error);
    setRecvQty({});
    startTransition(() => router.refresh());
  }

  async function cancel(inbound: SrInbound) {
    if (!(await confirm("Cancel this inbound? Nothing has been received against it."))) return;
    const r = await cancelInbound(inbound.id);
    if ("error" in r) return setRowError(r.error);
    startTransition(() => router.refresh());
  }

  async function savePrices(inbound: SrInbound) {
    const parsed: Record<string, number> = {};
    for (const l of linesByInbound.get(inbound.id) ?? []) {
      const v = costs[l.id];
      if (v !== undefined && v.trim() !== "") parsed[l.id] = Number(v);
    }
    const r = await priceInboundLines(inbound.id, parsed);
    if ("error" in r) return setRowError(r.error);
    setCosts({});
    startTransition(() => router.refresh());
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-semibold">Inbounds</h1>
        <p className="text-sm text-black/60 dark:text-white/60">Enter product coming in - Local or Mexican - and receive it into inventory.</p>
      </div>

      {setupMissing && <p className="rounded-md bg-yellow-100 p-3 text-sm text-yellow-900">Inbounds aren&apos;t set up yet - run migration 183 in Supabase.</p>}

      {/* New inbound */}
      <section className="space-y-4 rounded-lg border border-black/10 p-4 dark:border-white/10">
        <div className="flex flex-wrap items-center gap-3">
          <div className="inline-flex overflow-hidden rounded-md border border-black/20 text-sm dark:border-white/20">
            {(["local", "mexican"] as const).map((o) => (
              <button
                key={o}
                type="button"
                onClick={() => pickOrigin(o)}
                className={`px-4 py-1.5 font-medium ${origin === o ? "bg-green-600 text-white" : "hover:bg-black/5 dark:hover:bg-white/10"}`}
              >
                {o === "local" ? "Local" : "Mexican"}
              </button>
            ))}
          </div>
          <div className="flex flex-wrap gap-2">
            {termOptions.map((t) => (
              <button
                key={t.value}
                type="button"
                onClick={() => setTerms(t.value)}
                title={t.hint}
                className={`rounded-md border px-3 py-1.5 text-sm font-medium ${terms === t.value ? "border-green-600 bg-green-50 text-green-800 dark:bg-green-900/30 dark:text-green-300" : "border-black/20 hover:bg-black/5 dark:border-white/20 dark:hover:bg-white/10"}`}
              >
                {t.label}
              </button>
            ))}
          </div>
          <span className="text-xs text-black/50 dark:text-white/50">{termOptions.find((t) => t.value === terms)?.hint}</span>
        </div>

        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {origin === "local" ? (
            <div className="col-span-2">
              <label className={label}>Vendor</label>
              <div className="flex gap-2">
                <select value={vendorId} onChange={(e) => setVendorId(e.target.value)} className={field}>
                  <option value="">Select vendor...</option>
                  {vendors.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.name}
                    </option>
                  ))}
                </select>
                <button type="button" onClick={addVendor} className="whitespace-nowrap text-xs font-medium text-green-700 hover:underline dark:text-green-400">
                  + New
                </button>
              </div>
            </div>
          ) : (
            <div className="col-span-2">
              <label className={label}>Grower</label>
              <select
                value={growerId}
                onChange={(e) => {
                  setGrowerId(e.target.value);
                  setLinkId("");
                }}
                className={field}
              >
                <option value="">Select grower...</option>
                {growers.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.name}
                  </option>
                ))}
              </select>
            </div>
          )}
          <div>
            <label className={label}>{origin === "local" ? "Vendor PO #" : "Manifesto"}</label>
            <input value={reference} onChange={(e) => setReference(e.target.value)} className={field} />
          </div>
          <div>
            <label className={label}>Expected</label>
            <input type="date" value={expectedDate} onChange={(e) => setExpectedDate(e.target.value)} className={field} />
          </div>
          <div>
            <label className={label}>Warehouse</label>
            <input value={warehouse} onChange={(e) => setWarehouse(e.target.value)} placeholder="Envision" className={field} />
          </div>
          <div className="col-span-2">
            <label className={label}>{origin === "local" ? "Already on the Local Inbounds sheet?" : "Already on the Mexico Arrivals sheet?"}</label>
            <select value={linkId} onChange={(e) => setLinkId(e.target.value)} className={field}>
              <option value="">Not on a sheet</option>
              {(origin === "local" ? localLinks : mxLinkOptions).map((l) => (
                <option key={l.id} value={l.id}>
                  {l.label}
                </option>
              ))}
            </select>
          </div>
          <div className="col-span-2">
            <label className={label}>Notes</label>
            <input value={notes} onChange={(e) => setNotes(e.target.value)} className={field} />
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-black/60 dark:text-white/60">
              <tr>
                <th className="px-1 py-1">Item</th>
                <th className="w-28 px-1 py-1">Qty</th>
                <th className="w-32 px-1 py-1">{priced ? "Cost / unit" : "Cost"}</th>
                <th className="w-8" />
              </tr>
            </thead>
            <tbody>
              {draftLines.map((l) => (
                <tr key={l.key}>
                  <td className="px-1 py-1">
                    <select value={l.itemId} onChange={(e) => patchLine(l.key, { itemId: e.target.value })} className={field}>
                      <option value="">Select item...</option>
                      {items.map((i) => (
                        <option key={i.id} value={i.id}>
                          {itemLabel(i)}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td className="px-1 py-1">
                    <input type="number" step="any" value={l.qty} onChange={(e) => patchLine(l.key, { qty: e.target.value })} className={field} />
                  </td>
                  <td className="px-1 py-1">
                    {priced ? (
                      <input type="number" step="any" value={l.cost} onChange={(e) => patchLine(l.key, { cost: e.target.value })} className={field} />
                    ) : (
                      <span className="text-xs text-black/40 dark:text-white/40">Priced when sold</span>
                    )}
                  </td>
                  <td className="px-1 py-1 text-center">
                    {draftLines.length > 1 && (
                      <button type="button" onClick={() => setDraftLines((prev) => prev.filter((x) => x.key !== l.key))} className="text-red-600 hover:underline" aria-label="Remove line">
                        ×
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <button type="button" onClick={() => setDraftLines((prev) => [...prev, blankLine()])} className="mt-1 text-xs font-medium text-green-700 hover:underline dark:text-green-400">
            + Add item
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <button onClick={() => save(false)} disabled={busy || setupMissing} className="rounded-md border border-black/20 px-3 py-1.5 text-sm font-medium hover:bg-black/5 disabled:opacity-60 dark:border-white/20 dark:hover:bg-white/10">
            {busy ? "Saving..." : "Save as expected"}
          </button>
          <button onClick={() => save(true)} disabled={busy || setupMissing} className="rounded-md bg-green-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-green-700 disabled:opacity-60">
            Save &amp; receive now
          </button>
          {error && <span className="text-sm text-red-600">{error}</span>}
        </div>
      </section>

      {/* List */}
      <section className="space-y-3">
        <div className="flex flex-wrap items-center gap-3 text-sm">
          <div className="inline-flex overflow-hidden rounded-md border border-black/20 dark:border-white/20">
            {([
              ["open", "Open"],
              ["received", "Received"],
              ["all", "All"],
            ] as const).map(([v, l]) => (
              <button key={v} onClick={() => setFilter(v)} className={`px-3 py-1 ${filter === v ? "bg-black/10 font-medium dark:bg-white/15" : "hover:bg-black/5 dark:hover:bg-white/10"}`}>
                {l}
              </button>
            ))}
          </div>
          <select value={originFilter} onChange={(e) => setOriginFilter(e.target.value as "all" | SrInboundOrigin)} className="rounded border border-gray-300 bg-white px-2 py-1 text-sm text-black">
            <option value="all">Local + Mexican</option>
            <option value="local">Local</option>
            <option value="mexican">Mexican</option>
          </select>
          <span className="text-black/50 dark:text-white/50">{shown.length} inbound{shown.length === 1 ? "" : "s"}</span>
        </div>
        {rowError && <p className="text-sm text-red-600">{rowError}</p>}

        {shown.length === 0 && <p className="text-sm text-black/50 dark:text-white/50">Nothing here.</p>}
        <div className="space-y-2">
          {shown.map((inb) => {
            const ls = linesByInbound.get(inb.id) ?? [];
            const open = expanded === inb.id;
            const source = inb.origin === "local" ? vendorName.get(inb.vendor_id ?? "") : growerName.get(inb.grower_id ?? "");
            const totalExpected = ls.reduce((s, l) => s + Number(l.qty_expected ?? 0), 0);
            const totalReceived = ls.reduce((s, l) => s + Number(l.qty_received ?? 0), 0);
            const unpriced = (inb.terms === "consignment" || inb.terms === "pas") && ls.some((l) => l.unit_cost === null && Number(l.qty_received) > 0);
            return (
              <div key={inb.id} className="rounded-lg border border-black/10 dark:border-white/10">
                <button onClick={() => setExpanded(open ? null : inb.id)} className="flex w-full flex-wrap items-center gap-2 px-3 py-2 text-left text-sm">
                  <span className={`rounded px-1.5 py-0.5 text-[11px] font-semibold ${TERMS_BADGE[inb.terms]}`}>{termsLabel(inb.terms)}</span>
                  <span className="rounded bg-black/5 px-1.5 py-0.5 text-[11px] font-medium dark:bg-white/10">{inb.origin === "local" ? "Local" : "Mexican"}</span>
                  <span className="font-medium">{source ?? "—"}</span>
                  {inb.reference && <span className="text-black/60 dark:text-white/60">{inb.origin === "local" ? "PO" : "Manifesto"} {inb.reference}</span>}
                  <span className="text-black/50 dark:text-white/50">{inb.expected_date ? `expected ${formatDate(inb.expected_date)}` : ""}</span>
                  <span className="ml-auto flex items-center gap-2">
                    {unpriced && <span className="text-xs font-medium text-amber-700 dark:text-amber-400">Needs pricing</span>}
                    <span className="text-xs text-black/60 dark:text-white/60">
                      {totalReceived}/{totalExpected}
                    </span>
                    <span className={`rounded px-1.5 py-0.5 text-[11px] font-semibold capitalize ${STATUS_BADGE[inb.status]}`}>{inb.status}</span>
                  </span>
                </button>
                {open && (
                  <div className="space-y-3 border-t border-black/10 px-3 py-3 text-sm dark:border-white/10">
                    {inb.notes && <p className="text-xs text-black/60 dark:text-white/60">{inb.notes}</p>}
                    <table className="w-full text-sm">
                      <thead className="text-left text-xs text-black/60 dark:text-white/60">
                        <tr>
                          <th className="px-1 py-1">Item</th>
                          <th className="px-1 py-1">Expected</th>
                          <th className="px-1 py-1">Received</th>
                          <th className="px-1 py-1">Receive now</th>
                          <th className="px-1 py-1">Cost / unit</th>
                        </tr>
                      </thead>
                      <tbody>
                        {ls.map((l) => {
                          const item = l.item_id ? itemById.get(l.item_id) : undefined;
                          const canReceive = inb.status !== "received" && inb.status !== "cancelled";
                          return (
                            <tr key={l.id}>
                              <td className="px-1 py-1">{item ? itemLabel(item) : "—"}</td>
                              <td className="px-1 py-1">{l.qty_expected ?? ""}</td>
                              <td className="px-1 py-1">{l.qty_received}</td>
                              <td className="px-1 py-1">
                                {canReceive && (
                                  <input type="number" step="any" value={recvQty[l.id] ?? ""} onChange={(e) => setRecvQty((p) => ({ ...p, [l.id]: e.target.value }))} className={`${field} w-24`} />
                                )}
                              </td>
                              <td className="px-1 py-1">
                                {inb.terms === "consignment" || inb.terms === "pas" ? (
                                  <input
                                    type="number"
                                    step="any"
                                    placeholder="set when sold"
                                    value={costs[l.id] ?? (l.unit_cost ?? "")}
                                    onChange={(e) => setCosts((p) => ({ ...p, [l.id]: e.target.value }))}
                                    className={`${field} w-28`}
                                  />
                                ) : (
                                  <span>{l.unit_cost !== null ? `$${Number(l.unit_cost).toFixed(2)}` : "—"}</span>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                    <div className="flex flex-wrap items-center gap-2">
                      {inb.status !== "received" && inb.status !== "cancelled" && (
                        <>
                          <input
                            value={recvLot[inb.id] ?? ""}
                            onChange={(e) => setRecvLot((p) => ({ ...p, [inb.id]: e.target.value }))}
                            placeholder="Lot # (optional)"
                            className={`${field} w-36`}
                          />
                          <button onClick={() => receive(inb, false)} className="rounded-md bg-green-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-green-700">
                            Receive entered quantities
                          </button>
                          <button onClick={() => receive(inb, true)} className="rounded-md border border-black/20 px-3 py-1.5 text-xs font-medium hover:bg-black/5 dark:border-white/20 dark:hover:bg-white/10">
                            Receive everything outstanding
                          </button>
                        </>
                      )}
                      {(inb.terms === "consignment" || inb.terms === "pas") && inb.status !== "cancelled" && (
                        <button onClick={() => savePrices(inb)} className="rounded-md border border-amber-500 px-3 py-1.5 text-xs font-medium text-amber-700 hover:bg-amber-50 dark:text-amber-400 dark:hover:bg-amber-500/10">
                          Save prices
                        </button>
                      )}
                      {inb.status === "expected" && (
                        <button onClick={() => cancel(inb)} className="ml-auto text-xs font-medium text-red-600 hover:underline">
                          Cancel inbound
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}
