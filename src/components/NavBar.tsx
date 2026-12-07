"use client";

import ProfileMenu from "./ProfileMenu";
import SidebarClock from "./SidebarClock";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import {
  BROKER_CARRIER_PATH,
  BROKER_PENDING_PATH,
  canAccessTab,
  canPlayGames,
  hasLogisticsOversight,
  isSupremeUser,
  type Role,
  type RoleAccess,
} from "@/lib/roles";
import { NAV } from "@/lib/navConfig";
import ChatUnreadBadge from "@/components/ChatUnreadBadge";
import ChangePasswordModal from "@/components/ChangePasswordModal";

// One small stroke icon per category - hand-drawn rather than pulled from
// an icon library, since the app doesn't depend on one anywhere else.
function CategoryIcon({ label, className }: { label: string; className?: string }) {
  const common = {
    className,
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 1.6,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
  };
  switch (label) {
    case "Dashboard":
      return (
        <svg {...common}>
          <rect x="4" y="4" width="7" height="9" rx="1.2" />
          <rect x="13" y="4" width="7" height="5" rx="1.2" />
          <rect x="13" y="11" width="7" height="9" rx="1.2" />
          <rect x="4" y="15" width="7" height="5" rx="1.2" />
        </svg>
      );
    case "Messages":
      return (
        <svg {...common}>
          <path d="M5 5h14a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1h-8l-4 3.5V16H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z" />
          <path d="M8 9.5h8M8 12.5h5" />
        </svg>
      );
    case "Home":
      return (
        <svg {...common}>
          <path d="M4 11.5 12 4l8 7.5" />
          <path d="M6 10v9a1 1 0 0 0 1 1h3v-6h4v6h3a1 1 0 0 0 1-1v-9" />
        </svg>
      );
    case "Logistics":
      return (
        <svg {...common}>
          <path d="M3 7h10v9H3z" />
          <path d="M13 11h4l3 3v2h-7z" />
          <circle cx="7" cy="18" r="1.6" />
          <circle cx="17" cy="18" r="1.6" />
        </svg>
      );
    case "Warehouse":
      return (
        <svg {...common}>
          <path d="M3 10 12 4l9 6v9a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1z" />
          <path d="M9 20v-6h6v6" />
        </svg>
      );
    case "QC":
      return (
        <svg {...common}>
          <path d="M7 4h10v3a5 5 0 0 1-10 0z" />
          <path d="M7 20h10v-3a5 5 0 0 0-10 0z" />
          <path d="M9.5 11.5 11 13l3.5-3.5" />
        </svg>
      );
    case "Sales":
      return (
        <svg {...common}>
          <circle cx="12" cy="12" r="8.5" />
          <path d="M12 7.5v9M9.5 15c0 1.1 1.1 2 2.5 2s2.5-.9 2.5-2-1.1-1.5-2.5-1.8S9.5 12.6 9.5 11.5 10.6 9.5 12 9.5s2.5.6 2.5 1.5" />
        </svg>
      );
    case "CRM":
      return (
        <svg {...common}>
          <circle cx="9" cy="9" r="3" />
          <path d="M3.5 19c.6-3 2.7-4.7 5.5-4.7s4.9 1.7 5.5 4.7" />
          <path d="M15 8.5a2.6 2.6 0 1 1 2 4.3" />
          <path d="M15.5 14.3c2.2.3 3.7 1.8 4 4.2" />
        </svg>
      );
    case "Buyers":
      return (
        <svg {...common}>
          <path d="M6 8h12l-1 12H7z" />
          <path d="M9 8V6a3 3 0 0 1 6 0v2" />
        </svg>
      );
    case "Management":
      return (
        <svg {...common}>
          <circle cx="12" cy="12" r="2.75" />
          <path d="M12 4v2.2M12 17.8V20M4 12h2.2M17.8 12H20M6.3 6.3l1.6 1.6M16.1 16.1l1.6 1.6M6.3 17.7l1.6-1.6M16.1 7.9l1.6-1.6" />
        </svg>
      );
    case "SubManagement":
      return (
        <svg {...common}>
          <circle cx="12" cy="12" r="2.75" />
          <path d="M12 4v2.2M12 17.8V20M4 12h2.2M17.8 12H20" />
          <path d="M8 3.5h8M8 20.5h8" />
        </svg>
      );
    case "Documents":
      return (
        <svg {...common}>
          <path d="M7 3.5h7l3.5 3.5V20a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V4.5a1 1 0 0 1 1-1z" />
          <path d="M14 3.5V7h3.5" />
          <path d="M8.5 12h7M8.5 15h7M8.5 18h4" />
        </svg>
      );
    case "Compliance":
      return (
        <svg {...common}>
          <path d="M12 4l7 2.5v5.5c0 4.5-3 7.2-7 8-4-.8-7-3.5-7-8V6.5z" />
          <path d="M9.5 12l2 2 3.5-4" />
        </svg>
      );
    case "Accounting":
      return (
        <svg {...common}>
          <rect x="5" y="3.5" width="14" height="17" rx="1.5" />
          <path d="M8.5 7.5h7M8.5 11h2M13.5 11h2M8.5 14.5h2M13.5 14.5h2M8.5 18h2M13.5 18h2" />
        </svg>
      );
    case "Marketing":
      return (
        <svg {...common}>
          <path d="M4 10v4h3l6 4V6l-6 4z" />
          <path d="M13 9.5a3 3 0 0 1 0 5" />
        </svg>
      );
    case "Meetings":
      return (
        <svg {...common}>
          <rect x="4" y="5" width="16" height="15" rx="1.5" />
          <path d="M4 9.5h16M8 3.5v3M16 3.5v3" />
          <circle cx="9" cy="14" r="1" fill="currentColor" stroke="none" />
          <circle cx="15" cy="14" r="1" fill="currentColor" stroke="none" />
        </svg>
      );
    case "Mexico":
      return (
        <svg {...common}>
          <path d="M12 3.5c-3.6 0-6.5 2.8-6.5 6.5 0 4.9 6.5 10.5 6.5 10.5s6.5-5.6 6.5-10.5c0-3.7-2.9-6.5-6.5-6.5z" />
          <circle cx="12" cy="10" r="2.3" />
        </svg>
      );
    case "ERP":
      return (
        <svg {...common}>
          <path d="M3.5 8.5 12 4l8.5 4.5v7L12 20l-8.5-4.5z" />
          <path d="M3.5 8.5 12 13l8.5-4.5M12 13v7" />
        </svg>
      );
    case "Supreme Tab":
      return (
        <svg {...common}>
          <path d="M12 3.5l2.2 4.6 5 .7-3.6 3.6.9 5-4.5-2.4-4.5 2.4.9-5-3.6-3.6 5-.7z" />
        </svg>
      );
    default:
      return (
        <svg {...common}>
          <circle cx="12" cy="12" r="8.5" />
        </svg>
      );
  }
}

