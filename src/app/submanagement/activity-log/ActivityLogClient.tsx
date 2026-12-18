"use client";

import { useMemo, useState } from "react";
import { AUDIT_EVENT_LABELS, TRACKED_HANDLES, type AuditEventType, type AuditLogRow } from "@/lib/auditTracked";
import CollapsibleSection from "@/components/CollapsibleSection";
import { APP_TIMEZONE } from "@/lib/dates";
import { formatTimestampIn, timeZoneLabel } from "@/lib/timezones";

const field = "rounded border border-gray-300 bg-white px-2 py-1 text-sm text-black";

const EVENT_BADGE: Record<AuditEventType, string> = {
  login: "bg-blue-100 text-blue-800 dark:bg-blue-900/40 dark:text-blue-300",
  ar_open: "bg-gray-200 text-gray-800 dark:bg-white/10 dark:text-white/80",
  ar_upload: "bg-purple-100 text-purple-800 dark:bg-purple-900/40 dark:text-purple-300",
  ar_change: "bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300",
  hbw_open: "bg-gray-200 text-gray-800 dark:bg-white/10 dark:text-white/80",
  hbw_upload: "bg-teal-100 text-teal-800 dark:bg-teal-900/40 dark:text-teal-300",
  hbw_change: "bg-orange-100 text-orange-800 dark:bg-orange-900/40 dark:text-orange-300",
  li_open: "bg-gray-200 text-gray-800 dark:bg-white/10 dark:text-white/80",
  li_upload: "bg-sky-100 text-sky-800 dark:bg-sky-900/40 dark:text-sky-300",
  li_change: "bg-rose-100 text-rose-800 dark:bg-rose-900/40 dark:text-rose-300",
};

function handleOf(email: string): string {
  return email.split("@")[0].toLowerCase();
}

// Your time (Central) first, then the person's own clock underneath when
// they are somewhere else.
function When({ ts, theirZone }: { ts: string | null; theirZone?: string | null }) {
  if (!ts) return <span className="text-black/30 dark:text-white/30">never</span>;
  const showTheirs = theirZone && theirZone !== APP_TIMEZONE;
  return (
    <>
      <span>{formatTimestampIn(ts, APP_TIMEZONE)}</span>
      {showTheirs && (
        <span className="block text-[11px] text-black/50 dark:text-white/50" title={timeZoneLabel(theirZone)}>
          Theirs: {formatTimestampIn(ts, theirZone)}
        </span>
      )}
    </>
  );
}

// One area of the app per section - its own summary of who did what last, and its own list with its own filters.
interface Area {
  id: string;
  title: string;
  blurb: string;
  open?: AuditEventType;
  upload?: AuditEventType;
  uploadLabel?: string;
  change?: AuditEventType;
  login?: AuditEventType;
}

const AREAS: Area[] = [
  { id: "login", title: "Logins", blurb: "Sign-ins.", login: "login" },
  { id: "ar", title: "Accounts Receivable", blurb: "AR opens, report uploads and edits.", open: "ar_open", upload: "ar_upload", uploadLabel: "Upload", change: "ar_change" },
  { id: "hbw", title: "HBW", blurb: "HBW opens, uploads and edits.", open: "hbw_open", upload: "hbw_upload", uploadLabel: "Upload", change: "hbw_change" },
  {
    id: "li",
    title: "Logistics Invoicing",
    blurb: "Logistics Invoicing opens, statement uploads / checks and changes.",
    open: "li_open",
    upload: "li_upload",
    uploadLabel: "Upload / Check",
    change: "li_change",
  },
];

const typesOf = (a: Area): AuditEventType[] => [a.login, a.open, a.upload, a.change].filter((t): t is AuditEventType => Boolean(t));

