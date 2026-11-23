"use client";

import { useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useConfirm } from "@/components/ConfirmProvider";
import { addContact, addTagToContacts, deleteContacts, importContacts, setContactStatus, updateContact, type ImportRow } from "../actions";

export interface Contact {
  id: string;
  email: string;
  first_name: string;
  last_name: string;
  company: string;
  tags: string[];
  status: "subscribed" | "unsubscribed" | "bounced" | "complained";
  status_at: string | null;
  source: string;
  created_at: string;
}

const input = "rounded border border-gray-300 bg-white px-2 py-1.5 text-sm text-black";
const primary = "rounded bg-green-700 px-3 py-1.5 text-sm font-semibold text-white hover:bg-green-800 disabled:opacity-50";
const secondary = "rounded border border-black/20 px-3 py-1.5 text-sm font-medium hover:bg-black/5 disabled:opacity-50 dark:border-white/20 dark:hover:bg-white/10";
const PAGE = 100;

const STATUS_STYLE: Record<Contact["status"], string> = {
  subscribed: "bg-green-100 text-green-800",
  unsubscribed: "bg-gray-200 text-gray-700",
  bounced: "bg-red-100 text-red-700",
  complained: "bg-red-100 text-red-700",
};

// Minimal CSV reader (quotes, commas and newlines inside quotes).
function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  const src = text.replace(/^﻿/, "");
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"' && src[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === "," || ch === "\t") {
      row.push(cell);
      cell = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && src[i + 1] === "\n") i++;
      row.push(cell);
      if (row.some((c) => c.trim())) rows.push(row);
      row = [];
      cell = "";
    } else cell += ch;
  }
  row.push(cell);
  if (row.some((c) => c.trim())) rows.push(row);
  return rows;
}

