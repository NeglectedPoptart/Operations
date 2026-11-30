import { notifyStaff } from "@/lib/brokerPortal/notify";
import { adminClient } from "@/lib/supabase/admin";

// The security log (table security_events, migration 180) and the rules that turn it into alerts to the owner.
// Never throws - logging must not break the thing it records.

export type SecurityKind =
  | "login"
  | "login_failed"
  | "blocked_path" // a carrier asked for a page they may not open
  | "denied_path" // staff asked for a page their role may not open
  | "alert"
  | "lockdown"
  | "login_disabled";

export interface RequestInfo {
  ip: string | null;
  country: string | null;
  userAgent: string | null;
}

export function requestInfo(headers: Headers): RequestInfo {
  const fwd = headers.get("x-forwarded-for");
  return {
    ip: (fwd ? fwd.split(",")[0].trim() : headers.get("x-real-ip")) || null,
    country: headers.get("x-vercel-ip-country") || null,
    userAgent: (headers.get("user-agent") || "").slice(0, 300) || null,
  };
}

interface EventInput extends Partial<RequestInfo> {
  kind: SecurityKind;
  severity?: "info" | "warn" | "alert";
  userId?: string | null;
  email?: string | null;
  role?: string | null;
  path?: string | null;
  detail?: Record<string, unknown> | null;
}

const WINDOW_MS = 10 * 60_000;
const ALERT_REPEAT_MS = 30 * 60_000;
const BURST = 5;

export async function logSecurityEvent(e: EventInput): Promise<void> {
  try {
    const db = adminClient();
    let role = e.role ?? null;
    if (!role && e.userId) {
      const { data } = await db.from("profiles").select("role").eq("id", e.userId).maybeSingle();
      role = (data?.role as string | undefined) ?? null;
    }
    await db.from("security_events").insert({
      severity: e.severity ?? "info",
      kind: e.kind,
      user_id: e.userId ?? null,
      email: e.email?.toLowerCase() ?? null,
      role,
      ip: e.ip ?? null,
      country: e.country ?? null,
      user_agent: e.userAgent ?? null,
      path: e.path ?? null,
      detail: e.detail ?? null,
    });
    await detect(db, { ...e, role });
  } catch {
    // best effort
  }
}

type Db = ReturnType<typeof adminClient>;

async function alreadyAlerted(db: Db, rule: string, subject: string): Promise<boolean> {
  const since = new Date(Date.now() - ALERT_REPEAT_MS).toISOString();
  const { data } = await db.from("security_events").select("id").eq("kind", "alert").gte("created_at", since).eq("detail->>rule", rule).eq("detail->>subject", subject).limit(1);
  return (data ?? []).length > 0;
}

async function raise(db: Db, rule: string, subject: string, title: string, body: string, e: EventInput): Promise<void> {
  if (await alreadyAlerted(db, rule, subject)) return;
  await db.from("security_events").insert({
    severity: "alert",
    kind: "alert",
    user_id: e.userId ?? null,
    email: e.email?.toLowerCase() ?? null,
    role: e.role ?? null,
    ip: e.ip ?? null,
    country: e.country ?? null,
    user_agent: e.userAgent ?? null,
    path: e.path ?? null,
    detail: { rule, subject, message: body },
  });
  await notifyStaff(`Security: ${title}`, body, { footer: "Review it in HOPS under Supreme Tab > Security. You can disable that login or freeze all outside logins there.", pagePath: "/supreme/security" });
}

// The rules: a carrier signing in from a place never seen before, someone being turned away from pages again and
// again, and repeated failed sign-ins.
async function detect(db: Db, e: EventInput): Promise<void> {
  const since = new Date(Date.now() - WINDOW_MS).toISOString();
  const who = e.email ?? e.userId ?? "someone";

  if (e.kind === "login" && e.role === "broker_carrier" && e.userId) {
    const { data: prior } = await db.from("security_events").select("ip, country").eq("kind", "login").eq("user_id", e.userId).order("created_at", { ascending: false }).range(1, 40);
    const rows = (prior ?? []) as { ip: string | null; country: string | null }[];
    const where = `${e.ip ?? "unknown IP"}${e.country ? ` (${e.country})` : ""}`;
    if (rows.length === 0) {
      await raise(db, "first_login", e.userId, "carrier signed in for the first time", `${who} signed in for the first time, from ${where}.`, e);
    } else if (e.ip && !rows.some((r) => r.ip === e.ip)) {
      const newCountry = e.country && !rows.some((r) => r.country === e.country);
      await raise(db, newCountry ? "new_country" : "new_ip", e.userId, newCountry ? "carrier signed in from a new country" : "carrier signed in from a new place", `${who} signed in from ${where}, which they have not used before.`, e);
    }
  }

  if ((e.kind === "blocked_path" || e.kind === "denied_path") && e.userId) {
    const { count } = await db.from("security_events").select("id", { count: "exact", head: true }).in("kind", ["blocked_path", "denied_path"]).eq("user_id", e.userId).gte("created_at", since);
    if ((count ?? 0) >= BURST) {
      await raise(db, "digging", e.userId, `${who} keeps trying pages they can't open`, `${who} (${e.role ?? "unknown role"}) has been turned away from ${count} pages in the last 10 minutes - the latest was ${e.path ?? "a restricted page"}.`, e);
    }
  }

  if (e.kind === "login_failed" && e.email) {
    const { count } = await db.from("security_events").select("id", { count: "exact", head: true }).eq("kind", "login_failed").eq("email", e.email.toLowerCase()).gte("created_at", since);
    if ((count ?? 0) >= BURST) {
      await raise(db, "failed_logins", e.email.toLowerCase(), "repeated failed sign-ins", `${count} failed sign-in attempts for ${e.email} in the last 10 minutes, latest from ${e.ip ?? "an unknown IP"}${e.country ? ` (${e.country})` : ""}.`, e);
    }
  }
}
