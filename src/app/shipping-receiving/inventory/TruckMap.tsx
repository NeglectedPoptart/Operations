"use client";

import { useState } from "react";
import { SPOT_CHOICES, autoLoad, itemKey, validLoad, type LoadItem, type LoadPlan } from "@/lib/loadPlan";

// One colour per order on the truck, by drop.
const COLORS = ["#f87171", "#fbbf24", "#60a5fa", "#4ade80", "#c084fc", "#f472b6", "#22d3ee", "#a3e635"];
const letter = (i: number) => String.fromCharCode(65 + (i % 26));

export interface MapItem extends LoadItem {
  order: string; // order number
  customer: string;
}

// The pallet map of a shared truck. Pick a product below, then click the spots it goes in; click it again to empty it.
// Without onChange it is only a picture.
export default function TruckMap({ plan, items, onChange }: { plan: LoadPlan; items: MapItem[]; onChange?: (next: LoadPlan) => void }) {
  const [picked, setPicked] = useState<string | null>(null);
  const load = validLoad(plan, items);
  const at = new Map(load.map((s) => [s.spot, s]));
  const placed = (key: string) => load.filter((s) => itemKey(s) === key).length;
  const waiting = items.find((i) => placed(itemKey(i)) < i.pallets);
  // The picked product stays picked until all its pallets are down, then the next one with any left.
  const current = items.find((i) => itemKey(i) === picked && placed(itemKey(i)) < i.pallets) ?? waiting;
  const total = items.reduce((s, i) => s + i.pallets, 0);

  function click(spot: number) {
    if (!onChange) return;
    const there = at.get(spot);
    const rest = load.filter((s) => s.spot !== spot);
    if (there) {
      // A filled spot empties, and its product is picked so the next click moves it.
      setPicked(itemKey(there));
      onChange({ ...plan, load: rest });
    } else if (current) onChange({ ...plan, load: [...rest, { spot, orderId: current.orderId, product: current.product }] });
  }

  return (
    <div className="space-y-2">
      <div className="flex items-stretch gap-1">
        <div className="flex w-8 shrink-0 items-center justify-center rounded-l-2xl border border-black/20 text-[10px] font-semibold text-black/50 [writing-mode:vertical-rl]">NOSE</div>
        <div className="grid flex-1 gap-1 rounded-md border-2 border-black/30 p-1" style={{ gridTemplateColumns: `repeat(${Math.ceil(plan.spots / 2)}, minmax(0, 1fr))` }}>
          {Array.from({ length: plan.spots }, (_, spot) => {
            const s = at.get(spot);
            const i = s ? items.findIndex((x) => itemKey(x) === itemKey(s)) : -1;
            const item = items[i];
            return (
              <button
                key={spot}
                type="button"
                onClick={() => click(spot)}
                disabled={!onChange}
                title={item ? `${item.order} ${item.product}` : "Empty"}
                aria-label={item ? `Spot ${spot + 1}: ${item.order} ${item.product}` : `Spot ${spot + 1}: empty`}
                className={`flex flex-col items-center justify-center rounded ${onChange ? "h-12" : "h-8"} ${item ? "" : "border border-dashed border-black/30"}`}
                style={{ gridColumn: Math.floor(spot / 2) + 1, gridRow: (spot % 2) + 1, ...(item ? { background: COLORS[(item.drop - 1) % COLORS.length], color: "#111" } : {}) }}
              >
                {item && <span className="text-sm font-bold leading-none">{letter(i)}</span>}
                {item && onChange && <span className="text-[9px] leading-tight">{item.order}</span>}
              </button>
            );
          })}
        </div>
        <div className="flex w-6 shrink-0 items-center justify-center text-[10px] font-semibold text-black/50 [writing-mode:vertical-rl]">DOORS</div>
      </div>

      <div className="flex flex-wrap items-center gap-2 text-xs">
        <span className={load.length < total ? "font-semibold" : "text-black/60"}>
          {load.length} of {total} pallets placed
          {total > plan.spots ? ` - ${total - plan.spots} more than the trailer holds` : ""}
        </span>
        {onChange && (
          <>
            <button type="button" onClick={() => onChange({ ...plan, load: autoLoad(plan.spots, items) })} className="rounded border border-black/20 px-2 py-0.5 font-medium">
              Fill by drop order
            </button>
            <button type="button" onClick={() => onChange({ ...plan, load: [] })} className="rounded border border-black/20 px-2 py-0.5 font-medium">
              Clear
            </button>
            <label className="ml-auto">
              Spots{" "}
              <select value={plan.spots} onChange={(e) => onChange({ spots: Number(e.target.value), load })} className="rounded border border-gray-300 bg-white px-1 py-0.5 text-black">
                {SPOT_CHOICES.map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </select>
            </label>
          </>
        )}
      </div>

      <div className="space-y-1">
        {items.map((i, n) => {
          const on = onChange && current && itemKey(current) === itemKey(i);
          return (
            <button
              key={itemKey(i)}
              type="button"
              disabled={!onChange}
              onClick={() => setPicked(itemKey(i))}
              className={`flex w-full items-center gap-2 rounded px-2 py-1 text-left text-xs ${on ? "border-2 border-green-600" : "border border-black/10"}`}
            >
              <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded font-bold" style={{ background: COLORS[(i.drop - 1) % COLORS.length], color: "#111" }}>
                {letter(n)}
              </span>
              <b>{i.order}</b>
              <span className="min-w-0 flex-1 truncate">{i.product}</span>
              <span className="shrink-0 tabular-nums">
                {placed(itemKey(i))} / {i.pallets} plt
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
