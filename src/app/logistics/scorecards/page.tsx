import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { formatDate } from "@/lib/dates";
import { loadCarrierScores, type CarrierScore, type ScoreIssueLoad } from "@/lib/carrierScorecards";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const RANGES: { days: number; label: string }[] = [
  { days: 30, label: "30 days" },
  { days: 90, label: "90 days" },
  { days: 180, label: "6 months" },
  { days: 365, label: "1 year" },
  { days: 0, label: "All time" },
];

function hrs(h: number | null): string {
  if (h === null) return "-";
  if (h < 1) return `${Math.max(1, Math.round(h * 60))}m`;
  if (h < 48) return `${h.toFixed(1)}h`;
  return `${(h / 24).toFixed(1)}d`;
}

type Tone = "good" | "warn" | "bad" | "none";
const TONE: Record<Tone, string> = {
  good: "text-green-700 dark:text-green-400",
  warn: "text-amber-700 dark:text-amber-400",
  bad: "font-semibold text-red-700 dark:text-red-400",
  none: "text-black/40 dark:text-white/40",
};
const toneHours = (h: number | null, warn: number, bad: number): Tone => (h === null ? "none" : h > bad ? "bad" : h > warn ? "warn" : "good");

function Cell({ tone, children, sub }: { tone: Tone; children: React.ReactNode; sub?: string }) {
  return (
    <div className="px-2 text-right">
      <div className={`text-sm tabular-nums ${TONE[tone]}`}>{children}</div>
      {sub && <div className="text-[10px] text-black/45 dark:text-white/45">{sub}</div>}
    </div>
  );
}

const COLS = "grid-cols-[minmax(9rem,1.6fr)_repeat(9,minmax(4.5rem,1fr))]";

function IssueList({ title, items }: { title: string; items: ScoreIssueLoad[] }) {
  if (items.length === 0) return null;
  return (
    <div>
      <p className="mb-1 text-xs font-semibold text-black/70 dark:text-white/70">{title}</p>
      <ul className="space-y-0.5 text-xs">
        {items.map((i, n) => (
          <li key={`${i.loadId}-${n}`} className="text-black/70 dark:text-white/70">
            {i.label}
            {i.loadingDate ? <span className="text-black/45 dark:text-white/45"> · loads {formatDate(i.loadingDate)}</span> : null}
            {i.ageHours !== null ? <span className="text-black/45 dark:text-white/45"> · waiting {hrs(i.ageHours)}</span> : null}
            {i.note ? <span className="text-black/45 dark:text-white/45"> · {i.note}</span> : null}
          </li>
        ))}
      </ul>
    </div>
  );
}

function Row({ s }: { s: CarrierScore }) {
  const oldestPending = s.pendingSign.reduce((m, p) => Math.max(m, p.ageHours ?? 0), 0);
  const replyRate = s.updatesSent > 0 ? Math.round((s.updatesReplied / s.updatesSent) * 100) : null;
  return (
    <details className="group border-b border-black/10 last:border-0 dark:border-white/10">
      <summary className={`grid cursor-pointer list-none items-center gap-0 py-2 hover:bg-black/[0.03] dark:hover:bg-white/[0.04] ${COLS}`}>
        <div className="truncate px-2 text-sm font-medium">
          <span className="mr-1 text-black/40 group-open:hidden dark:text-white/40">▸</span>
          <span className="mr-1 hidden text-black/40 group-open:inline dark:text-white/40">▾</span>
          {s.name}
        </div>
        <Cell tone="none">{s.loads}</Cell>
        <Cell tone={toneHours(s.avgSignHours, 8, 24)} sub={s.signed ? `${s.signed} signed` : undefined}>{hrs(s.avgSignHours)}</Cell>
        <Cell tone={toneHours(s.avgConfirmHours, 8, 24)}>{hrs(s.avgConfirmHours)}</Cell>
        <Cell tone={s.pendingSign.length === 0 ? "good" : oldestPending > 24 ? "bad" : "warn"} sub={s.pendingSign.length ? `oldest ${hrs(oldestPending)}` : undefined}>{s.pendingSign.length}</Cell>
        <Cell tone={toneHours(s.avgReplyHours, 4, 12)} sub={s.updatesSent ? `${s.updatesReplied}/${s.updatesSent} answered${replyRate !== null ? ` (${replyRate}%)` : ""}` : undefined}>{hrs(s.avgReplyHours)}</Cell>
        <Cell tone={s.canceledByCarrier >= 3 ? "bad" : s.canceledByCarrier > 0 ? "warn" : "good"} sub={s.canceled.length ? `${s.canceledByCarrier} their end` : undefined}>{s.canceled.length}</Cell>
        <Cell tone={s.fellOut.length >= 2 ? "bad" : s.fellOut.length > 0 ? "warn" : "good"}>{s.fellOut.length}</Cell>
        <Cell tone={s.missingPod.length > 0 ? "bad" : s.deliveredLoads > 0 ? "good" : "none"} sub={s.deliveredLoads ? `of ${s.deliveredLoads} delivered` : undefined}>{s.missingPod.length}</Cell>
        <Cell tone={toneHours(s.avgPodHours, 24, 72)}>{hrs(s.avgPodHours)}</Cell>
      </summary>
      <div className="grid gap-4 bg-black/[0.02] px-4 py-3 sm:grid-cols-2 lg:grid-cols-4 dark:bg-white/[0.03]">
        <IssueList title="Rate cons waiting to be signed" items={s.pendingSign} />
        <IssueList title="Missing POD" items={s.missingPod} />
        <IssueList title="Canceled loads" items={s.canceled} />
        <IssueList title="Fell out - recovered with another carrier" items={s.fellOut} />
        {s.pendingSign.length + s.missingPod.length + s.canceled.length + s.fellOut.length === 0 && <p className="text-xs text-black/50 dark:text-white/50">Nothing outstanding for this carrier.</p>}
      </div>
    </details>
  );
}

