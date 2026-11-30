"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import type { SecurityState } from "@/lib/security/lockdown";
import { disableLogin, enableLogin, setLockdown } from "./actions";

export interface SecurityEventRow {
  id: string;
  created_at: string;
  severity: "info" | "warn" | "alert";
  kind: string;
  user_id: string | null;
  email: string | null;
  role: string | null;
  ip: string | null;
  country: string | null;
  user_agent: string | null;
  path: string | null;
  detail: { message?: string; reason?: string } | null;
}

export interface CarrierLogin {
  id: string;
  email: string;
  carrier: string;
  disabled: boolean;
  lastLoginAt: string | null;
  lastIp: string | null;
  lastCountry: string | null;
}

const KIND_LABEL: Record<string, string> = {
  login: "Signed in",
  login_failed: "Failed sign-in",
  blocked_path: "Carrier turned away from a page",
  denied_path: "Turned away from a page",
  alert: "ALERT",
  lockdown: "Lockdown switch",
  login_disabled: "Login switched",
};

const SEVERITY_STYLE: Record<string, string> = {
  alert: "bg-red-100 text-red-900 dark:bg-red-900/30 dark:text-red-200",
  warn: "bg-amber-50 text-amber-900 dark:bg-amber-900/20 dark:text-amber-200",
  info: "",
};

function when(iso: string | null): string {
  if (!iso) return "never";
  return new Date(iso).toLocaleString("en-US", { month: "numeric", day: "numeric", hour: "numeric", minute: "2-digit" });
}

