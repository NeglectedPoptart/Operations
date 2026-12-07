// HBW page: the table as it is on screen (same ledger, month and search) as a picture to paste, or an Excel file.
// Browser only.

export type ExportCell = string | number | null;

export interface ExportTable {
  title: string;
  subtitle: string;
  headers: string[];
  // Right-aligned money / number columns.
  numeric: boolean[];
  rows: { cells: ExportCell[]; muted: boolean }[];
  // Cases and the money columns added up over the active lines.
  totals: ExportCell[];
}

const money = (v: number) => (v < 0 ? `-$${Math.abs(v).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : `$${v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);

// How a cell reads in the picture. `plain` columns (cases, prices typed in) show the number as it is.
function shown(v: ExportCell, isMoney: boolean): string {
  if (v === null || v === "") return "";
  if (typeof v === "number") return isMoney ? money(v) : v.toLocaleString("en-US", { maximumFractionDigits: 4 });
  return v;
}

// Which numeric columns are dollar amounts (everything numeric except Cases and the temp / count style ones).
export function moneyColumns(headers: string[], numeric: boolean[]): boolean[] {
  return headers.map((h, i) => numeric[i] && !/^cases$/i.test(h));
}

// A header label on one or two lines (split between words, as evenly as it goes).
function headerLines(h: string): string[] {
  const words = h.toUpperCase().split(" ");
  if (words.length < 2) return [words[0]];
  let best = 1;
  let gap = Infinity;
  for (let k = 1; k < words.length; k++) {
    const d = Math.abs(words.slice(0, k).join(" ").length - words.slice(k).join(" ").length);
    if (d < gap) {
      gap = d;
      best = k;
    }
  }
  return [words.slice(0, best).join(" "), words.slice(best).join(" ")];
}

export async function tableAsPng(t: ExportTable): Promise<Blob> {
  const scale = 2;
  const pad = 10;
  const rowH = 22;
  const headH = 40;
  const font = "12px Arial, Helvetica, sans-serif";
  const bold = "bold 12px Arial, Helvetica, sans-serif";
  const small = "bold 10px Arial, Helvetica, sans-serif";
  const isMoney = moneyColumns(t.headers, t.numeric);

  const measure = document.createElement("canvas").getContext("2d");
  if (!measure) throw new Error("This browser can't make a picture.");

  const body = t.rows.map((r) => r.cells.map((c, i) => shown(c, isMoney[i])));
  const total = t.totals.map((c, i) => shown(c, isMoney[i]));
  // Header labels take up to two lines.
  const widths = t.headers.map((h, i) => {
    measure.font = small;
    let w = Math.max(...headerLines(h).map((ln) => measure.measureText(ln).width)) + 12;
    measure.font = font;
    for (const row of body) w = Math.max(w, measure.measureText(row[i]).width + 12);
    measure.font = bold;
    w = Math.max(w, measure.measureText(total[i]).width + 12);
    return Math.min(Math.ceil(w), 260);
  });
  const tableW = widths.reduce((a, b) => a + b, 0);
  const titleH = 48;
  const width = tableW + pad * 2;
  const height = titleH + headH + (body.length + 1) * rowH + pad * 2;

  const canvas = document.createElement("canvas");
  canvas.width = width * scale;
  canvas.height = height * scale;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("This browser can't make a picture.");
  ctx.scale(scale, scale);
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, width, height);
  ctx.textBaseline = "middle";

  ctx.fillStyle = "#111827";
  ctx.font = "bold 16px Arial, Helvetica, sans-serif";
  ctx.fillText(t.title, pad, pad + 12);
  ctx.fillStyle = "#6b7280";
  ctx.font = "12px Arial, Helvetica, sans-serif";
  ctx.fillText(t.subtitle, pad, pad + 32);

  const fit = (text: string, max: number): string => {
    if (ctx.measureText(text).width <= max) return text;
    let s = text;
    while (s.length > 1 && ctx.measureText(`${s}…`).width > max) s = s.slice(0, -1);
    return `${s}…`;
  };
  const cell = (text: string, x: number, w: number, y: number, right: boolean) => {
    const t2 = fit(text, w - 10);
    ctx.textAlign = right ? "right" : "left";
    ctx.fillText(t2, right ? x + w - 6 : x + 6, y);
  };

  // Header.
  let y = pad + titleH;
  ctx.fillStyle = "#f3f4f6";
  ctx.fillRect(pad, y, tableW, headH);
  ctx.fillStyle = "#374151";
  ctx.font = small;
  let x = pad;
  t.headers.forEach((h, i) => {
    const lines = headerLines(h);
    lines.forEach((ln, n) => cell(ln, x, widths[i], y + (lines.length === 1 ? headH / 2 : 13 + n * 14), t.numeric[i]));
    x += widths[i];
  });
  y += headH;

  // Rows.
  ctx.font = font;
  body.forEach((row, r) => {
    const muted = t.rows[r].muted;
    if (r % 2 === 1) {
      ctx.fillStyle = "#f9fafb";
      ctx.fillRect(pad, y, tableW, rowH);
    }
    let cx = pad;
    row.forEach((text, i) => {
      const v = t.rows[r].cells[i];
      ctx.fillStyle = muted ? "#9ca3af" : typeof v === "number" && v < 0 ? "#dc2626" : "#111827";
      cell(text, cx, widths[i], y + rowH / 2, t.numeric[i]);
      cx += widths[i];
    });
    ctx.strokeStyle = "#e5e7eb";
    ctx.beginPath();
    ctx.moveTo(pad, y + rowH);
    ctx.lineTo(pad + tableW, y + rowH);
    ctx.stroke();
    y += rowH;
  });

  // Totals.
  ctx.fillStyle = "#ecfdf5";
  ctx.fillRect(pad, y, tableW, rowH);
  ctx.font = bold;
  let tx = pad;
  total.forEach((text, i) => {
    ctx.fillStyle = "#111827";
    cell(i === 0 && text === "" ? "Total" : text, tx, widths[i], y + rowH / 2, t.numeric[i]);
    tx += widths[i];
  });

  return await new Promise<Blob>((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("Couldn't make the picture."))), "image/png"));
}

