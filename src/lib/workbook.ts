// The blank workbook (/workbook): turning a clipboard from Excel or an email into cells, and cells back into a clipboard.

export interface CellStyle {
  b?: boolean;
  i?: boolean;
  bg?: string;
  fg?: string;
  a?: "left" | "center" | "right";
}
export interface Cell {
  v: string;
  s?: CellStyle;
}
export type Cells = Record<string, Cell>; // "row,col"
export type Grid = (Cell | null)[][];

export const key = (r: number, c: number) => `${r},${c}`;
export const pos = (k: string) => k.split(",").map(Number) as [number, number];

// Tab-separated text the way Excel writes it: a cell with a tab, line break or quote is wrapped in quotes.
export function parseTsv(text: string): Grid {
  const s = text.replace(/\r\n?/g, "\n").replace(/\n$/, "");
  if (!s) return [];
  const rows: string[][] = [[]];
  let v = "";
  let quoted = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (quoted) {
      if (ch !== '"') v += ch;
      else if (s[i + 1] === '"') { v += '"'; i++; }
      else quoted = false;
    } else if (ch === '"' && v === "") quoted = true;
    else if (ch === "\t") { rows[rows.length - 1].push(v); v = ""; }
    else if (ch === "\n") { rows[rows.length - 1].push(v); v = ""; rows.push([]); }
    else v += ch;
  }
  rows[rows.length - 1].push(v);
  return rows.map((r) => r.map((x) => (x ? { v: x } : null)));
}

