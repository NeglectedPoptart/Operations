"use client";

import type { ReactNode } from "react";
import { stopClient } from "@/lib/stopClient";
import type { Load } from "@/lib/types";
import { APP_TIMEZONE } from "@/lib/dates";
import { OnSiteButton, RequestUpdateButton, SendCustomerUpdateButton } from "./LoadExtras";
import { loadDots, loadFlags, type DotState } from "./loadAttention";

// One load as a single line (the Board's list). Clicking it opens the full tile underneath, which holds every
// detail and button.

const DOT_CLASS: Record<DotState, string> = {
  ok: "bg-green-500",
  bad: "bg-red-500",
  warn: "bg-amber-400",
  off: "bg-black/15 dark:bg-white/20",
};

const PILL = {
  info: "bg-blue-100 text-blue-900 dark:bg-blue-900/40 dark:text-blue-100",
  ok: "bg-green-100 text-green-800 dark:bg-green-900/40 dark:text-green-200",
  bad: "bg-red-100 text-red-700 dark:bg-red-900/40 dark:text-red-300",
  warn: "bg-amber-100 text-amber-900 dark:bg-amber-900/40 dark:text-amber-200",
  quiet: "bg-black/5 text-black/60 dark:bg-white/10 dark:text-white/60",
};

function Pill({ tone, children, title }: { tone: keyof typeof PILL; children: ReactNode; title?: string }) {
  return (
    <span title={title} className={`inline-block max-w-full truncate rounded px-1.5 py-0.5 text-[11px] font-medium leading-tight ${PILL[tone]}`}>
      {children}
    </span>
  );
}

// "2026-12-08" -> "12/8"
function shortDate(iso: string | null | undefined): string {
  if (!iso) return "";
  const [, m, d] = iso.split("-");
  return m && d ? `${Number(m)}/${Number(d)}` : iso;
}

// "2026-12-10T15:14:00Z" -> "12/10 9:14am" (company time)
function whenLabel(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", { timeZone: APP_TIMEZONE, month: "numeric", day: "numeric", hour: "numeric", minute: "2-digit", hour12: true }).formatToParts(d).map((x) => [x.type, x.value]),
  );
  return `${p.month}/${p.day} ${p.hour}:${p.minute}${String(p.dayPeriod ?? "").toLowerCase()}`;
}

function cityLabel(city: string | null, state: string | null): string {
  return [city, state].filter(Boolean).join(", ");
}

