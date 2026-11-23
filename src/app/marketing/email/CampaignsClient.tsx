"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { useConfirm } from "@/components/ConfirmProvider";
import { formatTimestamp } from "@/lib/dates";
import { createCampaign, deleteCampaign, duplicateCampaign } from "./actions";

export interface CampaignListRow {
  id: string;
  name: string;
  subject: string;
  status: "draft" | "scheduled" | "sending" | "sent" | "failed";
  scheduled_at: string | null;
  sent_at: string | null;
  total_count: number;
  created_at: string;
  created_by: string | null;
}

export interface CampaignStats {
  sent: number;
  failed: number;
  bounced: number;
  opened: number;
  clicked: number;
  unsubscribed: number;
}

const STATUS_STYLE: Record<CampaignListRow["status"], string> = {
  draft: "bg-gray-200 text-gray-700",
  scheduled: "bg-blue-100 text-blue-800",
  sending: "bg-amber-100 text-amber-800",
  sent: "bg-green-100 text-green-800",
  failed: "bg-red-100 text-red-700",
};

const primary = "rounded bg-green-700 px-3 py-1.5 text-sm font-semibold text-white hover:bg-green-800 disabled:opacity-50";
const secondary = "rounded border border-black/20 px-3 py-1.5 text-sm font-medium hover:bg-black/5 dark:border-white/20 dark:hover:bg-white/10";

function pct(n: number, of: number): string {
  return of > 0 ? `${((n / of) * 100).toFixed(1)}%` : "-";
}

