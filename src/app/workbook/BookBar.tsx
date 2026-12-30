"use client";

import { useState } from "react";
import { listTeam } from "./actions";
import type { Books } from "./useBooks";

const btn = "rounded-md border border-gray-300 px-2.5 py-1 text-sm hover:bg-gray-500/10";
const short = (email: string | null) => (email ?? "").split("@")[0];

// The row above the sheet: which workbook, save it, share it.
export default function BookBar({ books, userId }: { books: Books; userId: string }) {
  const { openId, status } = books;
  const book = books.books.find((b) => b.id === openId);
  const mine = book?.owner_id === userId;
  const [team, setTeam] = useState<{ id: string; email: string }[] | null>(null);
  const [sharing, setSharing] = useState(false);
  // a box on the page rather than a browser popup, which freezes the screen while it waits
  const [naming, setNaming] = useState<{ what: "save" | "new" | "rename"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  async function done(e: React.FormEvent) {
    e.preventDefault();
    const name = naming?.text.trim();
    if (!naming || !name || busy) return;
    setBusy(true);
    if (naming.what === "rename" && book) await books.update(book.id, { name });
    else await books.create(name, naming.what === "new" ? [{ id: "s1", name: "Sheet 1", cells: {} }] : books.sheets);
    setBusy(false);
    setNaming(null);
  }

  async function share() {
    setSharing(!sharing);
    if (!team) setTeam(await listTeam());
  }

  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <select
        aria-label="Workbook"
        className="rounded-md border border-gray-300 bg-transparent px-2 py-1 text-sm font-semibold"
        value={openId ?? ""}
        onFocus={() => void books.refresh()}
        onChange={(e) => { setSharing(false); setNaming(null); void books.open(e.target.value || null); }}
      >
        <option value="">My draft (not saved)</option>
        {books.books.map((b) => (
          <option key={b.id} value={b.id}>{b.owner_id === userId ? b.name : `${b.name} (${short(b.owner_email)}'s)`}</option>
        ))}
      </select>
      {naming ? (
        <form onSubmit={(e) => void done(e)} className="flex items-center gap-1.5">
          <input
            autoFocus
            aria-label="Workbook name"
            placeholder="Workbook name"
            maxLength={80}
            value={naming.text}
            onChange={(e) => setNaming({ ...naming, text: e.target.value })}
            onKeyDown={(e) => { if (e.key === "Escape") setNaming(null); }}
            className="rounded-md border border-gray-300 bg-transparent px-2 py-1 text-sm"
          />
          <button type="submit" className={btn} disabled={busy || !naming.text.trim()}>
            {busy ? "Saving…" : naming.what === "rename" ? "Rename" : naming.what === "new" ? "Create" : "Save"}
          </button>
          <button type="button" className={btn} onClick={() => setNaming(null)}>Cancel</button>
        </form>
      ) : (
        <>
          <button type="button" className={btn} onClick={() => setNaming({ what: "save", text: "" })}>
            {openId ? "Save a copy" : "Save"}
          </button>
          <button type="button" className={btn} onClick={() => setNaming({ what: "new", text: "" })}>+ New</button>
        </>
      )}
      {book && mine && (
        <>
          <span className="relative">
            <button type="button" className={btn} onClick={() => void share()}>
              Share{book.member_ids.length ? ` (${book.member_ids.length})` : ""}
            </button>
            {sharing && (
              <div className="absolute left-0 top-full z-30 mt-1 max-h-72 w-72 overflow-auto rounded-md border border-gray-300 p-2 text-sm shadow-lg" style={{ background: "#fff", color: "#111" }}>
                <p className="mb-1 text-xs" style={{ color: "#555" }}>Checked people can open and edit it.</p>
                {!team && <p>Loading…</p>}
                {team?.map((p) => (
                  <label key={p.id} className="flex items-center gap-2 py-0.5">
                    <input
                      type="checkbox"
                      checked={book.member_ids.includes(p.id)}
                      onChange={(e) => void books.update(book.id, { member_ids: e.target.checked ? [...book.member_ids, p.id] : book.member_ids.filter((x) => x !== p.id) })}
                    />
                    {p.email}
                  </label>
                ))}
              </div>
            )}
          </span>
          <button type="button" className={btn} onClick={() => setNaming({ what: "rename", text: book.name })}>Rename</button>
          <button type="button" className={btn} onClick={() => { if (confirm(`Delete "${book.name}" for everyone it is shared with?`)) void books.remove(book.id); }}>Delete workbook</button>
        </>
      )}
      <span className="ml-1 text-xs text-gray-500">{status}</span>
    </div>
  );
}