function toImportRows(text: string): ImportRow[] {
  const rows = parseCsv(text);
  if (rows.length === 0) return [];
  const header = rows[0].map((h) => h.trim().toLowerCase());
  const hasHeader = !rows[0].some((c) => c.includes("@"));
  if (!hasHeader) {
    // A bare list of addresses (or "Name, email").
    return rows.map((r) => {
      const email = r.find((c) => c.includes("@")) ?? "";
      const name = r.filter((c) => !c.includes("@")).join(" ").trim();
      const [first, ...rest] = name.split(/\s+/);
      return { email, first_name: first ?? "", last_name: rest.join(" "), company: "", tags: [] };
    });
  }
  const find = (...names: string[]) => header.findIndex((h) => names.includes(h));
  const iEmail = find("email address", "email", "e-mail", "emailaddress", "email_address");
  const iFirst = find("first name", "first_name", "firstname", "first");
  const iLast = find("last name", "last_name", "lastname", "last");
  const iName = find("name", "full name", "contact");
  const iCompany = find("company", "company name", "organization", "business", "customer");
  const iTags = find("tags", "tag");
  if (iEmail < 0) return [];
  return rows.slice(1).map((r) => {
    let first = iFirst >= 0 ? (r[iFirst] ?? "").trim() : "";
    let last = iLast >= 0 ? (r[iLast] ?? "").trim() : "";
    if (!first && !last && iName >= 0) {
      const [f, ...rest] = (r[iName] ?? "").trim().split(/\s+/);
      first = f ?? "";
      last = rest.join(" ");
    }
    return {
      email: (r[iEmail] ?? "").trim(),
      first_name: first,
      last_name: last,
      company: iCompany >= 0 ? (r[iCompany] ?? "").trim() : "",
      tags: iTags >= 0 ? (r[iTags] ?? "").split(/[,;]/).map((t) => t.replace(/["']/g, "").trim()).filter(Boolean) : [],
    };
  });
}

function csvCell(v: string): string {
  return /[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
}

export default function AudienceClient({ contacts }: { contacts: Contact[] }) {
  const router = useRouter();
  const confirm = useConfirm();
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ kind: "ok" | "err"; text: string } | null>(null);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | Contact["status"]>("all");
  const [tagFilter, setTagFilter] = useState("");
  const [page, setPage] = useState(0);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [showImport, setShowImport] = useState(false);
  const [showAdd, setShowAdd] = useState(false);
  const [importText, setImportText] = useState("");
  const [importStatus, setImportStatus] = useState<"subscribed" | "unsubscribed" | "bounced">("subscribed");
  const [importTags, setImportTags] = useState("");
  const [add, setAdd] = useState({ email: "", first_name: "", last_name: "", company: "", tags: "" });
  const [bulkTag, setBulkTag] = useState("");
  const [editing, setEditing] = useState<string | null>(null);
  const [edit, setEdit] = useState({ first_name: "", last_name: "", company: "", tags: "" });
  const fileRef = useRef<HTMLInputElement>(null);

  const counts = useMemo(() => {
    const c = { subscribed: 0, unsubscribed: 0, bounced: 0, complained: 0 };
    for (const x of contacts) c[x.status]++;
    return c;
  }, [contacts]);

  const allTags = useMemo(() => {
    const m = new Map<string, number>();
    for (const c of contacts) for (const t of c.tags) m.set(t, (m.get(t) ?? 0) + 1);
    return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  }, [contacts]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return contacts.filter((c) => {
      if (statusFilter !== "all" && c.status !== statusFilter) return false;
      if (tagFilter && !c.tags.includes(tagFilter)) return false;
      if (!q) return true;
      return `${c.email} ${c.first_name} ${c.last_name} ${c.company}`.toLowerCase().includes(q);
    });
  }, [contacts, search, statusFilter, tagFilter]);

  const pages = Math.max(1, Math.ceil(filtered.length / PAGE));
  const shown = filtered.slice(page * PAGE, page * PAGE + PAGE);

  async function run(fn: () => Promise<{ error: string } | { ok: true; message?: string }>, okText?: string) {
    setBusy(true);
    setNotice(null);
    const r = await fn();
    setBusy(false);
    if ("error" in r) setNotice({ kind: "err", text: r.error });
    else {
      if (okText ?? r.message) setNotice({ kind: "ok", text: (okText ?? r.message)! });
      router.refresh();
    }
  }

  async function doImport(text: string) {
    const rows = toImportRows(text);
    if (rows.length === 0) {
      setNotice({ kind: "err", text: "Didn't find any email addresses. The file needs an \"Email Address\" column, or just one address per line." });
      return;
    }
    setBusy(true);
    setNotice(null);
    let added = 0;
    let updated = 0;
    let invalid = 0;
    const tags = importTags.split(",");
    for (let i = 0; i < rows.length; i += 400) {
      const r = await importContacts(rows.slice(i, i + 400), importStatus, tags, "import");
      if ("error" in r) {
        setBusy(false);
        setNotice({ kind: "err", text: `${r.error} (${added} added before the error)` });
        router.refresh();
        return;
      }
      added += r.added ?? 0;
      updated += r.updated ?? 0;
      invalid += r.invalid ?? 0;
    }
    setBusy(false);
    setNotice({ kind: "ok", text: `${added} added, ${updated} already on the list${invalid ? `, ${invalid} skipped (not a valid email)` : ""}.` });
    setImportText("");
    router.refresh();
  }

  async function onFile(file: File) {
    await doImport(await file.text());
    if (fileRef.current) fileRef.current.value = "";
  }

  function exportCsv() {
    const lines = [["Email Address", "First Name", "Last Name", "Company", "Tags", "Status"].join(",")];
    for (const c of filtered) lines.push([c.email, c.first_name, c.last_name, c.company, c.tags.join(";"), c.status].map(csvCell).join(","));
    const url = URL.createObjectURL(new Blob([lines.join("\n")], { type: "text/csv" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = "hops-audience.csv";
    a.click();
    URL.revokeObjectURL(url);
  }

  function toggle(id: string) {
    setSelected((cur) => {
      const n = new Set(cur);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  }

  const ids = [...selected];

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-bold">Audience</h1>
        <p className="text-sm text-black/60 dark:text-white/60">
          <b>{counts.subscribed.toLocaleString()}</b> subscribed · {counts.unsubscribed.toLocaleString()} unsubscribed · {counts.bounced.toLocaleString()} bounced · {counts.complained.toLocaleString()} marked as spam. Only subscribed people are ever emailed.
        </p>
      </div>

      {notice && <p className={`rounded px-3 py-2 text-sm ${notice.kind === "ok" ? "bg-green-100 text-green-800" : "bg-red-100 text-red-700"}`}>{notice.text}</p>}

      <div className="flex flex-wrap items-center gap-2">
        <button className={primary} onClick={() => setShowImport((v) => !v)}>
          Import from Mailchimp / CSV
        </button>
        <button className={secondary} onClick={() => setShowAdd((v) => !v)}>
          Add one person
        </button>
        <button className={secondary} onClick={exportCsv}>
          Export {filtered.length.toLocaleString()} to CSV
        </button>
      </div>

      {showImport && (
        <section className="space-y-3 rounded-lg border border-black/10 p-4 dark:border-white/10">
          <p className="text-sm">
            In Mailchimp: <b>Audience → All contacts → Export Audience</b>. The download has separate files for subscribed, unsubscribed and cleaned contacts - import each one here with the matching choice below, so nobody who opted out is ever mailed.
          </p>
          <div className="flex flex-wrap items-end gap-3">
            <label className="block text-sm font-medium">
              These people are
              <select className={`${input} mt-1 block`} value={importStatus} onChange={(e) => setImportStatus(e.target.value as typeof importStatus)}>
                <option value="subscribed">Subscribed</option>
                <option value="unsubscribed">Unsubscribed</option>
                <option value="bounced">Cleaned / bounced</option>
              </select>
            </label>
            <label className="block text-sm font-medium">
              Tag them (optional, comma separated)
              <input className={`${input} mt-1 block w-64`} value={importTags} onChange={(e) => setImportTags(e.target.value)} placeholder="Price sheet, Texas" />
            </label>
            <input ref={fileRef} type="file" accept=".csv,.txt,text/csv" className="hidden" onChange={(e) => e.target.files?.[0] && onFile(e.target.files[0])} />
            <button className={primary} disabled={busy} onClick={() => fileRef.current?.click()}>
              {busy ? "Importing..." : "Choose CSV file"}
            </button>
          </div>
          <div>
            <p className="text-xs text-black/60 dark:text-white/60">Or paste addresses (one per line, or a CSV with an &quot;Email Address&quot; column):</p>
            <textarea className={`${input} mt-1 min-h-24 w-full font-mono text-xs`} value={importText} onChange={(e) => setImportText(e.target.value)} />
            <button className={`${secondary} mt-2`} disabled={busy || !importText.trim()} onClick={() => doImport(importText)}>
              Import pasted list
            </button>
          </div>
        </section>
      )}

      {showAdd && (
        <section className="flex flex-wrap items-end gap-2 rounded-lg border border-black/10 p-4 dark:border-white/10">
          {(["email", "first_name", "last_name", "company", "tags"] as const).map((k) => (
            <label key={k} className="block text-xs font-semibold uppercase tracking-wide text-black/60 dark:text-white/60">
              {k === "email" ? "Email" : k === "first_name" ? "First name" : k === "last_name" ? "Last name" : k === "company" ? "Company" : "Tags"}
              <input className={`${input} mt-1 block w-44 normal-case`} value={add[k]} onChange={(e) => setAdd({ ...add, [k]: e.target.value })} />
            </label>
          ))}
          <button
            className={primary}
            disabled={busy || !add.email.trim()}
            onClick={() =>
              run(async () => {
                const r = await addContact(add);
                if ("ok" in r) setAdd({ email: "", first_name: "", last_name: "", company: "", tags: "" });
                return r;
              }, "Added.")
            }
          >
            Add
          </button>
        </section>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <input className={`${input} w-64`} placeholder="Search name, company or email" value={search} onChange={(e) => (setSearch(e.target.value), setPage(0))} />
        <select className={input} value={statusFilter} onChange={(e) => (setStatusFilter(e.target.value as typeof statusFilter), setPage(0))}>
          <option value="all">All statuses</option>
          <option value="subscribed">Subscribed</option>
          <option value="unsubscribed">Unsubscribed</option>
          <option value="bounced">Bounced</option>
          <option value="complained">Marked as spam</option>
        </select>
        <select className={input} value={tagFilter} onChange={(e) => (setTagFilter(e.target.value), setPage(0))}>
          <option value="">All tags</option>
          {allTags.map(([t, n]) => (
            <option key={t} value={t}>
              {t} ({n})
            </option>
          ))}
        </select>
        <span className="text-xs text-black/50 dark:text-white/50">{filtered.length.toLocaleString()} shown</span>
      </div>

      {ids.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 rounded bg-black/5 px-3 py-2 text-sm dark:bg-white/10">
          <b>{ids.length} selected</b>
          <input className={`${input} w-40`} placeholder="Tag name" value={bulkTag} onChange={(e) => setBulkTag(e.target.value)} />
          <button className={secondary} disabled={busy || !bulkTag.trim()} onClick={() => run(() => addTagToContacts(ids, bulkTag, false), "Tag added.")}>
            Add tag
          </button>
          <button className={secondary} disabled={busy || !bulkTag.trim()} onClick={() => run(() => addTagToContacts(ids, bulkTag, true), "Tag removed.")}>
            Remove tag
          </button>
          <button
            className="rounded border border-red-300 px-3 py-1.5 text-sm font-medium text-red-600 hover:bg-red-50"
            disabled={busy}
            onClick={async () => {
              if (!(await confirm(`Delete ${ids.length} ${ids.length === 1 ? "person" : "people"} from the audience? If they had unsubscribed, deleting them means they could be added back by a later import - unsubscribing is safer.`))) return;
              await run(() => deleteContacts(ids));
              setSelected(new Set());
            }}
          >
            Delete
          </button>
          <button className="ml-auto text-xs underline" onClick={() => setSelected(new Set())}>
            Clear selection
          </button>
        </div>
      )}

      <section className="overflow-x-auto rounded-lg border border-black/10 dark:border-white/10">
        <table className="w-full text-sm">
          <thead className="bg-black/5 text-left text-xs uppercase tracking-wide text-black/60 dark:bg-white/10 dark:text-white/60">
            <tr>
              <th className="w-8 px-3 py-2">
                <input type="checkbox" checked={shown.length > 0 && shown.every((c) => selected.has(c.id))} onChange={(e) => setSelected(e.target.checked ? new Set([...selected, ...shown.map((c) => c.id)]) : new Set([...selected].filter((id) => !shown.some((c) => c.id === id))))} />
              </th>
              <th className="px-3 py-2">Email</th>
              <th className="px-3 py-2">Name</th>
              <th className="px-3 py-2">Company</th>
              <th className="px-3 py-2">Tags</th>
              <th className="px-3 py-2">Status</th>
              <th className="px-3 py-2" />
            </tr>
          </thead>
          <tbody>
            {shown.length === 0 && (
              <tr>
                <td colSpan={7} className="px-3 py-6 text-center text-black/50 dark:text-white/50">
                  {contacts.length === 0 ? "No contacts yet - import your Mailchimp audience above." : "Nobody matches that."}
                </td>
              </tr>
            )}
            {shown.map((c) =>
              editing === c.id ? (
                <tr key={c.id} className="border-t border-black/10 bg-black/[0.03] dark:border-white/10">
                  <td />
                  <td className="px-3 py-2">{c.email}</td>
                  <td className="px-3 py-2">
                    <div className="flex gap-1">
                      <input className={`${input} w-24`} value={edit.first_name} onChange={(e) => setEdit({ ...edit, first_name: e.target.value })} placeholder="First" />
                      <input className={`${input} w-24`} value={edit.last_name} onChange={(e) => setEdit({ ...edit, last_name: e.target.value })} placeholder="Last" />
                    </div>
                  </td>
                  <td className="px-3 py-2">
                    <input className={`${input} w-36`} value={edit.company} onChange={(e) => setEdit({ ...edit, company: e.target.value })} />
                  </td>
                  <td className="px-3 py-2">
                    <input className={`${input} w-44`} value={edit.tags} onChange={(e) => setEdit({ ...edit, tags: e.target.value })} placeholder="comma separated" />
                  </td>
                  <td />
                  <td className="whitespace-nowrap px-3 py-2 text-right">
                    <button
                      className="text-xs font-semibold text-green-800 hover:underline"
                      disabled={busy}
                      onClick={async () => {
                        await run(() => updateContact(c.id, { first_name: edit.first_name, last_name: edit.last_name, company: edit.company, tags: edit.tags.split(",") }));
                        setEditing(null);
                      }}
                    >
                      Save
                    </button>
                    <button className="ml-3 text-xs hover:underline" onClick={() => setEditing(null)}>
                      Cancel
                    </button>
                  </td>
                </tr>
              ) : (
                <tr key={c.id} className="border-t border-black/10 dark:border-white/10">
                  <td className="px-3 py-2">
                    <input type="checkbox" checked={selected.has(c.id)} onChange={() => toggle(c.id)} />
                  </td>
                  <td className="px-3 py-2">{c.email}</td>
                  <td className="px-3 py-2">{`${c.first_name} ${c.last_name}`.trim() || <span className="text-black/30">-</span>}</td>
                  <td className="px-3 py-2">{c.company || <span className="text-black/30">-</span>}</td>
                  <td className="px-3 py-2">
                    <div className="flex flex-wrap gap-1">
                      {c.tags.map((t) => (
                        <span key={t} className="rounded bg-black/10 px-1.5 py-0.5 text-xs dark:bg-white/15">
                          {t}
                        </span>
                      ))}
                    </div>
                  </td>
                  <td className="px-3 py-2">
                    <span className={`rounded px-2 py-0.5 text-xs font-semibold capitalize ${STATUS_STYLE[c.status]}`}>{c.status === "complained" ? "spam" : c.status}</span>
                  </td>
                  <td className="whitespace-nowrap px-3 py-2 text-right">
                    <button
                      className="text-xs font-medium text-green-800 hover:underline dark:text-green-400"
                      onClick={() => {
                        setEditing(c.id);
                        setEdit({ first_name: c.first_name, last_name: c.last_name, company: c.company, tags: c.tags.join(", ") });
                      }}
                    >
                      Edit
                    </button>
                    {c.status === "subscribed" ? (
                      <button className="ml-3 text-xs font-medium text-amber-700 hover:underline" disabled={busy} onClick={() => run(() => setContactStatus(c.id, "unsubscribed"))}>
                        Unsubscribe
                      </button>
                    ) : (
                      <button
                        className="ml-3 text-xs font-medium text-amber-700 hover:underline"
                        disabled={busy}
                        onClick={async () => {
                          if (!(await confirm(`${c.email} is ${c.status === "unsubscribed" ? "unsubscribed" : c.status === "bounced" ? "a bounced address" : "marked as spam"}. Only re-subscribe someone who has asked to be back on the list. Continue?`))) return;
                          await run(() => setContactStatus(c.id, "subscribed"));
                        }}
                      >
                        Re-subscribe
                      </button>
                    )}
                  </td>
                </tr>
              ),
            )}
          </tbody>
        </table>
      </section>

      {pages > 1 && (
        <div className="flex items-center justify-center gap-3 text-sm">
          <button className={secondary} disabled={page === 0} onClick={() => setPage(page - 1)}>
            Previous
          </button>
          <span>
            Page {page + 1} of {pages}
          </span>
          <button className={secondary} disabled={page >= pages - 1} onClick={() => setPage(page + 1)}>
            Next
          </button>
        </div>
      )}
    </div>
  );
}
