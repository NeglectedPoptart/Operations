// Parses a paste of the cold storage pivot report: two header rows
// (Commodity, forward-filled across its size/Subtotal span; then Size, with
// a literal "Subtotal" marking the column to skip) followed by 3 metric rows
// per Manifest (Days In Storage / Sum of Pallets / Sum of On Hand Cases) -
// only the last of those three is kept, as the on-hand qty. The trailing
// "Grand Total" column and row are dropped entirely.
export interface ParsedColdInventoryItem {
  manifest: string;
  commodity: string;
  size: string;
  qty: number;
  manifestOrder: number;
  columnOrder: number;
  daysInStorage?: number; // from the report's "Days In Storage" row, as of the report date
}

const QTY_METRIC_LABEL = "sum of on hand cases";
const METRIC_LABELS = new Set(["days in storage", "sum of pallets", QTY_METRIC_LABEL]);

function normCell(s: string | undefined): string {
  return (s ?? "").trim();
}

function normalizeCommodityForMatch(s: string): string {
  return s.trim().toUpperCase().replace(/\s+/g, " ");
}

// Packaging/material line items, not actual produce inventory - always
// excluded, along with any manifest whose only entries are these columns
// (which happens automatically once they're never added to colInfo below).
const EXCLUDED_COMMODITIES = new Set(["BOX BELL PEPPER"].map(normalizeCommodityForMatch));

// Any commodity naming a packaging material (e.g. "MATERIAL BOX PEPPER
// 11LB") or an empty-box placeholder (e.g. "EMPTY LETTUCE BOX") - not
// produce, so it never belongs in inventory regardless of exact wording.
function isPackagingCommodity(commodity: string): boolean {
  const c = normalizeCommodityForMatch(commodity);
  return c.includes("MATERIAL") || c.includes("EMPTY") || EXCLUDED_COMMODITIES.has(c);
}

export function parseColdInventoryPaste(raw: string): { items: ParsedColdInventoryItem[]; error: string | null } {
  const lines = raw.replace(/\r/g, "").split("\n").filter((l) => l.trim() !== "");
  if (lines.length < 3) {
    return { items: [], error: "Not enough rows - paste the full report including both header rows." };
  }
  const rows = lines.map((l) => l.split("\t"));
  const headerRow1 = rows[0];
  const headerRow2 = rows[1];

  // Forward-fill the commodity header across its merged-cell span, stopping
  // at the "Grand Total" column (which, along with everything after it, is
  // excluded).
  const commodityByCol: string[] = [];
  let lastCommodity = "";
  let grandTotalCol = -1;
  for (let i = 0; i < headerRow1.length; i++) {
    const cell = normCell(headerRow1[i]);
    if (cell.toLowerCase() === "grand total") {
      grandTotalCol = i;
      break;
    }
    if (cell !== "" && cell.toLowerCase() !== "manifest" && cell.toLowerCase() !== "commodity") {
      lastCommodity = cell;
    }
    commodityByCol[i] = lastCommodity;
  }

  const colInfo = new Map<number, { commodity: string; size: string }>();
  for (let i = 0; i < headerRow1.length; i++) {
    if (grandTotalCol !== -1 && i >= grandTotalCol) continue;
    const commodity = commodityByCol[i] || "";
    const size = normCell(headerRow2[i]);
    if (!commodity || size === "") continue;
    const sizeLower = size.toLowerCase();
    if (sizeLower === "subtotal" || sizeLower === "size") continue;
    if (isPackagingCommodity(commodity)) continue;
    colInfo.set(i, { commodity, size });
  }

  if (colInfo.size === 0) {
    return { items: [], error: "Could not find any commodity columns - check that both header rows were pasted." };
  }

  const manifestOrder = new Map<string, number>();
  const columnOrder = new Map<number, number>();
  Array.from(colInfo.keys()).forEach((col, idx) => columnOrder.set(col, idx));

  const items: ParsedColdInventoryItem[] = [];
  let currentManifest: string | null = null;
  const days = new Map<string, number>(); // "manifest|column" -> Days In Storage

  for (let r = 2; r < rows.length; r++) {
    const row = rows[r];

    let labelCol = -1;
    let label = "";
    for (let i = 0; i < row.length; i++) {
      const cell = normCell(row[i]).toLowerCase();
      if (METRIC_LABELS.has(cell)) {
        labelCol = i;
        label = cell;
        break;
      }
    }
    if (labelCol === -1) continue;

    let manifestCell = "";
    for (let i = 0; i < labelCol; i++) {
      const cell = normCell(row[i]);
      if (cell !== "") {
        manifestCell = cell;
        break;
      }
    }
    if (manifestCell !== "") currentManifest = manifestCell;
    if (!currentManifest || currentManifest.toLowerCase() === "grand total") continue;
    if (label === "days in storage") {
      for (const col of colInfo.keys()) {
        const cell = normCell(row[col]);
        const n = Number(cell.replace(/,/g, ""));
        if (cell !== "" && Number.isFinite(n) && n >= 0) days.set(`${currentManifest}|${col}`, Math.round(n));
      }
    }
    if (label !== QTY_METRIC_LABEL) continue;

    if (!manifestOrder.has(currentManifest)) manifestOrder.set(currentManifest, manifestOrder.size);

    for (const [col, info] of colInfo) {
      const cell = normCell(row[col]);
      if (cell === "") continue;
      const qty = Number(cell.replace(/,/g, ""));
      if (!Number.isFinite(qty) || qty === 0) continue;
      items.push({
        manifest: currentManifest,
        commodity: info.commodity,
        size: info.size,
        qty,
        manifestOrder: manifestOrder.get(currentManifest)!,
        columnOrder: columnOrder.get(col)!,
        daysInStorage: days.get(`${currentManifest}|${col}`),
      });
    }
  }

  if (items.length === 0) {
    return { items: [], error: "No 'Sum of On Hand Cases' rows with quantities were found in the pasted data." };
  }

  return { items, error: null };
}

