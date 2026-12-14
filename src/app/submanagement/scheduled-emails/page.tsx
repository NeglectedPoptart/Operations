import { createClient } from "@/lib/supabase/server";
import { formatSendAt } from "@/lib/scheduleTime";
import ScheduledEmailsClient, { type ScheduledRow } from "./ScheduledEmailsClient";

export const dynamic = "force-dynamic";

export default async function ScheduledEmailsPage() {
  const supabase = await createClient();
  const { data, error } = await supabase.from("scheduled_emails").select("*").order("send_at", { ascending: true }).limit(200);
  const rows: ScheduledRow[] = (data ?? []).map((r) => ({
    id: r.id as string,
    kind: r.kind as string,
    status: r.status as string,
    sendAtLabel: formatSendAt(r.send_at as string),
    subject: r.subject as string,
    to: ((r.to_emails as string[]) ?? []).join(", "),
    createdBy: (r.created_by as string | null) ?? null,
    attachments: ((r.attachments as unknown[] | null) ?? []).length,
    error: (r.error as string | null) ?? null,
  }));
  // Waiting ones soonest first, then the recent history newest first.
  const waiting = rows.filter((r) => r.status === "scheduled" || r.status === "sending");
  const recent = rows.filter((r) => r.status !== "scheduled" && r.status !== "sending").reverse().slice(0, 50);
  return (
    <div className="mx-auto max-w-5xl space-y-4 px-4 py-6">
      <div>
        <h1 className="text-xl font-semibold">Scheduled Emails</h1>
        <p className="text-sm text-black/60 dark:text-white/60">Emails held with &quot;Send later&quot;. They go out within 15 minutes of their time. Cancel one here before then, or send it right away.</p>
      </div>
      {error && <p className="rounded-md border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-700">{/scheduled_emails/.test(error.message) ? "Scheduled emails aren't set up yet - run migration 220." : error.message}</p>}
      <ScheduledEmailsClient rows={[...waiting, ...recent]} />
    </div>
  );
}