export default function CampaignsClient({
  campaigns,
  stats,
  subscribed,
  setup,
  webhookUrl,
}: {
  campaigns: CampaignListRow[];
  stats: Record<string, CampaignStats>;
  subscribed: number;
  setup: { apiKey: boolean; from: string; webhookSecret: boolean; outlook: boolean };
  webhookUrl: string;
}) {
  const router = useRouter();
  const confirm = useConfirm();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);

  function make(kind: "blank" | "price-sheet" | "spotlight") {
    setError(null);
    start(async () => {
      const r = await createCampaign(kind);
      if ("error" in r) setError(r.error);
      else router.push(`/marketing/email/${r.id}`);
    });
  }

  function duplicate(id: string) {
    start(async () => {
      const r = await duplicateCampaign(id);
      if ("error" in r) setError(r.error);
      else router.push(`/marketing/email/${r.id}`);
    });
  }

  async function remove(c: CampaignListRow) {
    if (!(await confirm(`Delete "${c.name}"? This can't be undone.`))) return;
    start(async () => {
      const r = await deleteCampaign(c.id);
      if ("error" in r) setError(r.error);
      else router.refresh();
    });
  }

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-bold">Email Campaigns</h1>
        <p className="text-sm text-black/60 dark:text-white/60">
          Build an email, send it to your list, and see who opened it. {subscribed.toLocaleString()} {subscribed === 1 ? "person is" : "people are"} subscribed.
        </p>
      </div>

      {error && <p className="rounded bg-red-100 px-3 py-2 text-sm text-red-700">{error}</p>}

      {!setup.apiKey && (
        <section className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-700/50 dark:bg-amber-950/20 dark:text-amber-200">
          <p className="font-semibold">Setup checklist - sending isn&apos;t connected yet</p>
          <ol className="mt-1 list-decimal space-y-1 pl-5 text-xs">
            <li>
              Create a Resend account (resend.com) and add the domain <b>harvestbestinc.com</b>. Resend shows a few DNS records to add where the domain is managed - once they verify, emails can go out as {setup.from}.
            </li>
            <li>
              In Vercel → Project → Settings → Environment Variables add <code className="rounded bg-black/10 px-1">RESEND_API_KEY</code> (the API key) and, if you want a different From address,{" "}
              <code className="rounded bg-black/10 px-1">MAIL_FROM_ADDRESS</code>. Redeploy.
            </li>
            <li>
              In Resend → Webhooks add <code className="rounded bg-black/10 px-1">{webhookUrl}</code> for the events delivered, bounced and complained, then put its signing secret in Vercel as{" "}
              <code className="rounded bg-black/10 px-1">RESEND_WEBHOOK_SECRET</code>. This is what keeps bounced and spam-complaint addresses off future sends.
            </li>
          </ol>
          <p className="mt-2 text-xs">Until then you can still build campaigns and send yourself tests{setup.outlook ? " (tests go out through the HOPS Outlook mailbox)" : ""}.</p>
        </section>
      )}
      {setup.apiKey && !setup.webhookSecret && (
        <p className="rounded bg-amber-50 px-3 py-2 text-xs text-amber-900">
          Bounces and spam complaints aren&apos;t being recorded yet - add <code>RESEND_WEBHOOK_SECRET</code> in Vercel (webhook URL <code>{webhookUrl}</code>).
        </p>
      )}

      <section className="flex flex-wrap items-center gap-2">
        <span className="text-sm font-semibold">New campaign:</span>
        <button className={primary} disabled={pending} onClick={() => make("price-sheet")}>
          FOB price sheet
        </button>
        <button className={secondary} disabled={pending} onClick={() => make("spotlight")}>
          Product spotlight
        </button>
        <button className={secondary} disabled={pending} onClick={() => make("blank")}>
          Blank
        </button>
        <Link href="/marketing/email/audience" className="ml-auto text-sm font-medium text-green-800 underline dark:text-green-400">
          Manage audience →
        </Link>
      </section>

      <section className="overflow-x-auto rounded-lg border border-black/10 dark:border-white/10">
        <table className="w-full text-sm">
          <thead className="bg-black/5 text-left text-xs uppercase tracking-wide text-black/60 dark:bg-white/10 dark:text-white/60">
            <tr>
              <th className="px-3 py-2">Campaign</th>
              <th className="px-3 py-2">Status</th>
              <th className="px-3 py-2 text-right">Sent</th>
              <th className="px-3 py-2 text-right">Opened</th>
              <th className="px-3 py-2 text-right">Clicked</th>
              <th className="px-3 py-2 text-right">Unsub</th>
              <th className="px-3 py-2 text-right">Bounced</th>
              <th className="px-3 py-2" />
            </tr>
          </thead>
          <tbody>
            {campaigns.length === 0 && (
              <tr>
                <td colSpan={8} className="px-3 py-6 text-center text-black/50 dark:text-white/50">
                  No campaigns yet - pick a starting point above.
                </td>
              </tr>
            )}
            {campaigns.map((c) => {
              const s = stats[c.id];
              const went = c.status === "sent" || c.status === "sending";
              return (
                <tr key={c.id} className="border-t border-black/10 dark:border-white/10">
                  <td className="px-3 py-2">
                    <Link href={`/marketing/email/${c.id}`} className="font-semibold text-green-800 hover:underline dark:text-green-400">
                      {c.name}
                    </Link>
                    <div className="text-xs text-black/50 dark:text-white/50">
                      {c.subject || "(no subject)"} ·{" "}
                      {c.sent_at ? `sent ${formatTimestamp(c.sent_at)}` : c.status === "scheduled" && c.scheduled_at ? `goes out ${formatTimestamp(c.scheduled_at)}` : `created ${formatTimestamp(c.created_at)}`}
                      {c.created_by ? ` · ${c.created_by}` : ""}
                    </div>
                  </td>
                  <td className="px-3 py-2">
                    <span className={`rounded px-2 py-0.5 text-xs font-semibold capitalize ${STATUS_STYLE[c.status]}`}>{c.status}</span>
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums">{went && s ? s.sent.toLocaleString() : "-"}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{went && s ? `${s.opened.toLocaleString()} (${pct(s.opened, s.sent)})` : "-"}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{went && s ? `${s.clicked.toLocaleString()} (${pct(s.clicked, s.sent)})` : "-"}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{went && s ? s.unsubscribed : "-"}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{went && s ? s.bounced : "-"}</td>
                  <td className="whitespace-nowrap px-3 py-2 text-right">
                    <button className="text-xs font-medium text-green-800 hover:underline dark:text-green-400" disabled={pending} onClick={() => duplicate(c.id)}>
                      Duplicate
                    </button>
                    {c.status !== "sending" && (
                      <button className="ml-3 text-xs font-medium text-red-600 hover:underline" disabled={pending} onClick={() => remove(c)}>
                        Delete
                      </button>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </section>
    </div>
  );
}
