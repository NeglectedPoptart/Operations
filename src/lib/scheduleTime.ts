// Company time helpers for time-release email. Pure (no server imports) so the picker in the browser can use them too.
export const SCHEDULE_TZ = "America/Chicago";

function parts(ms: number, tz: string) {
  const p = new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" }).formatToParts(new Date(ms));
  const g = (t: string) => Number(p.find((x) => x.type === t)?.value);
  return { y: g("year"), mo: g("month"), d: g("day"), h: g("hour"), mi: g("minute"), s: g("second") };
}

// "2026-12-14T07:00" typed as company wall-clock time -> the real instant (ISO, UTC).
export function localToUtcIso(local: string, tz = SCHEDULE_TZ): string | null {
  const m = local.match(/^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})/);
  if (!m) return null;
  const want = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]);
  const offsetAt = (ms: number) => {
    const q = parts(ms, tz);
    return Date.UTC(q.y, q.mo - 1, q.d, q.h, q.mi, q.s) - Math.floor(ms / 1000) * 1000;
  };
  let t = want - offsetAt(want);
  t = want - offsetAt(t);
  return new Date(t).toISOString();
}

// An instant -> "2026-12-14T07:00" in company time (what the picker's date/time box holds).
export function utcToLocalInput(ms: number, tz = SCHEDULE_TZ): string {
  const q = parts(ms, tz);
  const z = (n: number) => String(n).padStart(2, "0");
  return `${q.y}-${z(q.mo)}-${z(q.d)}T${z(q.h)}:${z(q.mi)}`;
}

export function formatSendAt(iso: string, tz = SCHEDULE_TZ): string {
  return new Date(iso).toLocaleString("en-US", { timeZone: tz, weekday: "short", month: "numeric", day: "numeric", hour: "numeric", minute: "2-digit" });
}
