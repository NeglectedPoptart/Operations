import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import {
  BROKER_PENDING_PATH,
  brokerCarrierPathAllowed,
  CRM_ACTIVITY_PATH_PREFIX,
  FULL_ACCESS,
  SUPREME_PATH_PREFIXES,
  GAMES_PATH_PREFIX,
  canPlayGames,
  canAccessTab,
  isPageAllowed,
  isPageHidden,
  isWarehouseQcLike,
  crmActivityAllowed,
  hasLogisticsOversight,
  isSupremeUser,
  logisticsOversightPathAllowed,
  tabForPath,
  warehouseQcMexicoAllowed,
  type Role,
} from "@/lib/roles";
import { loadRoleAccess } from "@/lib/roleAccess";
import { getSecurityState, isBlockedNow } from "@/lib/security/lockdown";
import { logSecurityEvent, requestInfo } from "@/lib/security/events";

export async function updateSession(request: NextRequest, background: (work: Promise<unknown>) => void = () => {}) {
  let response = NextResponse.next({ request });

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) =>
            request.cookies.set(name, value),
          );
          response = NextResponse.next({ request });
          cookiesToSet.forEach(({ name, value, options }) =>
            response.cookies.set(name, value, options),
          );
        },
      },
    },
  );

  const {
    data: { user },
  } = await supabase.auth.getUser();
  const pathname = request.nextUrl.pathname;

  if (!user) {
    if (!pathname.startsWith("/login")) {
      const url = request.nextUrl.clone();
      // Remember where they were headed (a link in an email, say) so signing in lands them there.
      const wanted = pathname + request.nextUrl.search;
      url.pathname = "/login";
      url.search = "";
      if (pathname !== "/") url.searchParams.set("next", wanted);
      return NextResponse.redirect(url);
    }
    return response;
  }

  // Every redirect below needs to know the role anyway (even the plain
  // "signed in, hitting /login" case - a broker_carrier lands on their one
  // page, not Home), so it's fetched once up front rather than only when a
  // tab-gated path is hit.
  const { data: profile } = await supabase.from("profiles").select("role").eq("id", user.id).single();
  const role = (profile?.role ?? null) as Role | null;
  const homePath = role === "broker_carrier" ? BROKER_PENDING_PATH : "/";

  // Emergency switches (Supreme Tab > Security): a frozen outside login, a disabled login, or a full lockdown turns
  // the person away to a "temporarily offline" page. The owner account is never blocked.
  const security = await getSecurityState();
  const blocked = isBlockedNow(security, { id: user.id, isOwner: isSupremeUser(user.email ?? null), role });
  if (blocked && pathname !== "/locked") {
    const url = request.nextUrl.clone();
    url.pathname = "/locked";
    url.search = "";
    return NextResponse.redirect(url);
  }
  if (!blocked && pathname === "/locked") {
    const url = request.nextUrl.clone();
    url.pathname = homePath;
    url.search = "";
    return NextResponse.redirect(url);
  }
  // Every refusal below is written to the security log (a carrier digging around for pages is what it is for).
  const refuse = (kind: "blocked_path" | "denied_path") =>
    background(logSecurityEvent({ kind, severity: "warn", userId: user.id, email: user.email ?? null, role, path: pathname, ...requestInfo(request.headers) }));
  // What this role may open (editable on User Roles). The Supreme account is
  // never limited by it.
  const access = isSupremeUser(user.email ?? null) ? FULL_ACCESS : await loadRoleAccess(supabase, role);

  if (pathname.startsWith("/login")) {
    const url = request.nextUrl.clone();
    url.pathname = homePath;
    return NextResponse.redirect(url);
  }

  // A broker/carrier login is a hardcoded exception to the whole tab
  // system - exactly this one page, not even Home, regardless of what
  // ROLE_TABS says (it has none). Checked before the generic tab logic so
  // it can never fall through to it.
  if (role === "broker_carrier") {
    if (!brokerCarrierPathAllowed(pathname)) {
      refuse("blocked_path");
      const url = request.nextUrl.clone();
      url.pathname = BROKER_PENDING_PATH;
      return NextResponse.redirect(url);
    }
    return response;
  }

  // Locked to one specific account regardless of role - checked before the
  // generic tab logic since tabForPath deliberately doesn't map this prefix
  // to any Tab (there's nothing for canAccessTab to approve or deny here).
  if (SUPREME_PATH_PREFIXES.some((p) => pathname === p || pathname.startsWith(`${p}/`)) && !isSupremeUser(user.email ?? null)) {
    refuse("denied_path");
    const url = request.nextUrl.clone();
    url.pathname = "/";
    return NextResponse.redirect(url);
  }

  // The Games tab: only the two accounts on the games list.
  if ((pathname === GAMES_PATH_PREFIX || pathname.startsWith(`${GAMES_PATH_PREFIX}/`)) && !canPlayGames(user.email ?? null)) {
    refuse("denied_path");
    const url = request.nextUrl.clone();
    url.pathname = "/";
    return NextResponse.redirect(url);
  }

  const tab = tabForPath(pathname);
  // A page given to this role one at a time (User Roles) opens even without its whole section.
  // The Database home also opens for anyone with Management, since Employee Files (which they can open) lives in it.
  const pageGranted = isPageAllowed(access, pathname) || (pathname === "/database" && (canAccessTab(access, "management") || access.allowedPages.includes("/management/employee-files")));
  if (tab && !pageGranted && !canAccessTab(access, tab)) {
    // Logistics Oversight (Sales/Buyer-Sales/Executive): no "logistics" tab,
    // but still allowed onto a specific handful of Logistics pages - see
    // roles.ts.
    const oversightOk = tab === "logistics" && hasLogisticsOversight(role) && logisticsOversightPathAllowed(pathname);
    if (!oversightOk) {
      refuse("denied_path");
      const url = request.nextUrl.clone();
      url.pathname = "/";
      return NextResponse.redirect(url);
    }
  }

  // A single page the role's settings hide inside an otherwise-open section.
  if (!pageGranted && isPageHidden(access, pathname)) {
    refuse("denied_path");
    const url = request.nextUrl.clone();
    url.pathname = "/";
    return NextResponse.redirect(url);
  }

  // Warehouse/QC's "mexico" tab grant is deliberately partial - Arrivals
  // and Orders only, not Growers - so it needs this extra narrowing on top
  // of the generic tab check above, which only knows about whole tabs.
  if (tab === "mexico" && !pageGranted && isWarehouseQcLike(role) && !warehouseQcMexicoAllowed(pathname)) {
    const url = request.nextUrl.clone();
    url.pathname = "/";
    return NextResponse.redirect(url);
  }

  // Activity Tracking is Admin/Exec only, even though Sales, Buyer/Sales,
  // and Operations all otherwise have the "crm" tab.
  if (tab === "crm" && pathname.startsWith(CRM_ACTIVITY_PATH_PREFIX) && !crmActivityAllowed(role)) {
    const url = request.nextUrl.clone();
    url.pathname = "/";
    return NextResponse.redirect(url);
  }

  return response;
}
