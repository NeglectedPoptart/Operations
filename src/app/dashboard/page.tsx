import { createClient } from "@/lib/supabase/server";
import { NAV } from "@/lib/navConfig";
import { FULL_ACCESS, canAccessTab, canPlayGames, hasLogisticsOversight, isSupremeUser, type Role } from "@/lib/roles";
import { loadRoleAccess } from "@/lib/roleAccess";
import { listLayouts } from "./actions";
import { type ModuleOption } from "./DashboardClient";
import DashboardTabs from "./DashboardTabs";
import type { WebSection } from "./webLayout";

export const dynamic = "force-dynamic";

export default async function DashboardPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  // Every staff login can open the Dashboard; it only ever offers the pages their role can open.
  if (!user) {
    return <p className="text-sm text-black/60 dark:text-white/60">You do not have access to the Dashboard.</p>;
  }

  // Every page this person can open - what the + Open picker offers.
  const supreme = isSupremeUser(user?.email ?? null);
  const { data: profile } = await supabase.from("profiles").select("role").eq("id", user!.id).maybeSingle();
  const role = (profile?.role ?? null) as Role | null;
  const access = supreme ? FULL_ACCESS : await loadRoleAccess(supabase, role);

  const modules: ModuleOption[] = [];
  for (const category of NAV) {
    if (!category.items || category.label === "Dashboard") continue;
    if (category.supremeOnly && !supreme) continue;
    if (category.gamesOnly && !canPlayGames(user?.email ?? null)) continue;
    for (const item of category.items) {
      if (modules.some((m) => m.href === item.href)) continue; // listed in two sections
      const granted = access.allowedPages.includes(item.href);
      if (!granted) {
        if (category.tab && !canAccessTab(access, category.tab) && !(category.tab === "logistics" && hasLogisticsOversight(role))) continue;
        if (access.hiddenPages.includes(item.href)) continue;
        if (role && item.excludeRoles?.includes(role)) continue;
        if (item.supremeOnly && !supreme) continue;
        if (item.onlyRoles && !supreme && !(role && item.onlyRoles.includes(role))) continue;
      }
      modules.push({ href: item.href, label: item.label, category: category.label });
    }
  }

  // The Web: one bubble per section, in menu order, holding the pages this person can open.
  const sections: WebSection[] = [];
  for (const category of NAV) {
    if (category.label === "Dashboard" || category.label === "Home") continue;
    if (category.items) {
      const items = modules.filter((m) => m.category === category.label).map((m) => ({ href: m.href, label: m.label }));
      if (items.length > 0) sections.push({ label: category.label, items });
    } else if (category.href) {
      const allowed = !category.tab || canAccessTab(access, category.tab) || access.allowedPages.includes(category.href);
      if (allowed) sections.push({ label: category.label, href: category.href, items: [{ href: category.href, label: category.label }] });
    }
  }

  const layouts = await listLayouts();
  return <DashboardTabs sections={sections} modules={modules} layouts={layouts} />;
}