export default function LoadRow({
  load,
  rejectionCount,
  chargeTotal,
  hasSelectedLot,
  customerUpdate,
  open,
  onToggle,
  children,
}: {
  load: Load;
  rejectionCount: number;
  chargeTotal: number;
  hasSelectedLot: boolean;
  customerUpdate?: { sentAt: string; body: string } | null;
  open: boolean;
  onToggle: () => void;
  children?: ReactNode;
}) {
  const stops = [...load.load_stops].sort((a, b) => a.position - b.position);
  const first = stops[0];
  const multi = stops.length > 1;
  const flags = loadFlags(load, rejectionCount);
  const bad = flags.some((f) => f.level === "bad");
  const warn = flags.some((f) => f.level === "warn");
  const canceled = load.status === "canceled";
  const bar = canceled ? "bg-black/15 dark:bg-white/20" : bad ? "bg-red-500" : warn ? "bg-amber-400" : load.status === "complete" ? "bg-black/15 dark:bg-white/20" : "bg-green-500";
  const dots = loadDots(load);

  const clients = Array.from(new Set(stops.map((s) => stopClient(s)).filter(Boolean) as string[]));
  const name = clients.length === 0 ? "(no client)" : clients.length <= 2 ? clients.join(", ") : `${clients[0]} +${clients.length - 1}`;
  const orders = stops.map((s) => (s.order_number ? `#${s.order_number}` : "")).filter(Boolean);
  const sub = multi ? `${orders.join(", ") || "no order #"} · ${stops.length} drops` : [orders[0], first?.po_number && `PO ${first.po_number}`].filter(Boolean).join(" · ");

  const dests = Array.from(new Set(stops.map((s) => cityLabel(s.destination_city, s.destination_state)).filter(Boolean)));
  const dest = dests.length === 0 ? "?" : dests.length === 1 ? dests[0] : `${dests[0]} +${dests.length - 1}`;
  const picks = load.load_pickups.length;
  const route = `${load.source || "?"} → ${dest}`;
  const routeSub = `${picks} ${picks === 1 ? "pick" : "picks"} · ${stops.length} ${stops.length === 1 ? "drop" : "drops"}`;

  const dates = stops.map((s) => s.delivery_date).filter(Boolean).sort() as string[];
  const delivery = dates.length === 0 ? "" : dates[0] === dates[dates.length - 1] ? `Del ${shortDate(dates[0])}` : `Del ${shortDate(dates[0])} - ${shortDate(dates[dates.length - 1])}`;
  const missingAppts = stops.filter((s) => !s.appointment?.trim()).length;
  const appt = missingAppts > 0 ? (
    <Pill tone="bad">{multi ? `${missingAppts} missing appt` : "Missing appt"}</Pill>
  ) : (
    <span className="text-[11px] text-black/60 dark:text-white/60">{multi ? "Appts set" : `Appt ${first?.appointment}`}</span>
  );

  const total = load.rate != null ? load.rate + chargeTotal : null;
  const rateEl =
    total !== null ? (
      <span
        className={`text-xs font-semibold ${chargeTotal !== 0 ? "text-red-600 dark:text-red-400" : "text-emerald-700 dark:text-emerald-400"}`}
        title={chargeTotal !== 0 ? `$${load.rate!.toLocaleString()} freight ${chargeTotal > 0 ? "+" : "-"} $${Math.abs(chargeTotal).toLocaleString()} extra charges` : undefined}
      >
        ${total.toLocaleString()}
      </span>
    ) : null;

  // The ETA tile for this stage.
  const etas: ReactNode[] = [];
  if (load.status === "pending_to_load") {
    if (!load.ready_to_load) {
      etas.push(load.ready_eta?.trim() ? <Pill key="r" tone="warn">Ready ETA {load.ready_eta}</Pill> : <Pill key="r" tone="bad">Not ready, no ETA</Pill>);
    } else {
      etas.push(<Pill key="r" tone="ok">Ready to load</Pill>);
    }
    if (load.broker_id) {
      etas.push(load.pickup_eta?.trim() ? <Pill key="p" tone="info">Carrier ETA {load.pickup_eta}</Pill> : <span key="p" className="text-[11px] text-black/45 dark:text-white/45">No carrier ETA yet</span>);
    }
  } else if (canceled) {
    etas.push(
      <Pill key="c" tone="bad">
        Canceled - {load.cancel_reason === "carrier" ? "carrier's end" : load.cancel_reason === "us" ? "our end" : "no reason given"}
      </Pill>,
    );
  } else if (load.status === "on_the_road") {
    const got = whenLabel(load.eta_note_at);
    // Truck at a drop: first thing in the row.
    for (const s of [...(load.load_stops ?? [])].sort((a, b) => a.position - b.position)) {
      if (s.on_site_at && !s.delivered_at) {
        etas.push(
          <Pill key={`site-${s.id}`} tone="ok" title={s.on_site_by ? `Marked by ${s.on_site_by}` : undefined}>
            📍 On site{(load.load_stops ?? []).length > 1 ? ` ${stopClient(s) || ""}` : ""} since {whenLabel(s.on_site_at)}
          </Pill>,
        );
      }
    }
    etas.push(
      load.eta_note?.trim() ? (
        <Pill key="d" tone="info" title={got ? `Update from the carrier, received ${got}` : undefined}>
          {got ? `Received ${got} - ` : "Delivery ETA "}
          {load.eta_note}
        </Pill>
      ) : (
        <Pill key="d" tone="bad">No delivery ETA</Pill>
      ),
    );
    // The last ETA email to the customer: green when it went out after the carrier's latest update, amber when the
    // carrier has updated since.
    if (customerUpdate) {
      const stale = load.eta_note_at ? new Date(load.eta_note_at).getTime() > new Date(customerUpdate.sentAt).getTime() + 60_000 : false;
      etas.push(
        <Pill key="cu" tone={stale ? "warn" : "ok"} title={customerUpdate.body}>
          {stale ? "Customer not updated since " : "Customer updated "}
          {stale ? whenLabel(load.eta_note_at) : whenLabel(customerUpdate.sentAt)}
          {stale ? ` (last sent ${whenLabel(customerUpdate.sentAt)})` : ""}
        </Pill>,
      );
    } else if (load.eta_note?.trim()) {
      etas.push(<Pill key="cu" tone="quiet">No customer update sent</Pill>);
    }
  }
  // Quick sends straight from the list (the click must not also open/close the row).
  const quickBtn = "rounded border border-black/20 px-1.5 py-0.5 text-[11px] font-medium hover:bg-black/5 disabled:opacity-50 dark:border-white/20 dark:hover:bg-white/10";
  const quickSends =
    load.status === "on_the_road" ? (
      <span key="quick" className="flex flex-wrap gap-1" onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
        <OnSiteButton load={load} className={quickBtn} />
        <RequestUpdateButton load={load} className={quickBtn} />
        <SendCustomerUpdateButton load={load} className={quickBtn} />
      </span>
    ) : null;
  const extras = flags.filter((f) => ["Rejection", "Claim", "POD to review", "Pending POD", "Rate con not signed"].includes(f.text));
  const extraPills = [
    ...extras.map((f) => (
      <Pill key={f.text} tone={f.level}>
        {f.text}
      </Pill>
    )),
    ...(hasSelectedLot ? [<Pill key="lot" tone="info">Selected lot</Pill>] : []),
    ...(load.contract_id ? [<Pill key="contract" tone="info">Contract</Pill>] : []),
  ];

  const dotEls = (
    <span className="flex items-center gap-1">
      {dots.map((d) => (
        <span key={d.label} title={`${d.label}: ${d.detail}`} className={`h-2.5 w-2.5 rounded-full ${DOT_CLASS[d.state]}`} />
      ))}
    </span>
  );
  const chevron = (
    <svg viewBox="0 0 24 24" className={`h-3.5 w-3.5 shrink-0 text-black/40 transition-transform dark:text-white/40 ${open ? "rotate-90" : ""}`} fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
      <path d="M9 6l6 6-6 6" />
    </svg>
  );

  return (
    <div className={`border-b border-black/10 dark:border-white/10 ${canceled && !open ? "opacity-70" : ""}`}>
      <div
        role="button"
        tabIndex={0}
        aria-expanded={open}
        onClick={onToggle}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            onToggle();
          }
        }}
        className={`cursor-pointer py-2 pr-2 hover:bg-black/[0.03] dark:hover:bg-white/5 ${open ? "bg-black/[0.03] dark:bg-white/5" : ""}`}
      >
        {/* Wide: every column on one line */}
        <div className="hidden items-center gap-x-3 @3xl:grid @3xl:grid-cols-[3px_1.3fr_1.1fr_.9fr_.95fr_auto_1.15fr_auto_14px]">
          <span className={`self-stretch rounded-sm ${bar}`} />
          <div className="min-w-0">
            <p className="truncate text-sm font-medium">{name}</p>
            <p className="truncate text-[11px] text-black/55 dark:text-white/55">{sub || "no order #"}</p>
          </div>
          <div className="min-w-0 text-xs">
            <p className="truncate">{route}</p>
            <p className="text-[11px] text-black/55 dark:text-white/55">{routeSub}</p>
          </div>
          <div className="min-w-0 text-xs">
            <p>{delivery || <span className="text-black/45 dark:text-white/45">No delivery date</span>}</p>
            <div>{appt}</div>
          </div>
          <div className="min-w-0 text-xs">
            <p className="truncate">{load.brokers?.name || <span className="text-black/45 dark:text-white/45">No carrier</span>}</p>
            <div>{rateEl}</div>
          </div>
          <div className="max-w-[14.5rem]">{quickSends}</div>
          <div className="flex min-w-0 flex-col items-start gap-0.5">
            {etas}
            {extraPills.length > 0 && <div className="flex flex-wrap gap-1">{extraPills}</div>}
          </div>
          {dotEls}
          {chevron}
        </div>

        {/* Narrow: the same facts over three short lines */}
        <div className="flex items-stretch gap-2 @3xl:hidden">
          <span className={`w-[3px] shrink-0 rounded-sm ${bar}`} />
          <div className="min-w-0 flex-1 space-y-0.5">
            <div className="flex items-baseline justify-between gap-2">
              <p className="truncate text-sm font-medium">
                {name} <span className="text-[11px] font-normal text-black/55 dark:text-white/55">{sub}</span>
              </p>
              {rateEl}
            </div>
            <p className="truncate text-xs text-black/70 dark:text-white/70">
              {route}
              {load.brokers?.name ? ` · ${load.brokers.name}` : ""}
            </p>
            <div className="flex flex-wrap items-center gap-1.5 text-xs">
              {delivery && <span>{delivery}</span>}
              {appt}
              {etas}
            {quickSends}
              {extraPills}
              <span className="ml-auto">{dotEls}</span>
            </div>
          </div>
          {chevron}
        </div>
      </div>
      {open && <div className="pb-3 pl-3 pt-1">{children}</div>}
    </div>
  );
}
