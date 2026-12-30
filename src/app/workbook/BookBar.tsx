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
  const ask = (text: string, start = "") => prompt(text, start)?.trim();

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
        onChange={(e) => { setSharing(false); void books.open(e.target.value || null); }}
      >
        <option value="">My draft (not saved)</option>
        {books.books.map((b) => (
          <option key={b.id} value={b.id}>{b.owner_id === userId ? b.name : `${b.name} (${short(b.owner_email)}'s)`}</option>
        ))}
      </select>
      <button type="button" className={btn} onClick={() => { const n = ask("Name this workbook"); if (n) void books.create(n, books.sheets); }}>
        {openId ? "Save a copy" : "Save"}
      </button>
      <button type="button" className={btn} onClick={() => { const n = ask("Name the new workbook"); if (n) void books.create(n, [{ id: "s1", name: "Sheet 1", cells: {} }]); }}>
        + New
      </button>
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
          <button type="button" className={btn} onClick={() => { const n = ask("Rename workbook", book.name); if (n) void books.update(book.id, { name: n }); }}>Rename</button>
          <button type="button" className={btn} onClick={() => { if (confirm(`Delete "${book.name}" for everyone it is shared with?`)) void books.remove(book.id); }}>Delete workbook</button>
        </>
      )}
      <span className="ml-1 text-xs text-gray-500">{status}</span>
    </div>
  );
}
