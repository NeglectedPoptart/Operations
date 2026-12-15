// All "today"/"this week" calculations use a fixed business timezone rather than
// the server's local time, since serverless hosts (Vercel) run in UTC regardless
// of where the trucks actually are. Change this if the dispatch office is elsewhere.
export const APP_TIMEZONE = "America/Chicago";

export function todayISO(): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: APP_TIMEZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

// Same business-timezone conversion as todayISO(), but for an arbitrary
// timestamptz value (e.g. a row's updated_at) instead of "now" - used to
// check whether something happened "today" without assuming UTC midnight
// lines up with the business day.
export function isoDateOf(timestamp: string): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: APP_TIMEZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(timestamp));
}

export function addDays(dateStr: string, days: number): string {
  const d = new Date(`${dateStr}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

// Monday of the ISO week containing dateStr (YYYY-MM-DD, treated as a plain calendar date).
export function mondayOf(dateStr: string): string {
  const d = new Date(`${dateStr}T00:00:00Z`);
  const day = d.getUTCDay(); // 0 = Sun ... 6 = Sat
  const diff = day === 0 ? -6 : 1 - day;
  return addDays(dateStr, diff);
}

export function currentWeekStart(): string {
  return mondayOf(todayISO());
}

export function weekEnd(weekStart: string): string {
  return addDays(weekStart, 6);
}

export function prevWeekStart(weekStart: string): string {
  return addDays(weekStart, -7);
}

export function nextWeekStart(weekStart: string): string {
  return addDays(weekStart, 7);
}

// Approximate "week N of the year" for display (e.g. the Arrivals report's
// "WEEK 37" header) - not strict ISO-8601 week numbering (no edge-case
// handling for years where Jan 1 falls mid-week), just a consistent count of
// Mondays since the year's first Monday, which is all a weekly report needs.
export function weekNumberOf(weekStartDate: string): number {
  const year = Number(weekStartDate.slice(0, 4));
  const firstMonday = mondayOf(`${year}-01-01`);
  const diffDays = Math.round(
    (new Date(`${weekStartDate}T00:00:00Z`).getTime() - new Date(`${firstMonday}T00:00:00Z`).getTime()) / 86400000,
  );
  return Math.floor(diffDays / 7) + 1;
}

export function formatWeekLabel(weekStart: string): string {
  const start = new Date(`${weekStart}T00:00:00Z`);
  const end = new Date(`${weekEnd(weekStart)}T00:00:00Z`);
  const fmt = (d: Date) =>
    d.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
  return `${fmt(start)} - ${fmt(end)}`;
}

function ordinal(n: number): string {
  const j = n % 10;
  const k = n % 100;
  if (j === 1 && k !== 11) return `${n}st`;
  if (j === 2 && k !== 12) return `${n}nd`;
  if (j === 3 && k !== 13) return `${n}rd`;
  return `${n}th`;
}

// "Sep 21st - Sep 26th" - Monday through Saturday (not the full Mon-Sun
// week formatWeekLabel above covers), for the Schedules calendar generator
// where Sunday is never shown at all.
export function formatWeekRangeMonToSat(weekStart: string): string {
  const saturday = addDays(weekStart, 5);
  const start = new Date(`${weekStart}T00:00:00Z`);
  const end = new Date(`${saturday}T00:00:00Z`);
  const fmt = (d: Date) => {
    const month = d.toLocaleDateString("en-US", { month: "short", timeZone: "UTC" });
    return `${month} ${ordinal(d.getUTCDate())}`;
  };
  return `${fmt(start)} - ${fmt(end)}`;
}

// Accepts military-style digit entry ("1400", "900") and returns a 12-hour
// clock string ("2:00 PM", "9:00 AM"). Anything that isn't 3-4 plain digits
// (already-formatted text like "8:30 AM", partial input, etc.) passes through
// unchanged so manual entries are never mangled.
export function formatMilitaryInput(raw: string): string {
  let trimmed = raw.trim().replace(/\s*(hrs?|hours)$/i, "");
  // "14:00" / "08:30" - a colon with a 24-hour look (13+ or a leading zero); "8:30" alone stays as typed.
  const colon = trimmed.match(/^(\d{1,2}):(\d{2})$/);
  if (colon && (Number(colon[1]) >= 13 || colon[1].length === 2 && colon[1].startsWith("0"))) trimmed = colon[1] + colon[2];
  if (!/^\d{3,4}$/.test(trimmed)) return raw;

  const padded = trimmed.padStart(4, "0");
  const hour = Number(padded.slice(0, 2));
  const minute = Number(padded.slice(2, 4));
  if (hour > 23 || minute > 59) return raw;

  const period = hour < 12 ? "AM" : "PM";
  const hour12 = hour % 12 === 0 ? 12 : hour % 12;
  return `${hour12}:${String(minute).padStart(2, "0")} ${period}`;
}

// First of the month containing dateStr.
export function monthStart(dateStr: string): string {
  return `${dateStr.slice(0, 7)}-01`;
}

export function addMonths(dateStr: string, months: number): string {
  const d = new Date(`${dateStr}T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + months);
  return d.toISOString().slice(0, 10);
}

