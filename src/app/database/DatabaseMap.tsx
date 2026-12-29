"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";

export interface MapStats {
  carriers: number | null;
  lanes: number | null;
  commodities: number | null;
  cartons: number | null;
  labels: number | null;
  employees: number | null;
  customers: number | null; vendors: number | null;
  emailGroups: number | null;
}

type NodeKey = "carriers" | "lanes" | "produce" | "growers" | "customers" | "vendors" | "warehouses" | "employees" | "emailGroups" | "charges";

interface NodeDef {
  key: NodeKey;
  label: string;
  x: number;
  y: number;
  feeds: string;
  href?: string;
}

// The tables spaced evenly around the center. The ones with a page are live; the rest are what comes next.
const TABLES: Omit<NodeDef, "x" | "y">[] = [
  { key: "carriers", label: "Carriers", feeds: "Load board · Logistics invoicing · Statement requests · POD requests", href: "/database/carriers" },
  { key: "lanes", label: "Lanes", feeds: "Freight Rates · Rate requests to carriers · Carrier rate portal", href: "/database/lanes" },
  { key: "produce", label: "Produce", feeds: "Orders · Inventory · Mexico arrivals · QC · Sales sheets", href: "/database/produce" },
  { key: "growers", label: "Growers", feeds: "Mexico arrivals · QC · Accounting" },
  { key: "warehouses", label: "Warehouses", feeds: "Inventory · Logistics · Shipping", href: "/database/warehouses" },
  { key: "charges", label: "Charges", feeds: "Sales orders · Confirmations · Invoicing", href: "/database/charges" },
  { key: "vendors", label: "Vendors", feeds: "Buyers · Accounting · Inbounds", href: "/database/vendors" },
  { key: "customers", label: "Customers", feeds: "Customer ETA emails · Logistics list · Orders · Accounting", href: "/database/customers" },
  { key: "emailGroups", label: "Email Groups", feeds: "Old Age emails", href: "/database/email-groups" },
  { key: "employees", label: "Employees", feeds: "Org chart · Performance reviews · Schedules · Email signatures", href: "/database/employee-files" },
];
const NODES: NodeDef[] = TABLES.map((t, i) => {
  const angle = -Math.PI / 2 + (i * 2 * Math.PI) / TABLES.length;
  return { ...t, x: Math.round(250 + 182 * Math.cos(angle)), y: Math.round(160 + 122 * Math.sin(angle)) };
});

const n = (v: number | null) => (v === null ? "-" : v.toLocaleString("en-US"));