const escTsv = (v: string) => (/[\t\n"]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
export const toTsv = (g: Grid) => g.map((r) => r.map((c) => escTsv(c?.v ?? "")).join("\t")).join("\r\n");

const escHtml = (v: string) => v.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/\n/g, "<br>");

// So a copied block keeps its look when pasted into an email.
export function toHtml(g: Grid): string {
  const rows = g.map((r) => {
    const tds = r.map((c) => {
      const s = c?.s;
      const css = [
        "border:1px solid #999", "padding:2px 6px",
        s?.b ? "font-weight:bold" : "", s?.i ? "font-style:italic" : "",
        s?.bg ? `background-color:${s.bg}` : "", s?.fg ? `color:${s.fg}` : "",
        s?.a ? `text-align:${s.a}` : "",
      ].filter(Boolean).join(";");
      return `<td style="${escHtml(css)}">${escHtml(c?.v ?? "")}</td>`;
    });
    return `<tr>${tds.join("")}</tr>`;
  });
  return `<table style="border-collapse:collapse">${rows.join("")}</table>`;
}

const clear = (color: string) => color === "transparent" || /^rgba\(.*,\s*0\)$/.test(color);

// Reads the biggest table in the pasted HTML, with its colors and bold. The HTML is rendered in a frame that can't run
// scripts or load anything. Null = no table in it.
export async function htmlToGrid(html: string): Promise<Grid | null> {
  if (!/<table/i.test(html)) return null;
  const frame = document.createElement("iframe");
  frame.setAttribute("sandbox", "allow-same-origin");
  frame.style.cssText = "position:fixed;left:-10000px;top:0;width:1600px;height:900px;border:0";
  const csp = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">`;
  try {
    await new Promise<void>((resolve, reject) => {
      frame.onload = () => resolve();
      frame.srcdoc = csp + html;
      document.body.appendChild(frame);
      setTimeout(() => reject(new Error("timeout")), 8000);
    });
    const doc = frame.contentDocument;
    const win = frame.contentWindow;
    if (!doc || !win) return null;
    const size = (t: HTMLTableElement) => Array.from(t.rows).reduce((n, r) => n + r.cells.length, 0);
    const table = Array.from(doc.querySelectorAll("table"))
      .filter((t) => !t.querySelector("table"))
      .sort((a, b) => size(b) - size(a))[0];
    if (!table) return null;
    const grid: Grid = [];
    const taken = new Set<string>(); // places covered by a merged cell
    Array.from(table.rows).forEach((tr, r) => {
      grid[r] ??= [];
      let c = 0;
      for (const td of Array.from(tr.cells)) {
        while (taken.has(key(r, c))) c++;
        for (let y = 0; y < td.rowSpan; y++) for (let x = 0; x < td.colSpan; x++) taken.add(key(r + y, c + x));
        const v = td.innerText.replace(/\u00a0/g, " ").trim();
        // the element actually holding the text carries the bold / color in email HTML
        let el: Element = td;
        while (el.firstElementChild && el.firstElementChild.textContent?.trim() === td.textContent?.trim()) el = el.firstElementChild;
        const text = win.getComputedStyle(el);
        const s: CellStyle = {};
        if (Number(text.fontWeight) >= 600) s.b = true;
        if (text.fontStyle === "italic") s.i = true;
        if (text.color !== "rgb(0, 0, 0)") s.fg = text.color;
        for (let box: Element | null = el; box && box !== table.parentElement; box = box.parentElement) {
          const bg = win.getComputedStyle(box).backgroundColor;
          if (!clear(bg)) {
            if (bg !== "rgb(255, 255, 255)") s.bg = bg;
            break;
          }
        }
        const a = win.getComputedStyle(td).textAlign;
        if (a === "center" || a === "right") s.a = a;
        if (v || s.bg) grid[r][c] = { v, ...(Object.keys(s).length ? { s } : {}) };
        c += td.colSpan;
      }
    });
    const width = Math.max(0, ...grid.map((r) => r.length));
    return grid.map((r) => Array.from({ length: width }, (_, c) => r[c] ?? null));
  } catch {
    return null;
  } finally {
    frame.remove();
  }
}

// widths / heights: only the columns and rows that were dragged to a size, by number
export interface Sheet { id: string; name: string; cells: Cells; widths?: Record<number, number>; heights?: Record<number, number> }

// Sheets saved before they had an id get one from their place in the list.
export const withIds = (sheets: (Omit<Sheet, "id"> & { id?: string })[]): Sheet[] => sheets.map((s, i) => ({ ...s, id: s.id ?? `s${i + 1}` }));

// Same content, whatever order the keys are in (the database re-orders them).
export function same(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (!a || !b || typeof a !== "object" || typeof b !== "object") return false;
  const x = a as Record<string, unknown>, y = b as Record<string, unknown>;
  const keys = Object.keys(x).filter((k) => x[k] !== undefined);
  return keys.length === Object.keys(y).filter((k) => y[k] !== undefined).length && keys.every((k) => same(x[k], y[k]));
}

// Three-way merge of a keyed map: what I changed since `base` wins, everything else is theirs.
function mergeMap<T>(base: Record<string, T> = {}, mine: Record<string, T> = {}, theirs: Record<string, T> = {}): Record<string, T> {
  const out: Record<string, T> = { ...theirs };
  for (const k of new Set([...Object.keys(base), ...Object.keys(mine)])) {
    if (same(base[k], mine[k])) continue;
    if (mine[k] === undefined) delete out[k];
    else out[k] = mine[k];
  }
  return out;
}

// Two people in one workbook: put my changes on top of theirs, cell by cell.
export function mergeSheets(base: Sheet[], mine: Sheet[], theirs: Sheet[]): Sheet[] {
  const find = (list: Sheet[], id: string) => list.find((s) => s.id === id);
  const out: Sheet[] = [];
  for (const t of theirs) {
    const m = find(mine, t.id), b = find(base, t.id);
    if (!m) {
      if (!b) out.push(t); // they added it (when it was in base, I deleted it)
      continue;
    }
    out.push({
      id: t.id,
      name: b && m.name === b.name ? t.name : m.name,
      cells: mergeMap(b?.cells, m.cells, t.cells),
      widths: mergeMap(b?.widths, m.widths, t.widths),
      heights: mergeMap(b?.heights, m.heights, t.heights),
    });
  }
  // Mine that they don't have: new ones, or ones they deleted while I was still working on them.
  for (const m of mine) if (!find(theirs, m.id) && !same(m, find(base, m.id))) out.push(m);
  return out.length ? out : theirs;
}

// Undo one change: only the cells it touched go back.
export function undoCells(now: Cells, before: Cells, after: Cells): Cells {
  const out: Cells = { ...now };
  for (const k of new Set([...Object.keys(before), ...Object.keys(after)])) {
    if (same(before[k], after[k])) continue;
    if (before[k]) out[k] = before[k];
    else delete out[k];
  }
  return out;
}