export default function SecurityClient({ state, logins, events, setUp }: { state: SecurityState; logins: CarrierLogin[]; events: SecurityEventRow[]; setUp: boolean }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState(state.message ?? "");
  const [filter, setFilter] = useState<"all" | "alerts" | "carriers" | "logins">("all");
  const [error, setError] = useState<string | null>(null);
  const [nowMs] = useState(() => Date.now());

  function run(fn: () => Promise<{ ok: true } | { error: string }>, confirmText?: string) {
    if (confirmText && !window.confirm(confirmText)) return;
    setError(null);
    start(async () => {
      const r = await fn();
      if ("error" in r) setError(r.error);
      else router.refresh();
    });
  }

  const shown = events.filter((e) => {
    if (filter === "alerts") return e.severity === "alert" || e.severity === "warn";
    if (filter === "carriers") return e.role === "broker_carrier";
    if (filter === "logins") return e.kind === "login" || e.kind === "login_failed";
    return true;
  });
  const alertCount = events.filter((e) => e.severity === "alert" && nowMs - new Date(e.created_at).getTime() < 7 * 86_400_000).length;

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Security</h1>
        <p className="text-sm text-black/60 dark:text-white/60">Who is signing in, who is poking at pages they can&apos;t open, and the emergency switches. Alerts also reach you by push and email.</p>
      </div>

      {!setUp && (
        <p className="rounded-md border border-amber-400 bg-amber-50 px-3 py-2 text-sm text-amber-900">Run migration 180 in Supabase to switch on the security log and the emergency switches.</p>
      )}
      {error && <p className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}

      {(state.fullLockdown || state.externalFrozen) && (
        <div className="rounded-lg border-2 border-red-500 bg-red-50 px-4 py-3 text-sm font-semibold text-red-800">
          {state.fullLockdown ? "FULL LOCKDOWN is ON - only you can use HOPS right now." : "Outside logins are FROZEN - no carrier can use HOPS right now."}
          {state.changedAt && <span className="ml-2 font-normal">(switched {when(state.changedAt)}{state.changedBy ? ` by ${state.changedBy}` : ""})</span>}
        </div>
      )}

      {/* emergency switches */}
      <section className="space-y-3 rounded-lg border border-black/10 p-4 dark:border-white/10">
        <h2 className="text-sm font-bold text-red-700 dark:text-red-400">Emergency switches</h2>
        <label className="block text-xs">
          <span className="font-medium">What people see on the &quot;temporarily unavailable&quot; page (optional)</span>
          <input value={msg} onChange={(e) => setMsg(e.target.value)} placeholder="HOPS is down for maintenance - we'll be back shortly." className="mt-1 w-full rounded-md border border-black/20 px-2 py-1.5 text-sm dark:border-white/20 dark:bg-black/20" />
        </label>
        <div className="flex flex-wrap gap-3">
          <button
            disabled={pending}
            onClick={() => run(() => setLockdown({ externalFrozen: !state.externalFrozen, message: msg }), state.externalFrozen ? undefined : "Freeze ALL outside (Broker/Carrier) logins? They are signed out of HOPS on their next click.")}
            className={`rounded-md px-3 py-2 text-sm font-semibold ${state.externalFrozen ? "bg-green-600 text-white hover:bg-green-700" : "border border-red-500 text-red-700 hover:bg-red-50"}`}
          >
            {state.externalFrozen ? "Unfreeze outside logins" : "Freeze all outside logins"}
          </button>
          <button
            disabled={pending}
            onClick={() => run(() => setLockdown({ fullLockdown: !state.fullLockdown, message: msg }), state.fullLockdown ? undefined : "FULL LOCKDOWN: every login except yours is blocked until you switch this off. Continue?")}
            className={`rounded-md px-3 py-2 text-sm font-semibold ${state.fullLockdown ? "bg-green-600 text-white hover:bg-green-700" : "bg-red-600 text-white hover:bg-red-700"}`}
          >
            {state.fullLockdown ? "End full lockdown" : "Full lockdown (everyone but me)"}
          </button>
        </div>
        <p className="text-xs text-black/50 dark:text-white/50">Your own account is never blocked. The 15-minute agent timer and the email webhooks keep running during a lockdown.</p>
      </section>

      {/* outside logins */}
      <section className="space-y-2">
        <h2 className="text-sm font-bold">Outside logins (carriers)</h2>
        {logins.length === 0 ? (
          <p className="text-sm text-black/50 dark:text-white/50">No carrier has a login yet.</p>
        ) : (
          <div className="overflow-x-auto rounded-lg border border-black/10 dark:border-white/10">
            <table className="w-full text-sm">
              <thead className="bg-black/5 text-left text-xs dark:bg-white/5">
                <tr>
                  <th className="px-3 py-2">Login</th>
                  <th className="px-3 py-2">Carrier</th>
                  <th className="px-3 py-2">Last sign-in</th>
                  <th className="px-3 py-2">From</th>
                  <th className="px-3 py-2" />
                </tr>
              </thead>
              <tbody>
                {logins.map((l) => (
                  <tr key={l.id} className="border-t border-black/10 dark:border-white/10">
                    <td className="px-3 py-2 font-medium">
                      {l.email} {l.disabled && <span className="ml-1 rounded bg-red-600 px-1.5 py-0.5 text-[10px] font-bold text-white">DISABLED</span>}
                    </td>
                    <td className="px-3 py-2">{l.carrier}</td>
                    <td className="px-3 py-2">{when(l.lastLoginAt)}</td>
                    <td className="px-3 py-2 text-xs text-black/60 dark:text-white/60">{l.lastIp ?? "—"}{l.lastCountry ? ` (${l.lastCountry})` : ""}</td>
                    <td className="px-3 py-2 text-right">
                      {l.disabled ? (
                        <button disabled={pending} onClick={() => run(() => enableLogin(l.id))} className="rounded-md border border-green-600 px-2 py-1 text-xs font-semibold text-green-700 hover:bg-green-50">
                          Switch back on
                        </button>
                      ) : (
                        <button disabled={pending} onClick={() => run(() => disableLogin(l.id), `Disable ${l.email}? They are signed out and cannot sign in until you switch them back on.`)} className="rounded-md border border-red-500 px-2 py-1 text-xs font-semibold text-red-700 hover:bg-red-50">
                          Disable login
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* the log */}
      <section className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-bold">
            Activity & alerts {alertCount > 0 && <span className="ml-1 rounded-full bg-red-600 px-2 py-0.5 text-[11px] text-white">{alertCount} alert{alertCount === 1 ? "" : "s"} this week</span>}
          </h2>
          <div className="flex gap-1 text-xs">
            {(["all", "alerts", "carriers", "logins"] as const).map((f) => (
              <button key={f} onClick={() => setFilter(f)} className={`rounded-full border px-3 py-1 ${filter === f ? "bg-black text-white dark:bg-white dark:text-black" : "border-black/20 dark:border-white/20"}`}>
                {f === "all" ? "Everything" : f === "alerts" ? "Alerts & warnings" : f === "carriers" ? "Carriers only" : "Sign-ins"}
              </button>
            ))}
          </div>
        </div>
        <div className="max-h-[32rem] overflow-auto rounded-lg border border-black/10 dark:border-white/10">
          <table className="w-full text-xs">
            <thead className="sticky top-0 bg-gray-100 text-left text-black dark:bg-neutral-800 dark:text-white">
              <tr>
                <th className="px-2 py-1.5">When</th>
                <th className="px-2 py-1.5">What</th>
                <th className="px-2 py-1.5">Who</th>
                <th className="px-2 py-1.5">Where</th>
                <th className="px-2 py-1.5">Details</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((e) => (
                <tr key={e.id} className={`border-t border-black/10 dark:border-white/10 ${SEVERITY_STYLE[e.severity]}`}>
                  <td className="whitespace-nowrap px-2 py-1.5">{when(e.created_at)}</td>
                  <td className="px-2 py-1.5 font-semibold">{KIND_LABEL[e.kind] ?? e.kind}</td>
                  <td className="px-2 py-1.5">
                    {e.email ?? "—"}
                    {e.role && <span className="ml-1 opacity-60">({e.role})</span>}
                  </td>
                  <td className="whitespace-nowrap px-2 py-1.5">{e.ip ?? "—"}{e.country ? ` ${e.country}` : ""}</td>
                  <td className="px-2 py-1.5">{e.detail?.message ?? e.detail?.reason ?? e.path ?? ""}</td>
                </tr>
              ))}
              {shown.length === 0 && (
                <tr>
                  <td colSpan={5} className="px-3 py-4 text-center text-black/40 dark:text-white/40">
                    Nothing logged yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
