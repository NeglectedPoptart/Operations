"use client";

import { useState, type ReactNode } from "react";

export default function RatesTabs({
  routeAverages,
  brokerTracker,
  localFreight,
  summaryOnly,
  headerExtra,
}: {
  routeAverages: ReactNode;
  brokerTracker?: ReactNode;
  // What each local carrier charges per truck size (the buyer fills it in).
  localFreight?: ReactNode;
  // Logistics Oversight (Sales/Buyer-Sales/Executive) gets Rate Summary
  // only, not the editable Broker Tracker grid - see roles.ts. The tab bar
  // itself is skipped entirely rather than shown-but-blocked.
  summaryOnly?: boolean;
  // Sits beside the page title (the Brokers-with-orders pop-out).
  headerExtra?: ReactNode;
}) {
  const [tab, setTab] = useState<"routes" | "tracker" | "local">("routes");

  const tabClass = (active: boolean) =>
    `rounded-md px-3 py-2 text-sm font-medium ${
      active
        ? "bg-green-600 text-white"
        : "text-black/60 hover:bg-black/5 dark:text-white/60 dark:hover:bg-white/10"
    }`;

  if (summaryOnly) {
    return (
      <div className="space-y-4">
        <h1 className="text-2xl font-bold">Freight Rates</h1>
        {routeAverages}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="text-2xl font-bold">Freight Rates</h1>
        {headerExtra}
      </div>
      <div className="flex gap-2 border-b border-black/10 pb-3 dark:border-white/10">
        <button onClick={() => setTab("routes")} className={tabClass(tab === "routes")}>
          Rate Summary
        </button>
        <button onClick={() => setTab("tracker")} className={tabClass(tab === "tracker")}>
          Broker Tracker
        </button>
        <button onClick={() => setTab("local")} className={tabClass(tab === "local")}>
          Local Freight
        </button>
      </div>
      <div className={tab === "routes" ? "" : "hidden"}>{routeAverages}</div>
      <div className={tab === "tracker" ? "" : "hidden"}>{brokerTracker}</div>
      <div className={tab === "local" ? "" : "hidden"}>{localFreight}</div>
    </div>
  );
}
