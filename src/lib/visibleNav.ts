// Which menu pages this person sees - shared by the sidebar (NavBar) and the tab bar above combined pages (PageTabs).
import { NAV, type NavCategory, type NavItem } from "./navConfig";
import { canAccessTab, canPlayGames, hasLogisticsOversight, isSupremeUser, type Role, type RoleAccess } from "./roles";

export function visibleNav(role: Role | null, email: string | null, access: RoleAccess): NavCategory[] {
  // A broker/carrier login gets none of the normal categories - not even
  // Home, which every other role gets for free (it has no `.tab`, so the
  // filter below would otherwise always keep it).
  if (role === "broker_carrier") return [];
  return NAV.filter((category) => {
    if (category.supremeOnly) return isSupremeUser(email);
    if (category.gamesOnly) return canPlayGames(email);
    if (category.tab === "logistics") return canAccessTab(access, "logistics") || hasLogisticsOversight(role);
    if (!category.tab) return true;
    // A section shows when the role has it, or has been given one of its pages on its own.
    return canAccessTab(access, category.tab) || (category.orTabs ?? []).some((t) => canAccessTab(access, t)) || (category.href === "/database" && access.allowedPages.includes("/management/employee-files")) || (category.items ?? []).some((item) => access.allowedPages.includes(item.href));
  }).map((category) => ({
    ...category,
    items: category.items?.filter((item) => {
      if (item.navHidden) return false;
      // A page given to the role on its own always shows.
      if (access.allowedPages.includes(item.href)) return true;
      // Otherwise a section the role doesn't have shows none of its pages
      // (the section may only be listed because of a page given on its own).
      if (category.tab && category.tab !== "logistics" && !canAccessTab(access, category.tab)) return false;
      return (
        !(role && item.excludeRoles?.includes(role)) &&
        !(item.supremeOnly && !isSupremeUser(email)) &&
        !(item.onlyRoles && !isSupremeUser(email) && !(role && item.onlyRoles.includes(role))) &&
        !access.hiddenPages.includes(item.href)
      );
    }),
  }));
}

export const onPage = (pathname: string, href: string) => pathname === href || pathname.startsWith(`${href}/`);

export interface MenuEntry extends NavItem {
  // The other pages this one menu entry covers (they are tabs on the page).
  also: string[];
}

// Pages that share a `group` show as one menu entry, named after the group and opening the first of them.
export function menuEntries(items: NavItem[]): MenuEntry[] {
  const out: MenuEntry[] = [];
  for (const item of items) {
    const merged = item.group ? out.find((e) => e.group === item.group) : undefined;
    if (merged) merged.also.push(item.href);
    else out.push({ ...item, label: item.group ?? item.label, also: [] });
  }
  return out;
}

export const onEntry = (pathname: string, entry: MenuEntry) => [entry.href, ...entry.also].some((href) => onPage(pathname, href));