export async function tableAsXlsx(t: ExportTable): Promise<Blob> {
  const ExcelJS = (await import("exceljs")).default;
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("HBW");
  const isMoney = moneyColumns(t.headers, t.numeric);
  ws.addRow([t.title]).font = { bold: true, size: 14 };
  ws.addRow([t.subtitle]).font = { color: { argb: "FF6B7280" } };
  ws.addRow([]);
  const head = ws.addRow(t.headers);
  head.font = { bold: true };
  head.alignment = { wrapText: true, vertical: "bottom" };
  head.eachCell((c) => {
    c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFF3F4F6" } };
  });
  for (const r of t.rows) {
    const row = ws.addRow(r.cells.map((c) => (c === "" ? null : c)));
    if (r.muted) row.font = { color: { argb: "FF9CA3AF" } };
  }
  const tot = ws.addRow(t.totals.map((c, i) => (i === 0 && (c === "" || c === null) ? "Total" : c)));
  tot.font = { bold: true };
  tot.eachCell((c) => {
    c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFECFDF5" } };
  });
  t.headers.forEach((h, i) => {
    const col = ws.getColumn(i + 1);
    if (isMoney[i]) col.numFmt = '$#,##0.00;[Red]-$#,##0.00';
    else if (t.numeric[i]) col.numFmt = "#,##0.####";
    col.alignment = { horizontal: t.numeric[i] ? "right" : "left", wrapText: false };
    const longest = Math.max(h.length / 2, ...t.rows.map((r) => String(r.cells[i] ?? "").length));
    col.width = Math.min(Math.max(10, Math.ceil(longest) + 2), 40);
  });
  // The title rows keep their own alignment and the header sits on top while scrolling.
  ws.getRow(1).alignment = { horizontal: "left" };
  ws.getRow(2).alignment = { horizontal: "left" };
  ws.views = [{ state: "frozen", ySplit: 4 }];
  const buf = await wb.xlsx.writeBuffer();
  return new Blob([buf], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
}

export function downloadBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
