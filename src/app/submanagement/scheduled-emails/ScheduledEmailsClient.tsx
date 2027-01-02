"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useConfirm } from "@/components/ConfirmProvider";
import { cancelScheduledEmail, sendScheduledEmailNow } from "./actions";

export interface ScheduledRow {
  id: string;
  kind: string;
  status: string;
  sendAtLabel: string;
  subject: string;
  to: string;
  createdBy: string | null;
  attachments: number;
  error: string | null;
}

const KIND: Record<string, string> = { order_document: "Order documents", list_update: "In/Out List", old_age: "Old Age", repack_request: "Repack request", iht_approval: "In-house transfer", price_sheet: "Delivered price sheet", weekly_reports: "Weekly reports", qc_report: "QC report", ot_request: "OT email", eta_update: "Inbound ETAs" };
const STATUS: Record<string, string> = {
  scheduled: "bg-blue-100 text-blue-800 dark:bg-blue-900/40 dark:text-blue-200",
  sending: "bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-200",
  sent: "bg-green-100 text-green-800 dark:bg-green-900/40 dark:text-green-200",
  failed: "bg-red-100 text-red-800 dark:bg-red-900/40 dark:text-red-200",
  canceled: "bg-black/10 text-black/60 dark:bg-white/10 dark:text-white/60",
};

export default function ScheduledEmailsClient({ rows }: { rows: ScheduledRow[] }) {
  const router = useRouter();
  const confirm = useConfirm();
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  function run(fn: () => Promise<{ ok: true } | { error: string }>) {
    setError(null);
    start(async () => {
      const r = await fn();
      if ("error" in r) setError(r.error);
      router.refresh();
    });
  }

  const upcoming = rows.filter((r) => r.status === "scheduled" || r.status === "sending");
  const past = rows.filter((r) => r.status !== "scheduled" && r.status !== "sending");
  const table = (list: ScheduledRow[], actions: boolean) => (
    <div className="overflow-x-auto rounded-lg border border-black/10 dark:border-white/10">
      <table className="w-full text-sm">
        <thead className="bg-black/[0.04] text-left text-[11px] font-semibold uppercase tracking-wide text-black/60 dark:bg-white/[0.06] dark:text-white/60">
          <tr>
            <th className="px-3 py-2">Goes out</th>
            <th className="px-3 py-2">What</th>
            <th className="px-3 py-2">To</th>
            <th className="px-3 py-2">Set by</th>
            <th className="px-3 py-2">Status</th>
            {actions && <th className="px-3 py-2" />}
          </tr>
        </thead>
        <tbody>
          {list.map((r) => (
            <tr key={r.id} className="border-t border-black/10 align-top dark:border-white/10">
              <td className="whitespace-nowrap px-3 py-2 font-medium">{r.sendAtLabel}</td>
              <td className="px-3 py-2">
                <div className="text-xs text-black/50 dark:text-white/50">{KIND[r.kind] ?? r.kind}</div>
                <div>{r.subject}</div>
                {r.attachments > 0 && <div className="text-xs text-black/50 dark:text-white/50">{r.attachments} attachment{r.attachments === 1 ? "" : "s"}</div>}
                {r.error && <div className="text-xs text-red-600">{r.error}</div>}
              </td>
              <td className="max-w-[16rem] break-words px-3 py-2 text-xs">{r.to}</td>
              <td className="px-3 py-2 text-xs">{r.createdBy ?? ""}</td>
              <td className="px-3 py-2">
                <span className={`rounded px-2 py-0.5 text-xs font-medium ${STATUS[r.status] ?? ""}`}>{r.status}</span>
              </td>
              {actions && (
                <td className="whitespace-nowrap px-3 py-2 text-right">
                  {r.status === "scheduled" && (
                    <>
                      <button
                        disabled={pending}
                        onClick={async () => {
                          if (await confirm(`Send "${r.subject}" right now instead of ${r.sendAtLabel}?`)) run(() => sendScheduledEmailNow(r.id));
                        }}
                        className="mr-3 text-xs font-medium text-green-700 hover:underline dark:text-green-400"
                      >
                        Send now
                      </button>
                      <button
                        disabled={pending}
                        onClick={async () => {
                          if (await confirm(`Cancel "${r.subject}"? It won't be sent.`)) run(() => cancelScheduledEmail(r.id));
                        }}
                        className="text-xs font-medium text-red-600 hover:underline"
                      >
                        Cancel
                      </button>
                    </>
                  )}
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );

  return (
    <div className="space-y-6">
      {error && <p className="rounded-md border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
      <section className="space-y-2">
        <h2 className="text-sm font-bold">Waiting to go out ({upcoming.length})</h2>
        {upcoming.length === 0 ? <p className="text-sm text-black/50 dark:text-white/50">Nothing is scheduled. Pick &quot;Send later&quot; on a send button to hold an email.</p> : table(upcoming, true)}
      </section>
      <section className="space-y-2">
        <h2 className="text-sm font-bold">Recent</h2>
        {past.length === 0 ? <p className="text-sm text-black/50 dark:text-white/50">Nothing yet.</p> : table(past, false)}
      </section>
    </div>
  );
}