function AreaSection({ area, rows, nowMs, timezoneByEmail }: { area: Area; rows: AuditLogRow[]; nowMs: number; timezoneByEmail: Record<string, string> }) {
  const types = typesOf(area);
  const mineRows = useMemo(() => {
    const own = typesOf(area);
    return rows.filter((r) => own.includes(r.event_type));
  }, [rows, area]);
  const [person, setPerson] = useState("");
  const [eventType, setEventType] = useState("");
  const [search, setSearch] = useState("");
  const zoneFor = (r: AuditLogRow) => r.user_timezone ?? timezoneByEmail[r.user_email.toLowerCase()] ?? null;

  // Rows arrive newest first, so the first match per person/event is the latest one.
  const summary = useMemo(() => {
    const weekAgo = nowMs - 7 * 24 * 60 * 60 * 1000;
    return TRACKED_HANDLES.map((handle) => {
      const mine = mineRows.filter((r) => handleOf(r.user_email) === handle);
      const latest = (type?: AuditEventType) => (type ? mine.find((r) => r.event_type === type)?.created_at ?? null : null);
      const countWeek = (type?: AuditEventType) => (type ? mine.filter((r) => r.event_type === type && new Date(r.created_at).getTime() >= weekAgo).length : 0);
      return {
        handle,
        zone: mine[0]?.user_timezone ?? timezoneByEmail[`${handle}@harvestbestinc.com`] ?? null,
        lastLogin: latest(area.login),
        lastOpen: latest(area.open),
        lastUpload: latest(area.upload),
        lastChange: latest(area.change),
        weekChanges: area.login ? countWeek(area.login) : countWeek(area.change),
      };
    });
  }, [mineRows, nowMs, timezoneByEmail, area]);

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    return mineRows.filter(
      (r) =>
        (!person || handleOf(r.user_email) === person) &&
        (!eventType || r.event_type === eventType) &&
        (!q || r.summary.toLowerCase().includes(q) || handleOf(r.user_email).includes(q)),
    );
  }, [mineRows, person, eventType, search]);

  return (
    <CollapsibleSection id={`activity-${area.id}`} title={area.title} note={`${mineRows.length} event${mineRows.length === 1 ? "" : "s"}`}>
      <div className="space-y-3">
        <p className="text-xs text-black/50 dark:text-white/50">{area.blurb}</p>

        <div className="overflow-x-auto rounded-lg border border-black/10 dark:border-white/10">
          <table className="w-full text-sm">
            <thead className="bg-black/5 text-left dark:bg-white/5">
              <tr>
                <th className="px-2 py-2">Person</th>
                {area.login && <th className="px-2 py-2">Last Login</th>}
                {area.open && <th className="px-2 py-2">Last Opened</th>}
                {area.upload && <th className="px-2 py-2">Last {area.uploadLabel}</th>}
                {area.change && <th className="px-2 py-2">Last Change</th>}
                <th className="px-2 py-2 text-right">{area.login ? "Logins" : "Changes"} (7 days)</th>
              </tr>
            </thead>
            <tbody>
              {summary.map((s) => (
                <tr key={s.handle} className="border-t border-black/10 dark:border-white/10">
                  <td className="px-2 py-1.5 font-medium">{s.handle}</td>
                  {area.login && (
                    <td className="px-2 py-1.5">
                      <When ts={s.lastLogin} theirZone={s.zone} />
                    </td>
                  )}
                  {area.open && (
                    <td className="px-2 py-1.5">
                      <When ts={s.lastOpen} theirZone={s.zone} />
                    </td>
                  )}
                  {area.upload && (
                    <td className="px-2 py-1.5">
                      <When ts={s.lastUpload} theirZone={s.zone} />
                    </td>
                  )}
                  {area.change && (
                    <td className="px-2 py-1.5">
                      <When ts={s.lastChange} theirZone={s.zone} />
                    </td>
                  )}
                  <td className="px-2 py-1.5 text-right tabular-nums">{s.weekChanges}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <select value={person} onChange={(e) => setPerson(e.target.value)} className={field}>
            <option value="">Everyone</option>
            {TRACKED_HANDLES.map((h) => (
              <option key={h} value={h}>
                {h}
              </option>
            ))}
          </select>
          {types.length > 1 && (
            <select value={eventType} onChange={(e) => setEventType(e.target.value)} className={field}>
              <option value="">All {area.title} events</option>
              {types.map((t) => (
                <option key={t} value={t}>
                  {AUDIT_EVENT_LABELS[t]}
                </option>
              ))}
            </select>
          )}
          <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder={`Search ${area.title} activity...`} className={`${field} w-64`} />
          <span className="text-xs text-black/40 dark:text-white/40">
            {visible.length} event{visible.length === 1 ? "" : "s"}
          </span>
        </div>

        <div className="max-h-[32rem] overflow-auto rounded-lg border border-black/10 dark:border-white/10">
          <table className="w-full text-sm">
            <thead className="sticky top-0 bg-black/5 text-left backdrop-blur dark:bg-white/5">
              <tr>
                <th className="whitespace-nowrap px-2 py-2">When (your time - Central)</th>
                <th className="px-2 py-2">Person</th>
                <th className="px-2 py-2">Event</th>
                <th className="px-2 py-2">Details</th>
              </tr>
            </thead>
            <tbody>
              {visible.map((r) => (
                <tr key={r.id} className="border-t border-black/10 align-top dark:border-white/10">
                  <td className="whitespace-nowrap px-2 py-1.5">
                    <When ts={r.created_at} theirZone={zoneFor(r)} />
                    {!zoneFor(r) && handleOf(r.user_email) !== "tcamph" && (
                      <span className="block text-[11px] text-black/30 dark:text-white/30">their zone not detected yet</span>
                    )}
                  </td>
                  <td className="px-2 py-1.5 font-medium">{handleOf(r.user_email)}</td>
                  <td className="px-2 py-1.5">
                    <span className={`whitespace-nowrap rounded px-1.5 py-0.5 text-xs font-semibold ${EVENT_BADGE[r.event_type] ?? ""}`}>
                      {AUDIT_EVENT_LABELS[r.event_type] ?? r.event_type}
                    </span>
                  </td>
                  <td className="px-2 py-1.5">{r.summary}</td>
                </tr>
              ))}
              {visible.length === 0 && (
                <tr>
                  <td colSpan={4} className="px-3 py-4 text-center text-black/40 dark:text-white/40">
                    Nothing recorded yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </CollapsibleSection>
  );
}

// nowMs comes from the server render: Date.now() directly in a client render
// is flagged as impure.
export default function ActivityLogClient({
  rows,
  nowMs,
  timezoneByEmail,
}: {
  rows: AuditLogRow[];
  nowMs: number;
  timezoneByEmail: Record<string, string>;
}) {
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Activity Log</h1>
        <p className="text-sm text-black/60 dark:text-white/60">
          What the people below did in each part of the app, one section per area. Records actions only - not keystrokes.
        </p>
      </div>
      {AREAS.map((a) => (
        <AreaSection key={a.id} area={a} rows={rows} nowMs={nowMs} timezoneByEmail={timezoneByEmail} />
      ))}
    </div>
  );
}
