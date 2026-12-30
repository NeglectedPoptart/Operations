"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { type Sheet, mergeSheets, same, withIds } from "@/lib/workbook";

export interface Book {
  id: string; name: string; owner_id: string; owner_email: string | null; member_ids: string[];
  version: number; updated_at: string; updated_by_email: string | null;
}
const COLS = "id, name, owner_id, owner_email, member_ids, version, updated_at, updated_by_email";
const DRAFT = "hops-workbook-v1"; // the unsaved sheet, kept in this browser
const OPEN = "hops-workbook-open";
const blank = (): Sheet[] => [{ id: "s1", name: "Sheet 1", cells: {} }];

interface Args {
  userId: string;
  userEmail: string;
  sheets: Sheet[];
  setSheets: React.Dispatch<React.SetStateAction<Sheet[]>>;
  active: number;
  setActive: (i: number) => void;
  setNotice: (text: string) => void;
  onSwitch: () => void;
}

// Which workbook is open, and keeping it in step with the database.
export function useBooks({ userId, userEmail, sheets, setSheets, active, setActive, setNotice, onSwitch }: Args) {
  const [supabase] = useState(createClient);
  const [books, setBooks] = useState<Book[]>([]);
  const [openId, setOpenId] = useState<string | null>(null); // null = the draft
  const [loaded, setLoaded] = useState(false);
  const [status, setStatus] = useState("");

  const now = useRef(sheets);
  now.current = sheets;
  const link = useRef<{ id: string; base: Sheet[]; version: number } | null>(null); // what the database last had
  const running = useRef<Promise<void> | null>(null);

  const refresh = useCallback(async () => {
    const { data, error } = await supabase.from("workbooks").select(COLS).order("name");
    if (!error) setBooks((data ?? []) as Book[]);
  }, [supabase]);

  function showDraft() {
    link.current = null;
    let draft = blank(), at = 0;
    try {
      const saved = JSON.parse(localStorage.getItem(DRAFT) ?? "null") as { sheets?: Sheet[]; active?: number } | null;
      if (saved?.sheets?.length) {
        draft = withIds(saved.sheets);
        at = Math.min(saved.active ?? 0, draft.length - 1);
      }
      localStorage.removeItem(OPEN);
    } catch { /* start blank */ }
    setOpenId(null);
    setStatus("");
    now.current = draft;
    setSheets(draft);
    setActive(at);
  }

  // Send my changes and bring in everybody else's.
  async function syncOnce() {
    const at = link.current;
    if (!at) return;
    const mine = now.current;
    const dirty = !same(mine, at.base);
    const head = await supabase.from("workbooks").select("version").eq("id", at.id).maybeSingle();
    if (link.current !== at) return;
    if (head.error) return setStatus("Not saved - no connection. Trying again…");
    if (!head.data) {
      showDraft();
      return setNotice("That workbook was deleted or is no longer shared with you.");
    }
    if (!dirty && head.data.version === at.version) return;

    const row = await supabase.from("workbooks").select("data, version").eq("id", at.id).single();
    if (link.current !== at || row.error) return;
    const theirs = withIds((row.data.data as { sheets: Sheet[] }).sheets);
    let merged = mergeSheets(at.base, mine, theirs);
    let version = row.data.version as number;
    if (!same(merged, theirs)) {
      setStatus("Saving…");
      const save = await supabase
        .from("workbooks")
        .update({ data: { sheets: merged }, version: version + 1, updated_at: new Date().toISOString(), updated_by_email: userEmail })
        .eq("id", at.id)
        .eq("version", version) // somebody saved in between: go round again
        .select("version");
      if (link.current !== at) return;
      if (save.error) return setStatus(`Not saved: ${save.error.message}`);
      if (!save.data.length) return;
      version += 1;
    } else merged = theirs;
    link.current = { id: at.id, base: merged, version };
    setStatus("Saved");
    // keep anything typed while this was on its way
    setSheets((cur) => {
      const next = mergeSheets(mine, cur, merged);
      return same(next, cur) ? cur : next;
    });
  }
  function sync(): Promise<void> {
    running.current ??= syncOnce().finally(() => { running.current = null; });
    return running.current;
  }
  const syncRef = useRef(sync);
  syncRef.current = sync;

  async function open(id: string | null) {
    if (link.current) await sync();
    if (!id) { onSwitch(); return showDraft(); }
    const { data, error } = await supabase.from("workbooks").select("data, version").eq("id", id).maybeSingle();
    if (error || !data) return setNotice("Couldn't open that workbook.");
    const found = withIds((data.data as { sheets: Sheet[] }).sheets);
    const list = found.length ? found : blank();
    onSwitch();
    link.current = { id, base: list, version: data.version };
    setOpenId(id);
    now.current = list;
    setSheets(list);
    setActive(0);
    setStatus("Saved");
    setNotice("");
    try { localStorage.setItem(OPEN, id); } catch { /* opens the draft next time */ }
  }

  async function create(name: string, content: Sheet[]) {
    const { data, error } = await supabase
      .from("workbooks")
      .insert({ name, data: { sheets: content }, owner_id: userId, owner_email: userEmail, updated_by_email: userEmail })
      .select("id")
      .single();
    if (error) return setNotice(`Couldn't save: ${error.message}`);
    await refresh();
    await open(data.id);
  }

  async function update(id: string, patch: { name?: string; member_ids?: string[] }) {
    const { error } = await supabase.from("workbooks").update(patch).eq("id", id);
    if (error) setNotice(`Couldn't change it: ${error.message}`);
    await refresh();
  }

  async function remove(id: string) {
    const { error } = await supabase.from("workbooks").delete().eq("id", id);
    if (error) return setNotice(`Couldn't delete: ${error.message}`);
    onSwitch();
    showDraft();
    await refresh();
  }

  useEffect(() => {
    let last: string | null = null;
    try { last = localStorage.getItem(OPEN); } catch { /* draft */ }
    showDraft();
    setLoaded(true);
    void (async () => {
      await refresh();
      if (last) await open(last);
    })();
    const poll = setInterval(() => { if (!document.hidden) void syncRef.current(); }, 4000);
    const lists = setInterval(() => { if (!document.hidden) void refresh(); }, 30000);
    return () => {
      clearInterval(poll);
      clearInterval(lists);
      void syncRef.current(); // leaving the page: send what is left
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Closing the tab before a change has gone out asks first.
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => {
      if (link.current && !same(now.current, link.current.base)) e.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, []);

  // Save a second after the last change.
  useEffect(() => {
    if (!loaded) return;
    if (!link.current) {
      try {
        localStorage.setItem(DRAFT, JSON.stringify({ sheets, active }));
      } catch {
        setNotice("Too big to keep in this browser - press Save.");
      }
      return;
    }
    if (same(sheets, link.current.base)) return;
    setStatus("Saving…");
    const soon = setTimeout(() => void syncRef.current(), 1000);
    return () => clearTimeout(soon);
  }, [sheets, active, loaded, setNotice]);

  return { books, openId, status, loaded, sheets, open, create, update, remove, refresh };
}
export type Books = ReturnType<typeof useBooks>;