// The same report as an Excel file: the sheet has a title block on top ("Inventory ...",
// Customer, Date) and then the pivot table. Takes the sheet as rows of text, finds where
// the table starts (the row with "Manifest" in the first column and "Commodity" after it),
// and hands back that table as the tab-separated text parseColdInventoryPaste reads - plus
// the report date and customer from the title block. Merged cells arrive repeated across
// their span, which the parser's forward-fill and "first non-empty cell" rules already cope with.
export function findColdInventoryTable(rows: string[][]): { tsv: string; reportDate: string | null; customer: string | null } | null {
  const headerIdx = rows.findIndex((r) => {
    const cells = r.map((c) => normCell(c).toLowerCase());
    const first = cells.findIndex((c) => c !== "");
    return first !== -1 && cells[first] === "manifest" && cells.includes("commodity");
  });
  if (headerIdx === -1) return null;

  // Title block: the cell after a "Date:" / "Customer:" label.
  const after = (label: string): string | null => {
    for (const r of rows.slice(0, headerIdx)) {
      const cells = r.map(normCell);
      const at = cells.findIndex((c) => c.toLowerCase() === label);
      if (at === -1) continue;
      // (a label over merged cells is repeated across them, so skip those repeats)
      const next = cells.slice(at + 1).find((c) => c !== "" && c.toLowerCase() !== label);
      if (next) return next;
    }
    return null;
  };
  const rawDate = after("date:");
  const m = rawDate?.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  const reportDate = m ? `${m[3]}-${m[1].padStart(2, "0")}-${m[2].padStart(2, "0")}` : null;

  const tsv = rows
    .slice(headerIdx)
    .map((r) => r.map(normCell).join("\t"))
    .join("\n");
  return { tsv, reportDate, customer: after("customer:") };
}

// Each of these gets its own section per the warehouse's request, checked in
// this order (a commodity matching an earlier one won't also land in a
// later one); anything left over falls into a final "Everything Else"
// section.
export function isBellPepper(commodity: string): boolean {
  return commodity.toLowerCase().includes("bell pepper");
}

export function isBroccoli(commodity: string): boolean {
  // The warehouse also abbreviates it ("BROCC FUCHOY RED 20LB"), so any word starting "brocc" counts.
  return /\bbrocc/i.test(commodity);
}

export function isCarrotOrCelery(commodity: string): boolean {
  const c = commodity.toLowerCase();
  // The warehouse abbreviates celery ("CELNKD" naked, "CELSLV" sleeved, ...), so any word starting "cel"
  // counts - except "cello", which is lettuce packaging.
  return c.includes("carrot") || /\bcel(?!lo)/.test(c);
}

export function isLettuce(commodity: string): boolean {
  return commodity.toLowerCase().includes("lettuce");
}
