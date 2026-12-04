import type { SupabaseClient } from "@supabase/supabase-js";
import { canAccessTab, canEditQcPlans, hasLogisticsOversight, isPageAllowed, isPageHidden, isSupremeUser, logisticsOversightPathAllowed, tabForPath, type Role } from "./roles";
import { loadRoleAccess } from "./roleAccess";

// Can this signed-in person open the page, going by their role's settings on
// User Roles (the whole section, minus hidden pages, or the page given on its
// own)? The Supreme account always can. For pages that do their own check as
// well as the menu / middleware one - e.g. server actions that act for the company.
export async function canOpenPage(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabase: SupabaseClient<any, any, any>,
  user: { id: string; email?: string | null } | null,
  pathname: string,
): Promise<boolean> {
  if (!user) return false;
  if (isSupremeUser(user.email ?? null)) return true;
  const { data: profile } = await supabase.from("profiles").select("role").eq("id", user.id).maybeSingle();
  const role = (profile?.role ?? null) as Role | null;
  if (!role || role === "broker_carrier") return false;
  const access = await loadRoleAccess(supabase, role);
  if (isPageAllowed(access, pathname)) return true;
  const tab = tabForPath(pathname);
  return !!tab && canAccessTab(access, tab) && !isPageHidden(access, pathname);
}

// The same question as canOpenPage, asked for many pages at once: loads the person's access once and returns a quick
// yes/no function (the Dashboard uses it to show only the numbers of pages the person can open).
export async function pageChecker(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabase: SupabaseClient<any, any, any>,
  user: { id: string; email?: string | null } | null,
): Promise<(pathname: string) => boolean> {
  if (!user) return () => false;
  if (isSupremeUser(user.email ?? null)) return () => true;
  const { data: profile } = await supabase.from("profiles").select("role").eq("id", user.id).maybeSingle();
  const role = (profile?.role ?? null) as Role | null;
  if (!role || role === "broker_carrier") return () => false;
  const access = await loadRoleAccess(supabase, role);
  return (pathname) => {
    if (isPageAllowed(access, pathname)) return true;
    const tab = tabForPath(pathname);
    if (!tab) return false;
    if (tab === "logistics" && hasLogisticsOversight(role) && logisticsOversightPathAllowed(pathname)) return true;
    return canAccessTab(access, tab) && !isPageHidden(access, pathname);
  };
}

// Who may change the inspection plans: the Quality Control Manager and the
// Supreme account, plus any role given the Inspection Plans page on User Roles.
export async function canEditPlansNow(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabase: SupabaseClient<any, any, any>,
  user: { id: string; email?: string | null } | null,
): Promise<boolean> {
  if (!user) return false;
  if (isSupremeUser(user.email ?? null)) return true;
  const { data: profile } = await supabase.from("profiles").select("role").eq("id", user.id).maybeSingle();
  const role = (profile?.role ?? null) as Role | null;
  if (canEditQcPlans(role, user.email ?? null)) return true;
  if (!role) return false;
  return isPageAllowed(await loadRoleAccess(supabase, role), "/qc/plans");
}