// Last day of the month containing monthStartStr (which must be a "-01" date).
export function monthEnd(monthStartStr: string): string {
  return addDays(addMonths(monthStartStr, 1), -1);
}

export function currentMonthStart(): string {
  return monthStart(todayISO());
}

export function formatMonthLabel(monthStartStr: string): string {
  const d = new Date(`${monthStartStr}T00:00:00Z`);
  return d.toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
}

// First day of a given calendar quarter (1-4), e.g. quarterStart(2026, 3) -> "2026-07-01".
export function quarterStart(year: number, quarter: number): string {
  const month = (quarter - 1) * 3 + 1;
  return `${year}-${String(month).padStart(2, "0")}-01`;
}

// Last day of a given calendar quarter - reuses the month helpers rather than
// hardcoding day counts, so leap years and 30/31-day months stay correct.
export function quarterEnd(year: number, quarter: number): string {
  return monthEnd(addMonths(quarterStart(year, quarter), 2));
}

export function currentQuarter(): { year: number; quarter: number } {
  const today = todayISO();
  const year = Number(today.slice(0, 4));
  const month = Number(today.slice(5, 7));
  return { year, quarter: Math.floor((month - 1) / 3) + 1 };
}

export function formatQuarterLabel(year: number, quarter: number): string {
  return `Q${quarter} ${year}`;
}

// Whole days between dateStr and today - used for "aging" displays computed
// at render time rather than stored (so it stays accurate for rows that are
// never re-touched, e.g. PAS Files' merge-only import).
export function daysSince(dateStr: string | null): number | null {
  if (!dateStr) return null;
  const ms = new Date(`${todayISO()}T00:00:00Z`).getTime() - new Date(`${dateStr}T00:00:00Z`).getTime();
  return Math.round(ms / 86400000);
}

export function formatDate(dateStr: string | null): string {
  if (!dateStr) return "";
  const d = new Date(`${dateStr}T00:00:00Z`);
  return d.toLocaleDateString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  });
}

// Plain MM/DD/YYYY - used where a page wants a compact numeric date instead
// of formatDate's "Tue, Jun 16, 2026" style.
export function formatDateSlash(dateStr: string | null): string {
  if (!dateStr) return "";
  const d = new Date(`${dateStr}T00:00:00Z`);
  const mm = String(d.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(d.getUTCDate()).padStart(2, "0");
  return `${mm}/${dd}/${d.getUTCFullYear()}`;
}

// Full date + time of day (business timezone) for a timestamptz value, e.g.
// "Aug 4, 2026, 3:45 PM" - used where a bare date isn't precise enough (last
// edited / sent / acknowledged times on the Notifications page and popup).
export function formatTimestamp(ts: string | null): string {
  if (!ts) return "";
  const d = new Date(ts);
  const datePart = d.toLocaleDateString("en-US", {
    timeZone: APP_TIMEZONE,
    month: "short",
    day: "numeric",
    year: "numeric",
  });
  const timePart = d.toLocaleTimeString("en-US", {
    timeZone: APP_TIMEZONE,
    hour: "numeric",
    minute: "2-digit",
  });
  return `${datePart}, ${timePart}`;
}

// Same MM/DD/YYYY style as formatDateSlash, but for a full timestamptz
// value (e.g. "last activity") rather than a plain date - reads the date in
// the business timezone instead of assuming midnight UTC.
export function formatTimestampSlash(ts: string | null): string {
  if (!ts) return "";
  const d = new Date(ts);
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: APP_TIMEZONE,
    month: "2-digit",
    day: "2-digit",
    year: "numeric",
  }).formatToParts(d);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return `${get("month")}/${get("day")}/${get("year")}`;
}

// "6 days, 4 hours" / "3 hours" / "12 minutes" / "just now" - how long ago
// a timestamp was, for things like "time since the last AR report upload"
// rather than a fixed calendar date.
export function formatElapsed(fromISO: string, toISO: string): string {
  const minutes = Math.max(0, Math.round((new Date(toISO).getTime() - new Date(fromISO).getTime()) / 60000));
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} minute${minutes === 1 ? "" : "s"}`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) {
    const remMinutes = minutes % 60;
    return remMinutes > 0
      ? `${hours} hour${hours === 1 ? "" : "s"}, ${remMinutes} minute${remMinutes === 1 ? "" : "s"}`
      : `${hours} hour${hours === 1 ? "" : "s"}`;
  }
  const days = Math.floor(hours / 24);
  const remHours = hours % 24;
  return remHours > 0
    ? `${days} day${days === 1 ? "" : "s"}, ${remHours} hour${remHours === 1 ? "" : "s"}`
    : `${days} day${days === 1 ? "" : "s"}`;
}