// `open` says which tables this person may open (the rest show as restricted).
export default function DatabaseMap({ stats, open }: { stats: MapStats; open: Record<string, boolean> }) {
  const router = useRouter();
  const [active, setActive] = useState<NodeKey>("carriers");
  const nodes = NODES.map((d) => {
    const live = Boolean(d.href) && Boolean(open[d.key]);
    const count: Record<string, string> = { carriers: `${n(stats.carriers)} live`, lanes: `${n(stats.lanes)} live`, produce: `${n(stats.commodities)} items live`, employees: `${n(stats.employees)} people`, customers: `${n(stats.customers)} live`, vendors: `${n(stats.vendors)} live`, charges: "live", warehouses: "live", emailGroups: `${n(stats.emailGroups)} groups` };
    const sub = d.href ? (live ? (count[d.key] ?? "live") : "restricted") : "planned";
    return { ...d, live, sub };
  });
  const current = nodes.find((d) => d.key === active) ?? nodes[0];
  const detail =
    current.key === "carriers"
      ? `${n(stats.carriers)} active carriers - contacts, locations, billing address, statements`
      : current.key === "lanes"
        ? `${n(stats.lanes)} lanes - from hub to destination, the rows of the Freight Rates grid`
        : current.key === "produce"
          ? `${n(stats.commodities)} commodities, varieties and sizes - ${n(stats.cartons)} carton types - ${n(stats.labels)} product labels`
          : current.key === "customers"
            ? `${n(stats.customers)} customers - ETA email addresses, contacts, and which are HBW (sister company)`
          : current.key === "vendors"
            ? `${n(stats.vendors)} vendors - who Purchase Orders and Inbounds pick from`
          : current.key === "charges"
            ? "Flat rate and net to price charges, and what they have added up to"
          : current.key === "warehouses"
            ? "Addresses and hours that print on documents, and what each warehouse charges us"
          : current.key === "emailGroups"
            ? `${n(stats.emailGroups)} groups - who HOPS emails, by name`
          : current.key === "employees"
            ? `${n(stats.employees)} people - employee files, documents, equipment, pay history and photos (the photos go on email signatures)`
            : "Not built yet. It will move here from wherever it lives today.";

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div>
          <h1 className="text-xl font-semibold">Database</h1>
          <p className="text-sm text-black/60 dark:text-white/60">One source of truth every part of HOPS reads from. Click a table to open it, or point at one to see what uses it.</p>
        </div>
        <span className="font-mono text-xs text-black/50 dark:text-white/50">
          {nodes.length} tables · {nodes.filter((d) => d.live).length} live
        </span>
      </div>

      <div className="rounded-xl border border-black/10 p-3 dark:border-white/10">
        <svg viewBox="0 0 500 320" className="mx-auto block w-full max-w-3xl" role="img" aria-label="Database tables connected to the center">
          <title>Database tables connected to the center</title>
          {nodes.map((d) => (
            <line
              key={d.key}
              x1={250}
              y1={160}
              x2={d.x}
              y2={d.y}
              stroke={d.live ? "#22c55e" : "currentColor"}
              strokeOpacity={d.live ? 0.9 : 0.25}
              strokeWidth={d.live ? 1.5 : 1}
              strokeDasharray={d.live ? undefined : "3 4"}
            />
          ))}
          <circle cx={250} cy={160} r={58} fill="none" stroke="currentColor" strokeOpacity={0.12} strokeDasharray="2 5" />
          <circle cx={250} cy={160} r={46} fill="var(--d-surface)" stroke="currentColor" strokeOpacity={0.3} />
          <text x={250} y={156} textAnchor="middle" fontSize={13} fontWeight={600} fill="currentColor">
            HOPS
          </text>
          <text x={250} y={173} textAnchor="middle" fontSize={11} fill="currentColor" fillOpacity={0.55} fontFamily="ui-monospace, monospace">
            database
          </text>
          {nodes.map((d) => {
            const selected = d.key === active;
            return (
              <g key={d.key} onClick={() => (d.live && d.href ? router.push(d.href) : setActive(d.key))} onMouseEnter={() => setActive(d.key)} style={{ cursor: "pointer" }} role="button" aria-label={d.label}>
                <rect
                  x={d.x - 60}
                  y={d.y - 20}
                  width={120}
                  height={40}
                  rx={6}
                  fill={d.live ? "#16281d" : "var(--d-page)"}
                  stroke={d.live ? "#22c55e" : "currentColor"}
                  strokeOpacity={d.live ? (selected ? 1 : 0.7) : selected ? 0.7 : 0.3}
                  strokeWidth={selected ? 2 : 1}
                  strokeDasharray={d.live ? undefined : "4 3"}
                />
                <text x={d.x} y={d.y - 3} textAnchor="middle" fontSize={13} fontWeight={d.live ? 600 : 400} fill="currentColor">
                  {d.label}
                </text>
                <text x={d.x} y={d.y + 12} textAnchor="middle" fontSize={11} fill={d.live ? "#4ade80" : "currentColor"} fillOpacity={d.live ? 1 : 0.5} fontFamily="ui-monospace, monospace">
                  {d.sub}
                </text>
              </g>
            );
          })}
        </svg>

        <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-black/10 pt-3 dark:border-white/10">
          <span className="min-w-[6rem] font-semibold">{current.label}</span>
          <div className="min-w-0 flex-1 space-y-0.5 text-sm">
            <p className="font-mono text-xs text-black/70 dark:text-white/70">
              {current.live ? "feeds" : "would feed"}: {current.feeds}
            </p>
            <p className="text-black/50 dark:text-white/50">{detail}</p>
          </div>
          {current.live && current.href && (
            <Link href={current.href} className="rounded bg-green-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-green-700">
              Open {current.label}
            </Link>
          )}
        </div>
      </div>
    </div>
  );
}
