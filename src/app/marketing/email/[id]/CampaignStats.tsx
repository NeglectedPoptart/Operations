"use client";

import { useState } from "react";
import { formatTimestamp } from "@/lib/dates";
import { campaignRecipients, type Recipient, type RecipientKind } from "../actions";

const pct = (n: number, of: number) => (of > 0 ? `${((n / of) * 100).toFixed(1)}%` : "");

// The number boxes on a sent campaign. Click one to see who is behind it.
export default function CampaignStats({
  campaignId,
  stats,
}: {
  campaignId: string;
  stats: { sent: number; opened: number; clicked: number; unsubscribed: number; bounced: number };
}) {
  const [open, setOpen] = useState<RecipientKind | null>(null);
  const [people, setPeople] = useState<Recipient[] | null>(null);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");

  const boxes: [RecipientKind, string, number][] = [
    ["sent", "Sent", stats.sent],
    ["opened", "Opened", stats.opened],
    ["clicked", "Clicked", stats.clicked],
    ["unsubscribed", "Unsubscribed", stats.unsubscribed],
    ["bounced", "Bounced", stats.bounced],
  ];

  async function show(kind: RecipientKind) {
    setError("");
    setSearch("");
    setPeople(null);
    if (open === kind) return setOpen(null);
    setOpen(kind);
    try {
      const res = await campaignRecipients(campaignId, kind);
      if ("error" in res) setError(res.error);
      else setPeople(res.people);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  const term = search.trim().toLowerCase();
  const rows = (people ?? []).filter((p) => !term || `${p.email} ${p.name} ${p.company}`.toLowerCase().includes(term));
  const counted = open === "opened" || open === "clicked";
  const label = boxes.find(([k]) => k === open)?.[1];

  return (
    <div>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
        {boxes.map(([kind, name, n]) => (
          <button
            key={kind}
            type="button"
            onClick={() => show(kind)}
            aria-expanded={open === kind}
            className={`rounded p-3 text-center hover:ring-2 hover:ring-green-600 ${open === kind ? "bg-green-600/15 ring-2 ring-green-600" : "bg-black/5 dark:bg-white/10"}`}
          >
            <div className="text-2xl font-bold tabular-nums">{n.toLocaleString()}</div>
            <div className="text-xs text-black/60 dark:text-white/60">
              {name}
              {kind !== "sent" && stats.sent > 0 ? ` · ${pct(n, stats.sent)}` : ""}
            </div>
          </button>
        ))}
      </div>

      {open && (
        <div className="mt-3 rounded border border-black/10 p-3 dark:border-white/15">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm font-semibold">
              {label}
              {people ? ` (${rows.length.toLocaleString()})` : ""}
            </p>
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search name, company or email"
              className="w-64 max-w-full rounded border border-gray-300 bg-white px-2 py-1 text-sm text-black"
            />
          </div>
          {error && <p className="mt-2 text-sm text-red-600">{error}</p>}
          {!error && !people && <p className="mt-2 text-sm text-black/60 dark:text-white/60">Loading...</p>}
          {people && rows.length === 0 && <p className="mt-2 text-sm text-black/60 dark:text-white/60">Nobody to show.</p>}
          {rows.length > 0 && (
            <div className="mt-2 max-h-96 overflow-auto">
              <table className="w-full text-left text-sm">
                <thead className="text-xs text-black/60 dark:text-white/60">
                  <tr>
                    <th className="py-1 pr-3">Email</th>
                    <th className="py-1 pr-3">Name</th>
                    <th className="py-1 pr-3">Company</th>
                    <th className="py-1 pr-3">{open === "opened" ? "First opened" : open === "clicked" ? "First clicked" : open === "unsubscribed" ? "Unsubscribed" : "Sent"}</th>
                    {counted && <th className="py-1 pr-3 text-right">Times</th>}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((p) => (
                    <tr key={p.email} className="border-t border-black/10 align-top dark:border-white/10">
                      <td className="py-1 pr-3">
                        {p.email}
                        {p.links.map((url) => (
                          <div key={url} className="max-w-md truncate text-xs text-black/50 dark:text-white/50" title={url}>
                            {url}
                          </div>
                        ))}
                      </td>
                      <td className="py-1 pr-3">{p.name}</td>
                      <td className="py-1 pr-3">{p.company}</td>
                      <td className="whitespace-nowrap py-1 pr-3">{p.at ? formatTimestamp(p.at) : ""}</td>
                      {counted && <td className="py-1 pr-3 text-right tabular-nums">{p.count}</td>}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
