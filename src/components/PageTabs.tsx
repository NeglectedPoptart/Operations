"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { onPage, visibleNav } from "@/lib/visibleNav";
import type { Role, RoleAccess } from "@/lib/roles";

// The tabs across the top of pages that share one menu entry (navConfig `group`). Only pages this person can open show.
export default function PageTabs({ role, email, access }: { role: Role | null; email: string | null; access: RoleAccess }) {
  const pathname = usePathname();
  const items = visibleNav(role, email, access).flatMap((c) => c.items ?? []);
  const current = items.find((i) => i.group && onPage(pathname, i.href));
  const tabs = current ? items.filter((i) => i.group === current.group) : [];
  if (tabs.length < 2) return null;

  return (
    <nav className="mb-5 flex flex-wrap gap-1 border-b border-black/10 print:hidden dark:border-white/10" aria-label={current!.group}>
      {tabs.map((t) => (
        <Link
          key={t.href}
          href={t.href}
          aria-current={onPage(pathname, t.href) ? "page" : undefined}
          className={`-mb-px border-b-2 px-4 py-2 text-sm font-semibold ${onPage(pathname, t.href) ? "border-green-600" : "border-transparent text-black/55 hover:text-black dark:text-white/55 dark:hover:text-white"}`}
        >
          {t.label}
        </Link>
      ))}
    </nav>
  );
}