export default async function ScorecardsPage({ searchParams }: { searchParams: Promise<{ days?: string }> }) {
  const { days: daysParam } = await searchParams;
  const parsed = Number(daysParam ?? "90");
  const days = RANGES.some((r) => r.days === parsed) ? parsed : 90;
  const supabase = await createClient();
  let scores: CarrierScore[] = [];
  let error: string | null = null;
  try {
    scores = await loadCarrierScores(supabase, days);
  } catch (e) {
    error = e instanceof Error ? e.message : "Couldn't load the scorecards.";
  }

  return (
    <div className="mx-auto max-w-7xl px-4 py-6">
      <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold">Carrier Scorecards</h1>
          <p className="text-sm text-black/60 dark:text-white/60">How each carrier handles rate cons, update emails, cancels and PODs. Click a carrier to see the loads behind its numbers.</p>
        </div>
        <div className="flex gap-1">
          {RANGES.map((r) => (
            <Link key={r.days} href={`/logistics/scorecards?days=${r.days}`} className={`rounded-md border px-2.5 py-1 text-xs font-medium ${r.days === days ? "border-green-600 bg-green-600 text-white" : "border-black/20 hover:bg-black/5 dark:border-white/20 dark:hover:bg-white/10"}`}>
              {r.label}
            </Link>
          ))}
        </div>
      </div>

      {error && <p className="mb-3 rounded-md border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}

      <div className="overflow-x-auto rounded-lg border border-black/10 dark:border-white/10">
        <div className="min-w-[60rem]">
          <div className={`grid gap-0 border-b border-black/10 bg-black/[0.04] py-2 text-[11px] font-semibold uppercase tracking-wide text-black/60 dark:border-white/10 dark:bg-white/[0.06] dark:text-white/60 ${COLS}`}>
            <div className="px-2">Carrier</div>
            <div className="px-2 text-right">Loads</div>
            <div className="px-2 text-right" title="Average time from the rate con being sent to the carrier signing it">Sign rate con</div>
            <div className="px-2 text-right" title="Average time from the rate con being sent to the carrier confirming the rate">Confirm rate</div>
            <div className="px-2 text-right" title="Rate cons sent and not signed yet, right now">Pending sign</div>
            <div className="px-2 text-right" title="Average time to answer an update-request email">Update reply</div>
            <div className="px-2 text-right">Canceled</div>
            <div className="px-2 text-right" title="Trucks that fell out and were recovered with a different carrier">Fell out</div>
            <div className="px-2 text-right" title="Delivered loads with no POD on file">Missing POD</div>
            <div className="px-2 text-right" title="Average time from delivery to the POD being uploaded">Time to POD</div>
          </div>
          {scores.length === 0 && !error && <p className="px-3 py-6 text-center text-sm text-black/50 dark:text-white/50">No carrier activity in this range yet.</p>}
          {scores.map((s) => (
            <Row key={s.brokerId} s={s} />
          ))}
        </div>
      </div>
      <p className="mt-3 text-xs text-black/50 dark:text-white/50">
        Loads, cancels and PODs are counted by loading date. Rate con and fell-out times come from the carrier event log, which started when migration 219 was run (older rate cons were filled in from what was on file). Update-reply time is the first answer to the Load ETA email. Pending rate cons are as of right now.
      </p>
    </div>
  );
}
