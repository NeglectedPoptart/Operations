"use client";

import { useState } from "react";
import DashboardClient, { type ModuleOption } from "./DashboardClient";
import WebMap from "./WebMap";
import type { WebSection } from "./webLayout";
import type { SavedLayout } from "@/lib/dashboardTypes";

// The Dashboard has two views: the Web (every section as a bubble with its pages around it) and the original Workspace of windows.
export default function DashboardTabs({ sections, modules, layouts }: { sections: WebSection[]; modules: ModuleOption[]; layouts: SavedLayout[] }) {
  const [view, setView] = useState<"web" | "workspace">("web");
  const tab = (on: boolean) => `rounded-md px-3 py-1.5 text-sm font-semibold ${on ? "bg-black text-white dark:bg-white dark:text-black" : "border border-black/20 hover:bg-black/5 dark:border-white/20 dark:hover:bg-white/10"}`;
  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2">
        <button className={tab(view === "web")} onClick={() => setView("web")}>
          Web
        </button>
        <button className={tab(view === "workspace")} onClick={() => setView("workspace")}>
          Workspace
        </button>
        <span className="ml-2 text-xs text-black/50 dark:text-white/50">Only you can see this page while it&apos;s being built.</span>
      </div>
      {view === "web" ? <WebMap sections={sections} /> : <DashboardClient modules={modules} layouts={layouts} />}
    </div>
  );
}