function ChevronIcon({ open }: { open: boolean }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={`h-4 w-4 shrink-0 transition-transform ${open ? "rotate-90" : ""}`}
    >
      <path d="M9 6l6 6-6 6" />
    </svg>
  );
}

function PopoutIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" className="h-4 w-4">
      <path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5" />
    </svg>
  );
}

// Opens a page in its own browser window (no menu - see layout.tsx), so it can
// sit beside the page being worked on. The same page reuses its window.
function openPopout(href: string) {
  const w = Math.min(1280, window.screen.availWidth - 120);
  const h = Math.min(900, window.screen.availHeight - 120);
  const left = Math.max(0, window.screenX + 60);
  const top = Math.max(0, window.screenY + 60);
  const win = window.open(href, `hops-popout:${href}`, `popup=yes,width=${w},height=${h},left=${left},top=${top}`);
  if (!win) alert("Your browser blocked the new window - allow pop-ups for this site and try again.");
  else win.focus();
}

function MenuIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" className="h-5 w-5">
      <path d="M4 6h16M4 12h16M4 18h16" />
    </svg>
  );
}

export default function NavBar({
  role,
  email,
  access,
  roleLabel,
  nflTeam = null,
  userName = null,
}: {
  role: Role | null;
  email: string | null;
  access: RoleAccess;
  roleLabel: string | null;
  // The NFL team abbreviation this person picked (or "none"); null = not asked yet.
  nflTeam?: string | null;
  // The name this person goes by (their own choice, else employee record); null = show the email.
  userName?: string | null;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  // The menu is either locked open (the default) or auto-collapses to a slim icon rail that opens while the mouse is over
  // it - which leaves more room for the page. The choice is remembered on this device.
  const [pinned, setPinned] = useState(true);
  const [hovered, setHovered] = useState(false);
  const enterTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const leaveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    try {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      if (window.localStorage.getItem("hops-sidebar-pinned") === "0") setPinned(false);
    } catch {
      // storage blocked - stay locked open
    }
  }, []);
  function setPin(next: boolean) {
    setPinned(next);
    setHovered(next ? false : true);
    try {
      window.localStorage.setItem("hops-sidebar-pinned", next ? "1" : "0");
    } catch {
      // ignore
    }
  }
  function menuEnter() {
    if (pinned) return;
    if (leaveTimer.current) clearTimeout(leaveTimer.current);
    if (enterTimer.current) clearTimeout(enterTimer.current);
    enterTimer.current = setTimeout(() => setHovered(true), 90);
  }
  function menuLeave() {
    if (enterTimer.current) clearTimeout(enterTimer.current);
    if (leaveTimer.current) clearTimeout(leaveTimer.current);
    leaveTimer.current = setTimeout(() => setHovered(false), 260);
  }
  const isBrokerCarrier = role === "broker_carrier";
  // A broker/carrier login gets none of the normal categories - not even
  // Home, which every other role gets for free (it has no `.tab`, so the
  // filter below would otherwise always keep it).
  const nav = useMemo(
    () =>
      isBrokerCarrier
        ? []
        : NAV.filter((category) => {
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
          })),
    [isBrokerCarrier, role, email, access],
  );

  const activeCategoryLabel = useMemo(
    () =>
      nav.find((category) =>
        (category.items ?? []).some((item) => pathname === item.href || pathname.startsWith(`${item.href}/`)),
      )?.label ?? null,
    [nav, pathname],
  );
  const [openCategory, setOpenCategory] = useState<string | null>(activeCategoryLabel);

  // Adjust state in response to navigation, during render rather than in an
  // effect (React's recommended pattern for this - avoids an extra
  // commit/paint cycle): re-expand whichever group contains the page just
  // navigated to, and close the mobile drawer since it did its job.
  const [prevPathname, setPrevPathname] = useState(pathname);
  if (pathname !== prevPathname) {
    setPrevPathname(pathname);
    setMobileOpen(false);
    setHovered(false);
    if (activeCategoryLabel) setOpenCategory(activeCategoryLabel);
  }

  if (pathname === "/login") return null;

  async function signOut() {
    const supabase = createClient();
    await supabase.auth.signOut();
    router.push("/login");
    router.refresh();
  }

  const topLevelClass = (active: boolean) =>
    `flex w-full items-center gap-2.5 rounded-md px-3 py-2 text-left text-sm font-medium transition ${
      active ? "bg-brand text-white" : "text-sidebar-text hover:bg-sidebar-hover hover:text-white"
    }`;

  const sidebarInner = (
    <>
      <div className="relative border-b border-sidebar-border px-4 py-3">
        <button
          type="button"
          onClick={() => setPin(!pinned)}
          title={pinned ? "Auto-collapse the menu (more room for the page)" : "Lock the menu open"}
          aria-label={pinned ? "Auto-collapse the menu" : "Lock the menu open"}
          className={`absolute right-1.5 top-1.5 hidden rounded p-1 hover:bg-sidebar-hover hover:text-white lg:block ${pinned ? "text-white" : "text-sidebar-text-muted"}`}
        >
          <svg viewBox="0 0 24 24" className="h-4 w-4" fill={pinned ? "currentColor" : "none"} stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round">
            <path d="M12 16v5M8.5 3h7l-1 6 3 3.5V14h-11v-1.5L9.5 9l-1-6z" />
          </svg>
        </button>
        <div className="text-center leading-tight">
          <p className="text-sm font-bold text-white">HOPS</p>
          <p className="text-[11px] text-sidebar-text-muted">Harvest Best Operations Platform</p>
        </div>
        {!isBrokerCarrier && <SidebarClock team={nflTeam} />}
      </div>

      <nav className="flex-1 space-y-0.5 overflow-y-auto px-2.5 py-3">
        {isBrokerCarrier && (
          <>
            <Link href={BROKER_PENDING_PATH} className={topLevelClass(pathname.startsWith(BROKER_PENDING_PATH))}>
              <CategoryIcon label="Logistics" className="h-5 w-5 shrink-0" />
              Broker Pending List
            </Link>
            <Link href={BROKER_CARRIER_PATH} className={topLevelClass(pathname.startsWith(BROKER_CARRIER_PATH))}>
              <CategoryIcon label="Logistics" className="h-5 w-5 shrink-0" />
              Broker Rate Entry
            </Link>
          </>
        )}
        {nav.map((category) => {
          if (category.href) {
            const active = (pathname === category.href || (category.href !== "/" && pathname.startsWith(`${category.href}/`)));
            return (
              <Link key={category.label} href={category.href} className={topLevelClass(active)}>
                <CategoryIcon label={category.label} className="h-5 w-5 shrink-0" />
                {category.label}
                {category.label === "Messages" && <ChatUnreadBadge />}
              </Link>
            );
          }

          const items = category.items ?? [];

          // A single-item category has nothing to expand into - link
          // straight to that one page instead of a pointless accordion.
          if (items.length === 1) {
            const only = items[0];
            const active = pathname === only.href || pathname.startsWith(`${only.href}/`);
            return (
              <Link key={category.label} href={only.href} className={topLevelClass(active)}>
                <CategoryIcon label={category.label} className="h-5 w-5 shrink-0" />
                {category.label}
              </Link>
            );
          }

          const active = items.some((item) => pathname === item.href || pathname.startsWith(`${item.href}/`));
          const open = openCategory === category.label;

          return (
            <div key={category.label}>
              <button
                onClick={() => setOpenCategory(open ? null : category.label)}
                className={topLevelClass(active)}
              >
                <CategoryIcon label={category.label} className="h-5 w-5 shrink-0" />
                <span className="flex-1">{category.label}</span>
                <ChevronIcon open={open} />
              </button>
              {open && (
                <div className="mt-0.5 ml-4 space-y-0.5 border-l border-sidebar-border pl-3">
                  {items.map((item) => {
                    const itemActive = pathname === item.href || pathname.startsWith(`${item.href}/`);
                    return (
                      <div key={item.href} className="group flex items-center">
                        <Link
                          href={item.href}
                          className={`block min-w-0 flex-1 rounded-md px-2.5 py-1.5 text-sm ${
                            itemActive
                              ? "font-medium text-white"
                              : "text-sidebar-text-muted hover:bg-sidebar-hover hover:text-white"
                          }`}
                        >
                          {item.label}
                        </Link>
                        <button
                          onClick={() => openPopout(item.href)}
                          title={`Open ${item.label} in its own window`}
                          aria-label={`Open ${item.label} in its own window`}
                          className="ml-1 hidden shrink-0 rounded p-1 text-sidebar-text-muted opacity-60 hover:bg-sidebar-hover hover:text-white hover:opacity-100 focus:opacity-100 sm:block"
                        >
                          <PopoutIcon />
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })}
      </nav>

      <ProfileMenu name={userName} email={email} roleLabel={roleLabel} onChangePassword={() => setShowPassword(true)} onSignOut={signOut} />
    </>
  );

  return (
    <>
      {showPassword && <ChangePasswordModal onClose={() => setShowPassword(false)} />}
      {/* Mobile top bar - the sidebar itself is hidden below lg, so this is
          the only way to reach navigation on a phone-width screen (this app
          also ships as an Android/Capacitor + PWA install, where narrow
          viewports are the norm, not the exception). */}
      <div className="flex items-center justify-between border-b border-sidebar-border bg-sidebar px-4 py-3 lg:hidden print:hidden">
        <div className="flex items-center gap-2">
          <img
            src="/logo-hbi-2025.png"
            alt="Harvest Best"
            className="h-8 w-auto object-contain"
          />
          <span className="text-sm font-bold text-white">HOPS</span>
        </div>
        {!isBrokerCarrier && <SidebarClock team={nflTeam} compact />}
        <button
          onClick={() => setMobileOpen(true)}
          aria-label="Open menu"
          className="rounded-md p-2 text-sidebar-text hover:bg-sidebar-hover hover:text-white"
        >
          <MenuIcon />
        </button>
      </div>

      {/* Desktop sidebar - locked open (pushes the page over) or a slim rail that opens over the page while hovered */}
      <div
        className="relative hidden shrink-0 print:hidden lg:block"
        style={{ width: pinned ? 240 : 56 }}
        onMouseEnter={menuEnter}
        onMouseLeave={menuLeave}
        onFocusCapture={() => !pinned && setHovered(true)}
        onBlurCapture={(e) => {
          if (!pinned && !e.currentTarget.contains(e.relatedTarget as Node | null)) setHovered(false);
        }}
      >
        <header
          className={`absolute inset-y-0 left-0 z-40 flex flex-col border-r border-sidebar-border bg-sidebar text-sidebar-text ${!pinned && hovered ? "shadow-2xl" : ""} ${pinned || hovered ? "" : "overflow-hidden"}`}
          style={{ width: pinned || hovered ? 240 : 56 }}
        >
          {pinned || hovered ? (
            sidebarInner
          ) : (
            <>
              <div className="border-b border-sidebar-border py-3 text-center text-xs font-bold text-white">HOPS</div>
              <nav className="flex-1 space-y-1 overflow-y-auto px-2 py-3">
                {nav.map((category) => {
                  const items = category.items ?? [];
                  const active = category.href ? (pathname === category.href || (category.href !== "/" && pathname.startsWith(`${category.href}/`))) : items.some((item) => pathname === item.href || pathname.startsWith(`${item.href}/`));
                  const cls = `flex h-10 w-10 items-center justify-center rounded-md transition ${active ? "bg-brand text-white" : "text-sidebar-text hover:bg-sidebar-hover hover:text-white"}`;
                  return category.href ? (
                    <Link key={category.label} href={category.href} title={category.label} aria-label={category.label} className={cls}>
                      <CategoryIcon label={category.label} className="h-5 w-5" />
                    </Link>
                  ) : (
                    <button
                      key={category.label}
                      type="button"
                      title={category.label}
                      aria-label={category.label}
                      className={cls}
                      onClick={() => {
                        setOpenCategory(category.label);
                        setHovered(true);
                      }}
                    >
                      <CategoryIcon label={category.label} className="h-5 w-5" />
                    </button>
                  );
                })}
              </nav>
            </>
          )}
        </header>
      </div>

      {/* Mobile drawer - only mounted while open, sits above everything */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <header className="flex h-full w-72 max-w-[80vw] flex-col border-r border-sidebar-border bg-sidebar text-sidebar-text">
            {sidebarInner}
          </header>
          <button
            onClick={() => setMobileOpen(false)}
            aria-label="Close menu"
            className="flex-1 bg-black/50"
          />
        </div>
      )}
    </>
  );
}
