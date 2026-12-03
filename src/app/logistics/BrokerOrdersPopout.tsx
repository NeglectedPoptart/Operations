"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { formatDate } from "@/lib/dates";

// The side tab on the Logistics List and Freight Rates (like Today's Goals on the CRM, but on the left, just right of the
// dark menu): click the tab and the panel slides out beside it. It shows which brokers have orders right now (Pending to Load and On the
// Road together), how many loads and how much freight each has, and - behind the little triangle - the orders themselves.

export interface BrokerOrderLoad {
  id: string;
  status: string;
  loading_date: string | null;
  rate: number | null;
  broker_id: string | null;
  brokers: { name: string } | null;
  load_stops: { order_number: string | null; client_name: string | null; position: number }[];
}

const money = (n: number) => `$${n.toLocaleString("en-US", { maximumFractionDigits: 0 })}`;

export default function BrokerOrdersPopout({ loads }: { loads: BrokerOrderLoad[] }) {
  const [open, setOpen] = useState(false);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const boxRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onClick = (e: MouseEvent) => {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", onClick);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onClick);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const groups = useMemo(() => {
    const byBroker = new Map<string, { name: string; loads: BrokerOrderLoad[]; total: number }>();
    for (const l of loads) {
      if ((l.status !== "pending_to_load" && l.status !== "on_the_road") || !l.broker_id) continue;
      const g = byBroker.get(l.broker_id) ?? { name: l.brokers?.name ?? "Unknown broker", loads: [], total: 0 };
      g.loads.push(l);
      g.total += Number(l.rate ?? 0);
      byBroker.set(l.broker_id, g);
    }
    const out = [...byBroker.entries()].map(([id, g]) => ({
      id,
      ...g,
      loads: [...g.loads].sort((a, b) => (a.loading_date ?? "9999").localeCompare(b.loading_date ?? "9999")),
    }));
    return out.sort((a, b) => a.name.localeCompare(b.name));
  }, [loads]);

  const totalLoads = groups.reduce((s, g) => s + g.loads.length, 0);
  const totalAmount = groups.reduce((s, g) => s + g.total, 0);

  function toggle(id: string) {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  return (
    <div ref={boxRef} className="fixed left-0 top-28 z-40 flex items-start print:hidden lg:left-60">
      {open && (
        <div className="max-h-[calc(100vh-9rem)] w-[22rem] max-w-[calc(100vw-3rem)] overflow-y-auto rounded-br-lg border border-l-0 border-black/15 bg-white p-3 text-sm text-black shadow-xl">
          <div className="mb-2 flex items-baseline justify-between gap-2 border-b border-black/10 pb-2">
            <p className="font-bold">
              {groups.length} broker{groups.length === 1 ? "" : "s"} · {totalLoads} load{totalLoads === 1 ? "" : "s"}
            </p>
            <p className="font-bold text-emerald-700">{money(totalAmount)}</p>
          </div>
          <p className="mb-2 text-[11px] text-black/50">Pending to Load and On the Road together.</p>

          {groups.length === 0 ? (
            <p className="py-3 text-center text-black/50">No broker has orders right now.</p>
          ) : (
            <div className="max-h-[60vh] space-y-1 overflow-y-auto">
              {groups.map((g) => {
                const isOpen = expanded.has(g.id);
                return (
                  <div key={g.id} className="rounded border border-black/10">
                    <button
                      type="button"
                      onClick={() => toggle(g.id)}
                      aria-expanded={isOpen}
                      className="flex w-full items-center gap-2 px-2 py-1.5 text-left hover:bg-black/5"
                    >
                      <span className="w-3 text-xs text-black/60">{isOpen ? "▾" : "▸"}</span>
                      <span className="min-w-0 flex-1 truncate font-semibold">{g.name}</span>
                      <span className="text-xs text-black/60">
                        {g.loads.length} load{g.loads.length === 1 ? "" : "s"}
                      </span>
                      <span className="w-20 text-right font-semibold text-emerald-700">{money(g.total)}</span>
                    </button>
                    {isOpen && (
                      <div className="space-y-1.5 border-t border-black/10 bg-black/[0.03] px-2 py-1.5">
                        {g.loads.map((l) => {
                          const stops = [...l.load_stops].sort((a, b) => a.position - b.position);
                          return (
                            <div key={l.id} className="text-xs">
                              <p className="flex flex-wrap items-center gap-x-2 font-semibold">
                                <span>{l.loading_date ? `Goes out ${formatDate(l.loading_date)}` : "No date set"}</span>
                                <span
                                  className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${l.status === "on_the_road" ? "bg-blue-100 text-blue-800" : "bg-amber-100 text-amber-800"}`}
                                >
                                  {l.status === "on_the_road" ? "On the Road" : "Pending to Load"}
                                </span>
                                {l.rate !== null && <span className="ml-auto text-emerald-700">{money(Number(l.rate))}</span>}
                              </p>
                              {stops.length === 0 ? (
                                <p className="pl-2 text-black/50">No orders on this load</p>
                              ) : (
                                stops.map((s, i) => (
                                  <p key={i} className="pl-2 text-black/80">
                                    {s.order_number ? `#${s.order_number}` : "—"} · {s.client_name || "(no customer)"}
                                  </p>
                                ))
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        title="Brokers with orders right now"
        className="flex flex-col items-center gap-1 rounded-r-lg border border-l-0 border-green-700 bg-green-600 px-1.5 py-3 text-xs font-bold text-white shadow-md hover:bg-green-700"
      >
        <span>{open ? "◂" : "▸"}</span>
        <span style={{ writingMode: "vertical-rl" }} className="whitespace-nowrap">
          🚛 Brokers with orders
        </span>
        <span className="rounded-full bg-white px-1.5 text-green-800">{groups.length}</span>
      </button>
    </div>
  );
}
