"use client";

import { useEffect, useRef, useState } from "react";
import { type Cell, type CellStyle, type Cells, type Grid, htmlToGrid, key, parseTsv, pos, toHtml, toTsv } from "@/lib/workbook";

// widths / heights: only the columns and rows that were dragged to a size, by number
interface Sheet { name: string; cells: Cells; widths?: Record<number, number>; heights?: Record<number, number> }
interface Spot { r: number; c: number }
const STORE = "hops-workbook-v1";

const colName = (c: number): string => (c >= 26 ? colName(Math.floor(c / 26) - 1) : "") + String.fromCharCode(65 + (c % 26));
const inField = (t: EventTarget | null) => t instanceof HTMLElement && !!t.closest("input, textarea, select, [contenteditable=true]");

export default function WorkbookClient() {
  const [sheets, setSheets] = useState<Sheet[]>([{ name: "Sheet 1", cells: {} }]);
  const [active, setActive] = useState(0);
  const [loaded, setLoaded] = useState(false);
  const [sel, setSel] = useState<{ a: Spot; b: Spot }>({ a: { r: 0, c: 0 }, b: { r: 0, c: 0 } });
  const [edit, setEdit] = useState<string | null>(null); // the text being typed into the selected cell
  const [notice, setNotice] = useState("");
  const dragging = useRef(false);
  const undo = useRef<Cells[]>([]);
  const typing = useRef(false); // started by typing over a cell, so the arrows leave it (like Excel)

  const cells = sheets[active]?.cells ?? {};
  const top = Math.min(sel.a.r, sel.b.r), bottom = Math.max(sel.a.r, sel.b.r);
  const left = Math.min(sel.a.c, sel.b.c), right = Math.max(sel.a.c, sel.b.c);
  const used = Object.keys(cells).map(pos);
  const lastRow = Math.max(-1, ...used.map(([r]) => r));
  const lastCol = Math.max(-1, ...used.map(([, c]) => c));
  const rows = Math.max(40, lastRow + 11, sel.b.r + 2);
  const cols = Math.max(18, lastCol + 5, sel.b.c + 2);

  const widths = sheets[active]?.widths ?? {};
  const heights = sheets[active]?.heights ?? {};
  // A column nobody has sized fits its longest line.
  const longest: Record<number, number> = {};
  for (const [k, cell] of Object.entries(cells)) {
    const c = pos(k)[1];
    longest[c] = Math.max(longest[c] ?? 0, ...cell.v.split("\n").map((l) => l.length * (cell.s?.b ? 8.4 : 7.6) + 16));
  }
  const widthOf = (c: number) => widths[c] ?? Math.round(Math.min(420, Math.max(84, longest[c] ?? 0)));

  function setSize(axis: "widths" | "heights", i: number, size: number | undefined) {
    setSheets((all) => all.map((s, n) => {
      if (n !== active) return s;
      const next = { ...s[axis] };
      if (size === undefined) delete next[i];
      else next[i] = size;
      return { ...s, [axis]: next };
    }));
  }

  function startResize(e: React.MouseEvent, axis: "widths" | "heights", i: number) {
    e.preventDefault();
    e.stopPropagation();
    commit();
    const across = axis === "widths";
    const from = across ? e.clientX : e.clientY;
    const head = (e.currentTarget as HTMLElement).parentElement as HTMLElement;
    const start = across ? head.offsetWidth : head.offsetHeight;
    const move = (ev: MouseEvent) => setSize(axis, i, Math.max(across ? 30 : 18, Math.round(start + (across ? ev.clientX : ev.clientY) - from)));
    const up = () => {
      window.removeEventListener("mousemove", move);
      window.removeEventListener("mouseup", up);
    };
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", up);
  }

  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(STORE) ?? "null") as { sheets?: Sheet[]; active?: number } | null;
      if (saved?.sheets?.length) {
        setSheets(saved.sheets);
        setActive(Math.min(saved.active ?? 0, saved.sheets.length - 1));
      }
    } catch { /* start blank */ }
    setLoaded(true);
    const up = () => { dragging.current = false; };
    window.addEventListener("mouseup", up);
    return () => window.removeEventListener("mouseup", up);
  }, []);

  useEffect(() => {
    if (!loaded) return;
    try {
      localStorage.setItem(STORE, JSON.stringify({ sheets, active }));
    } catch {
      setNotice("Too big to save in this browser - it will be gone if you leave the page.");
    }
  }, [sheets, active, loaded]);

  function change(next: (c: Cells) => Cells) {
    undo.current = [...undo.current.slice(-49), cells];
    setSheets((all) => all.map((s, i) => (i === active ? { ...s, cells: next(s.cells) } : s)));
  }
  function undoLast() {
    const prev = undo.current.pop();
    if (prev) setSheets((all) => all.map((s, i) => (i === active ? { ...s, cells: prev } : s)));
  }

  const block = (r1: number, c1: number, r2: number, c2: number): Grid =>
    Array.from({ length: r2 - r1 + 1 }, (_, y) => Array.from({ length: c2 - c1 + 1 }, (_, x) => cells[key(r1 + y, c1 + x)] ?? null));

  function eachSelected(fn: (k: string, cell: Cell | undefined, all: Cells) => void) {
    change((old) => {
      const all = { ...old };
      for (let r = top; r <= bottom; r++) for (let c = left; c <= right; c++) fn(key(r, c), all[key(r, c)], all);
      return all;
    });
  }
  const clearSelected = () => eachSelected((k, _cell, all) => { delete all[k]; });

  function put(grid: Grid) {
    if (!grid.length) return;
    // one copied cell fills the whole selection, like Excel
    const fill = grid.length === 1 && grid[0].length === 1;
    const h = fill ? bottom - top + 1 : grid.length;
    const w = fill ? right - left + 1 : Math.max(...grid.map((r) => r.length));
    change((old) => {
      const all = { ...old };
      for (let y = 0; y < h; y++)
        for (let x = 0; x < w; x++) {
          const cell = fill ? grid[0][0] : grid[y][x];
          if (cell) all[key(top + y, left + x)] = cell;
          else delete all[key(top + y, left + x)];
        }
      return all;
    });
    setSel({ a: { r: top, c: left }, b: { r: top + h - 1, c: left + w - 1 } });
  }

  function commit(move?: [number, number]) {
    if (edit !== null) {
      const k = key(sel.a.r, sel.a.c);
      if (edit !== (cells[k]?.v ?? "")) {
        change((old) => {
          const all = { ...old };
          if (edit || all[k]?.s) all[k] = { ...all[k], v: edit };
          else delete all[k];
          return all;
        });
      }
      setEdit(null);
    }
    if (move) go(sel.a.r + move[0], sel.a.c + move[1]);
  }

  function go(r: number, c: number, extend = false) {
    const to = { r: Math.max(0, r), c: Math.max(0, c) };
    setSel((s) => (extend ? { a: s.a, b: to } : { a: to, b: to }));
    document.getElementById(`wb-${to.r}-${to.c}`)?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }

  // Keyboard and clipboard work anywhere on the page, except while typing in a box.
  useEffect(() => {
    function onPaste(e: ClipboardEvent) {
      if (inField(e.target) || !e.clipboardData) return;
      e.preventDefault();
      const html = e.clipboardData.getData("text/html");
      const text = e.clipboardData.getData("text/plain");
      void htmlToGrid(html).then((g) => {
        const grid = g ?? parseTsv(text);
        if (!grid.length) return setNotice("Nothing to paste - copy a table, cells or text first.");
        setNotice("");
        put(grid);
      });
    }
    function onCopy(e: ClipboardEvent) {
      if (inField(e.target) || !e.clipboardData) return;
      e.preventDefault();
      const g = block(top, left, bottom, right);
      e.clipboardData.setData("text/plain", toTsv(g));
      e.clipboardData.setData("text/html", toHtml(g));
      if (e.type === "cut") clearSelected();
    }
    function onKey(e: KeyboardEvent) {
      if (inField(e.target)) return;
      const mod = e.ctrlKey || e.metaKey;
      const at = e.shiftKey ? sel.b : sel.a;
      const arrows: Record<string, [number, number]> = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] };
      if (mod && e.key.toLowerCase() === "z") { e.preventDefault(); undoLast(); }
      else if (mod && e.key.toLowerCase() === "a") { e.preventDefault(); setSel({ a: { r: 0, c: 0 }, b: { r: Math.max(0, lastRow), c: Math.max(0, lastCol) } }); }
      else if (mod && e.key.toLowerCase() === "b") { e.preventDefault(); style("b"); }
      else if (mod || e.altKey) return;
      else if (arrows[e.key]) { e.preventDefault(); go(at.r + arrows[e.key][0], at.c + arrows[e.key][1], e.shiftKey); }
      else if (e.key === "Tab") { e.preventDefault(); go(sel.a.r, sel.a.c + (e.shiftKey ? -1 : 1)); }
      else if (e.key === "Delete" || e.key === "Backspace") { e.preventDefault(); clearSelected(); }
      else if (e.key === "Enter" || e.key === "F2") { e.preventDefault(); typing.current = false; setEdit(cells[key(sel.a.r, sel.a.c)]?.v ?? ""); setSel({ a: sel.a, b: sel.a }); }
      else if (e.key.length === 1) { e.preventDefault(); typing.current = true; setEdit(e.key); setSel({ a: sel.a, b: sel.a }); }
    }
    document.addEventListener("paste", onPaste);
    document.addEventListener("copy", onCopy);
    document.addEventListener("cut", onCopy);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("paste", onPaste);
      document.removeEventListener("copy", onCopy);
      document.removeEventListener("cut", onCopy);
      document.removeEventListener("keydown", onKey);
    };
  });

  function style(prop: "b" | "i" | "bg", value?: string) {
    const on = prop !== "bg" && !cells[key(sel.a.r, sel.a.c)]?.s?.[prop];
    eachSelected((k, cell, all) => {
      const s: CellStyle = { ...cell?.s };
      if (prop === "bg") {
        if (value) s.bg = value;
        else delete s.bg;
      } else s[prop] = on;
      if (cell?.v || s.bg) all[k] = { v: cell?.v ?? "", s };
      else delete all[k];
    });
  }

  // Insert or delete the selected rows / columns: everything after them moves.
  function shift(axis: 0 | 1, insert: boolean) {
    const from = axis === 0 ? top : left;
    const count = (axis === 0 ? bottom - top : right - left) + 1;
    change((old) => {
      const all: Cells = {};
      for (const [k, cell] of Object.entries(old)) {
        const p = pos(k);
        if (p[axis] >= from) {
          if (!insert && p[axis] < from + count) continue;
          p[axis] += insert ? count : -count;
        }
        all[key(p[0], p[1])] = cell;
      }
      return all;
    });
    const which = axis === 0 ? "heights" : "widths";
    setSheets((all) => all.map((s, n) => {
      if (n !== active) return s;
      const next: Record<number, number> = {};
      for (const [k, size] of Object.entries(s[which] ?? {})) {
        const i = Number(k);
        if (!insert && i >= from && i < from + count) continue;
        next[i >= from ? i + (insert ? count : -count) : i] = size;
      }
      return { ...s, [which]: next };
    }));
  }

  async function copyAll() {
    if (lastRow < 0) return setNotice("The sheet is empty.");
    const g = block(0, 0, lastRow, lastCol);
    try {
      await navigator.clipboard.write([new ClipboardItem({
        "text/plain": new Blob([toTsv(g)], { type: "text/plain" }),
        "text/html": new Blob([toHtml(g)], { type: "text/html" }),
      })]);
      setNotice("Copied - paste it into an email or Excel.");
    } catch {
      setNotice("Couldn't copy. Select the cells and press Ctrl+C.");
    }
  }

  function switchTo(i: number) {
    commit();
    undo.current = [];
    setActive(i);
    setSel({ a: { r: 0, c: 0 }, b: { r: 0, c: 0 } });
  }
  function addSheet() {
    let n = sheets.length + 1;
    while (sheets.some((s) => s.name === `Sheet ${n}`)) n++;
    setSheets([...sheets, { name: `Sheet ${n}`, cells: {} }]);
    switchTo(sheets.length);
  }
  function removeSheet() {
    if (!confirm(`Delete ${sheets[active].name} and everything on it?`)) return;
    const rest = sheets.filter((_, i) => i !== active);
    setSheets(rest.length ? rest : [{ name: "Sheet 1", cells: {} }]);
    switchTo(0);
  }

  const btn = "rounded-md border border-gray-300 px-2.5 py-1 text-sm hover:bg-gray-500/10";
  const keep = (e: React.MouseEvent) => e.preventDefault(); // a toolbar click must not take the selection away

  return (
    <div className="flex h-[calc(100vh-7rem)] flex-col gap-2 p-3">
      <div className="flex flex-wrap items-center gap-1.5" onMouseDown={keep}>
        <h1 className="mr-3 text-xl font-semibold">Workbook</h1>
        <button type="button" className={`${btn} font-bold`} onClick={() => style("b")}>B</button>
        <button type="button" className={`${btn} italic`} onClick={() => style("i")}>I</button>
        {["#fff200", "#a9d08e", "#9bc2e6", "#ff9999"].map((color) => (
          <button key={color} type="button" title="Highlight" className="h-6 w-6 rounded border border-gray-400" style={{ background: color }} onClick={() => style("bg", color)} />
        ))}
        <button type="button" className={btn} onClick={() => style("bg")}>No fill</button>
        <button type="button" className={btn} onClick={() => shift(0, true)}>+ Row</button>
        <button type="button" className={btn} onClick={() => shift(1, true)}>+ Column</button>
        <button type="button" className={btn} onClick={() => shift(0, false)}>Delete row</button>
        <button type="button" className={btn} onClick={() => shift(1, false)}>Delete column</button>
        <button type="button" className={btn} onClick={undoLast}>Undo</button>
        <button type="button" className={btn} onClick={() => change(() => ({}))}>Clear sheet</button>
        <button type="button" className={btn} onClick={() => void copyAll()}>Copy all</button>
      </div>
      <p className="text-xs text-gray-500">
        {notice || "Click any cell and press Ctrl+V. Type to replace, double-click to edit. Saved on this computer only."}
      </p>

      <div className="min-h-0 flex-1 overflow-auto rounded-md border border-gray-300" style={{ background: "#fff" }}>
        <table
          className="select-none border-collapse text-sm"
          style={{ color: "#111", tableLayout: "fixed", width: 44 + Array.from({ length: cols }, (_, i) => widthOf(i)).reduce((a, b) => a + b, 0) }}
        >
          <colgroup>
            <col style={{ width: 44 }} />
            {Array.from({ length: cols }, (_, c) => <col key={c} style={{ width: widthOf(c) }} />)}
          </colgroup>
          <thead>
            <tr>
              <th className="sticky left-0 top-0 z-20" style={{ background: "#e5e7eb", border: "1px solid #d1d5db" }} />
              {Array.from({ length: cols }, (_, c) => (
                <th key={c} className="sticky top-0 z-10 px-2 text-xs font-medium" style={{ background: c >= left && c <= right ? "#cbd5e1" : "#e5e7eb", border: "1px solid #d1d5db" }}>
                  {colName(c)}
                  <span
                    title="Drag to resize, double-click to fit"
                    className="absolute right-0 top-0 h-full w-1.5 cursor-col-resize hover:bg-blue-500"
                    onMouseDown={(e) => startResize(e, "widths", c)}
                    onDoubleClick={() => setSize("widths", c, undefined)}
                  />
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {Array.from({ length: rows }, (_, r) => (
              <tr key={r}>
                <th className="sticky left-0 z-10 px-2 text-xs font-medium" style={{ background: r >= top && r <= bottom ? "#cbd5e1" : "#e5e7eb", border: "1px solid #d1d5db", height: heights[r] }}>
                  {r + 1}
                  <span
                    title="Drag to resize, double-click to fit"
                    className="absolute bottom-0 left-0 h-1.5 w-full cursor-row-resize hover:bg-blue-500"
                    onMouseDown={(e) => startResize(e, "heights", r)}
                    onDoubleClick={() => setSize("heights", r, undefined)}
                  />
                </th>
                {Array.from({ length: cols }, (_, c) => {
                  const cell = cells[key(r, c)];
                  const picked = r >= top && r <= bottom && c >= left && c <= right;
                  const cursor = r === sel.a.r && c === sel.a.c;
                  return (
                    <td
                      key={c}
                      id={`wb-${r}-${c}`}
                      className="relative h-6 whitespace-pre p-0 align-middle"
                      style={{
                        border: "1px solid #d1d5db",
                        background: cell?.s?.bg ?? (picked && !cursor ? "#dbeafe" : "#fff"),
                        color: cell?.s?.fg,
                        fontWeight: cell?.s?.b ? 700 : undefined,
                        fontStyle: cell?.s?.i ? "italic" : undefined,
                        textAlign: cell?.s?.a,
                        outline: cursor ? "2px solid #2563eb" : picked && cell?.s?.bg ? "1px solid #2563eb" : undefined,
                        outlineOffset: -2,
                        scrollMarginTop: 26,
                        scrollMarginLeft: 46,
                      }}
                      onMouseDown={(e) => {
                        if (inField(e.target)) return;
                        e.preventDefault();
                        (document.activeElement as HTMLElement | null)?.blur();
                        commit();
                        dragging.current = true;
                        go(r, c, e.shiftKey);
                      }}
                      onMouseEnter={() => { if (dragging.current) setSel((s) => ({ a: s.a, b: { r, c } })); }}
                      onDoubleClick={() => { typing.current = false; setEdit(cell?.v ?? ""); }}
                    >
                      <div className="overflow-hidden px-1.5" style={heights[r] ? { height: heights[r] - 1 } : undefined}>{cell?.v}</div>
                      {cursor && edit !== null && (
                        <input
                          autoFocus
                          aria-label={`${colName(c)}${r + 1}`}
                          value={edit}
                          onChange={(e) => setEdit(e.target.value)}
                          onBlur={() => commit()}
                          onKeyDown={(e) => {
                            e.stopPropagation();
                            if (e.key === "Enter") { e.preventDefault(); commit([1, 0]); }
                            else if (e.key === "Tab") { e.preventDefault(); commit([0, e.shiftKey ? -1 : 1]); }
                            else if (e.key === "Escape") setEdit(null);
                            else if (typing.current && e.key.startsWith("Arrow")) {
                              e.preventDefault();
                              commit(e.key === "ArrowUp" ? [-1, 0] : e.key === "ArrowDown" ? [1, 0] : e.key === "ArrowLeft" ? [0, -1] : [0, 1]);
                            }
                          }}
                          className="absolute left-0 top-0 z-10 h-full min-w-full px-1.5 outline outline-2 outline-blue-600"
                          style={{ background: "#fff", color: "#111", width: `${Math.max(8, edit.length + 2)}ch` }}
                        />
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        {sheets.map((s, i) => (
          <button
            key={s.name}
            type="button"
            className={`${btn} ${i === active ? "bg-gray-500/20 font-semibold" : ""}`}
            onClick={() => switchTo(i)}
            onDoubleClick={() => {
              const name = prompt("Sheet name", s.name)?.trim();
              if (name && !sheets.some((x) => x.name === name)) setSheets(sheets.map((x, j) => (j === i ? { ...x, name } : x)));
            }}
          >
            {s.name}
          </button>
        ))}
        <button type="button" className={btn} onClick={addSheet}>+ Sheet</button>
        <button type="button" className={`${btn} ml-auto`} onClick={removeSheet}>Delete sheet</button>
      </div>
    </div>
  );
}
