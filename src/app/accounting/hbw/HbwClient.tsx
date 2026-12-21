"use client";

import { Fragment, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import {
  calcHb,
  calcHbi,
  feesFromRate,
  fmtMoney,
  guessRateGroup,
  HBW_IMPORT_SHEETS,
  usesRealGross,
  type HbwLedger,
  type HbwLine,
  type HbwRate,
  type HbwStatus,
} from "@/lib/hbw";
import {
  addHbwLine,
  addHbwRate,
  deleteHbwLine,
  deleteHbwRate,
  addHbwOrders,
  logHbwOpened,
  importHbwWorkbook,
  readHbwOrdersPdf,
  saveHbwRate,
  updateHbwLine,
  type HbwImportResult,
  type HbwLinePatch,
  type HbwOrdersPreview,
} from "./actions";
import { downloadBlob, tableAsPng, tableAsXlsx, type ExportCell, type ExportTable } from "./hbwExport";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const monthKey = (d: string | null) => (d ? d.slice(0, 7) : "none");
const monthLabel = (k: string) => (k === "none" ? "No date" : `${MONTHS[Number(k.slice(5, 7)) - 1]} ${k.slice(0, 4)}`);
const parseNum = (s: string): number | null | "bad" => {
  const t = s.replace(/[$,\s]/g, "");
  if (t === "") return null;
  const x = Number(t);
  return Number.isFinite(x) ? x : "bad";
};

const inputCls = "rounded border border-transparent bg-transparent px-1.5 py-0 text-[13px] leading-6 hover:border-gray-300 focus:border-green-600 focus:bg-white focus:outline-none";
const fieldCls = "rounded border border-gray-300 px-2 py-1 text-sm focus:border-green-600 focus:outline-none";
const btn = "rounded px-3 py-1.5 text-sm font-medium";

const fmtD = (iso: string | null): string => {
  const m = iso?.match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${Number(m[2])}/${Number(m[3])}/${m[1].slice(2)}` : "";
};
const parseD = (t: string): string | null | "bad" => {
  if (t === "") return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(t)) return t;
  const m = t.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/);
  if (!m) return "bad";
  const y = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
  return `${y}-${m[1].padStart(2, "0")}-${m[2].padStart(2, "0")}`;
};

function EditCell({
  value,
  kind,
  onSave,
  width,
  list,
  alert,
  lead,
  blank,
}: {
  alert?: boolean;
  lead?: React.ReactNode;
  // Shown (grey) when the cell is empty, e.g. "N/A" for a charge that doesn't apply.
  blank?: string;
  value: string | number | null;
  kind: "text" | "num" | "date";
  onSave: (v: string | number | null) => void;
  width: string;
  list?: string;
}) {
  const shown = kind === "date" ? fmtD(value as string | null) : value === null || value === undefined ? "" : String(value);
  const input = (
    <input
      key={shown}
      defaultValue={shown}
      type="text"
      inputMode={kind === "num" ? "decimal" : undefined}
      list={list}
      title={kind === "text" ? shown : undefined}
      placeholder={alert ? "COST" : (blank ?? (kind === "date" ? "m/d/yy" : undefined))}
      className={
        alert
          ? "w-16 rounded border border-red-600 bg-red-50 px-1 py-0 text-right text-[13px] font-bold leading-6 tabular-nums text-red-700 placeholder:text-[10px] placeholder:font-bold placeholder:text-red-500"
          : `${inputCls} ${width} ${kind === "num" ? "text-right tabular-nums" : ""}`
      }
      onKeyDown={(e) => {
        if (e.key === "Enter") (e.target as HTMLInputElement).blur();
      }}
      onBlur={(e) => {
        const raw = e.target.value.trim();
        if (kind === "num") {
          const p = parseNum(raw);
          if (p === "bad") {
            e.target.value = shown;
            return;
          }
          if (p !== (value === "" ? null : value)) onSave(p);
        } else if (kind === "date") {
          const d = parseD(raw);
          if (d === "bad") {
            e.target.value = shown;
            return;
          }
          if (d !== value) onSave(d);
        } else if (raw !== shown) {
          onSave(raw === "" ? null : raw);
        }
      }}
    />
  );
  return lead ? (
    <div className="flex items-center">
      {lead}
      {input}
    </div>
  ) : (
    input
  );
}

type Col =
  | { k: "edit"; field: keyof HbwLinePatch; label: string; kind: "text" | "num" | "date"; width: string; list?: string }
  | { k: "select"; field: "source" | "rate_group" | "cooling_carton"; label: string; width: string }
  | { k: "calc"; label: string; get: (l: HbwLine) => number | null; bold?: boolean };

const HB_COLS: Col[] = [
  { k: "edit", field: "order_ref", label: "HB Order #", kind: "text", width: "w-20" },
  { k: "edit", field: "po_ref", label: "HB Inc PO #", kind: "text", width: "w-28" },
  { k: "edit", field: "so_ref", label: "HBW SO #", kind: "text", width: "w-20" },
  { k: "edit", field: "sale_date", label: "Date", kind: "date", width: "w-16" },
  { k: "edit", field: "cases", label: "Cases", kind: "num", width: "w-14" },
  { k: "select", field: "source", label: "Source", width: "w-[4.5rem]" },
  { k: "edit", field: "commodity", label: "Commodity", kind: "text", width: "w-48", list: "hbw-commodities" },
  { k: "select", field: "rate_group", label: "Fees from", width: "w-28" },
  { k: "edit", field: "price", label: "HBW Price", kind: "num", width: "w-14" },
  { k: "edit", field: "product_cost", label: "Vendor Cost / Case", kind: "num", width: "w-16" },
  { k: "edit", field: "freight_cost", label: "Freight (PUR)", kind: "num", width: "w-16" },
  { k: "edit", field: "warehouse_cost", label: "Warehouse (PUR)", kind: "num", width: "w-16" },
  { k: "edit", field: "customs", label: "Customs", kind: "num", width: "w-14" },
  { k: "edit", field: "qc", label: "QC", kind: "num", width: "w-12" },
  { k: "edit", field: "admin", label: "Admin", kind: "num", width: "w-12" },
  { k: "edit", field: "in_out", label: "In & Out", kind: "num", width: "w-14" },
  { k: "calc", label: "Total Sale", get: (l) => calcHb(l).totalSale },
  { k: "calc", label: "Gross Profit", get: (l) => calcHb(l).grossProfit },
  { k: "calc", label: "HB Cost", get: (l) => calcHb(l).hbCost },
  { k: "calc", label: "HB 40%", get: (l) => calcHb(l).hbNet },
  { k: "calc", label: "HBW 60%", get: (l) => calcHb(l).hbwNet },
  { k: "calc", label: "Invoice / Case", get: (l) => calcHb(l).invoicePerCase },
  { k: "edit", field: "temp_recorder", label: "Temp Rec.", kind: "num", width: "w-12" },
  { k: "edit", field: "other_expenses", label: "Other Exp.", kind: "num", width: "w-14" },
  { k: "calc", label: "Invoice Total", get: (l) => calcHb(l).invoiceTotal, bold: true },
  { k: "edit", field: "notes", label: "Notes", kind: "text", width: "w-28" },
];

const HBI_COLS: Col[] = [
  { k: "edit", field: "order_ref", label: "HBW SO #", kind: "text", width: "w-20" },
  { k: "edit", field: "po_ref", label: "HB Inc PO #", kind: "text", width: "w-28" },
  { k: "edit", field: "so_ref", label: "HBI PO #", kind: "text", width: "w-20" },
  { k: "edit", field: "so2_ref", label: "HBI SO #", kind: "text", width: "w-20" },
  { k: "edit", field: "sale_date", label: "Date", kind: "date", width: "w-16" },
  { k: "edit", field: "cases", label: "Cases", kind: "num", width: "w-14" },
  { k: "select", field: "cooling_carton", label: "Cooling & Carton", width: "w-14" },
  { k: "select", field: "source", label: "Source", width: "w-[4.5rem]" },
  { k: "edit", field: "commodity", label: "Commodity", kind: "text", width: "w-48", list: "hbw-commodities" },
  { k: "edit", field: "price", label: "HBI FOB Price", kind: "num", width: "w-14" },
  { k: "edit", field: "unit_price", label: "HBW PO Price", kind: "num", width: "w-16" },
  { k: "edit", field: "freight_cost", label: "Freight (PUR)", kind: "num", width: "w-16" },
  { k: "edit", field: "warehouse_cost", label: "Warehouse (PUR)", kind: "num", width: "w-16" },
  { k: "calc", label: "Total Sale", get: (l) => calcHbi(l).totalSale },
  { k: "calc", label: "Acquisition", get: (l) => calcHbi(l).acquisition },
  { k: "calc", label: "HBW Cost", get: (l) => calcHbi(l).hbwCost },
  { k: "calc", label: "HBW 40%", get: (l) => calcHbi(l).hbwProfit },
  { k: "calc", label: "HBI 60%", get: (l) => calcHbi(l).hbiProfit },
  { k: "calc", label: "Final Price", get: (l) => calcHbi(l).finalPrice },
  { k: "edit", field: "additional_charges", label: "Add'l Charges", kind: "num", width: "w-14" },
  { k: "calc", label: "Total", get: (l) => calcHbi(l).total, bold: true },
  { k: "edit", field: "notes", label: "Notes", kind: "text", width: "w-28" },
];

const LEAD = { hb: 4, hbi: 5 } as const; // columns before (and including) the date

export default function HbwClient({ initialLines, initialRates }: { initialLines: HbwLine[]; initialRates: HbwRate[] }) {
  // Recorded in the Activity Log (SubManagement) - once per visit.
  useEffect(() => {
    logHbwOpened().catch(() => {});
  }, []);
  const router = useRouter();
  const [lines, setLines] = useState(initialLines);
  const [rates, setRates] = useState(initialRates);
  const [ledger, setLedger] = useState<HbwLedger>("hb");
  const [month, setMonth] = useState("all");
  const [search, setSearch] = useState("");
  const [showVoid, setShowVoid] = useState(true);
  // Purchases (grower code 800 -> PUR) or growers (every other code)
  const [sourceFilter, setSourceFilter] = useState<"all" | "PUR" | "Grower">("all");
  const [panel, setPanel] = useState<"" | "add" | "rates" | "import" | "orders">("");
  const [error, setError] = useState<string | null>(null);
  const [menu, setMenu] = useState<{ id: string; x: number; y: number } | null>(null);
  const [exportMsg, setExportMsg] = useState<string | null>(null);

  const cols = ledger === "hb" ? HB_COLS : HBI_COLS;
  // A purchase-order (PUR) line must carry the cost of the product.
  const costField = ledger === "hb" ? "product_cost" : "unit_price";
  // (and, in the real-gross-profit months, every line - the vendor cost is what makes its gross profit real)
  const needsCost = (l: HbwLine) => l.status === "active" && (l.source === "PUR" || (ledger === "hb" && usesRealGross(l.sale_date))) && !(l[costField] ?? 0);
  const rateNames = rates.map((r) => r.name);

  const inLedger = useMemo(() => lines.filter((l) => l.ledger === ledger), [lines, ledger]);
  const months = useMemo(() => {
    const set = new Set(inLedger.map((l) => monthKey(l.sale_date)));
    return [...set].sort();
  }, [inLedger]);
  const commodities = useMemo(() => [...new Set(lines.map((l) => l.commodity).filter(Boolean))].sort(), [lines]);

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    return inLedger.filter((l) => {
      if (month !== "all" && monthKey(l.sale_date) !== month) return false;
      if (!showVoid && l.status === "void") return false;
      if (sourceFilter !== "all" && (l.source === "PUR" ? "PUR" : "Grower") !== sourceFilter) return false;
      if (!q) return true;
      return [l.order_ref, l.po_ref, l.so_ref, l.so2_ref, l.commodity, l.notes].some((v) => (v ?? "").toLowerCase().includes(q));
    });
  }, [inLedger, month, search, showVoid, sourceFilter]);

  // Lines of one order sit together, in the order the order first appears.
  const groups = useMemo(() => {
    const out: { key: string; ref: string | null; lines: HbwLine[] }[] = [];
    const byRef = new Map<string, number>();
    for (const l of visible) {
      const ref = l.order_ref?.trim() || null;
      if (ref && byRef.has(ref)) out[byRef.get(ref) as number].lines.push(l);
      else {
        if (ref) byRef.set(ref, out.length);
        out.push({ key: ref ?? l.id, ref, lines: [l] });
      }
    }
    return out;
  }, [visible]);

  const totals = useMemo(() => {
    let cases = 0;
    let sale = 0;
    let a = 0;
    let b = 0;
    let c = 0;
    let invoice = 0;
    for (const l of visible) {
      if (l.status !== "active") continue;
      cases += l.cases ?? 0;
      if (ledger === "hb") {
        const x = calcHb(l);
        sale += x.totalSale;
        a += x.grossProfit;
        b += x.hbNet;
        c += x.hbwNet;
        invoice += x.invoiceTotal;
      } else {
        const x = calcHbi(l);
        sale += x.totalSale;
        a += x.net;
        b += x.hbwProfit;
        c += x.hbiProfit;
        invoice += x.total;
      }
    }
    return { cases, sale, a, b, c, invoice };
  }, [visible, ledger]);

  async function patch(id: string, p: HbwLinePatch) {
    const before = lines;
    setLines((prev) => prev.map((l) => (l.id === id ? ({ ...l, ...p } as HbwLine) : l)));
    setError(null);
    try {
      await updateHbwLine(id, p);
    } catch (e) {
      setLines(before);
      setError(e instanceof Error ? e.message : "Could not save.");
    }
  }

  async function remove(l: HbwLine) {
    if (!confirm(`Delete this line${l.order_ref ? ` (${l.order_ref})` : ""}? This can't be undone. Use Void to keep it on the list.`)) return;
    const before = lines;
    setLines((prev) => prev.filter((x) => x.id !== l.id));
    try {
      await deleteHbwLine(l.id);
    } catch (e) {
      setLines(before);
      setError(e instanceof Error ? e.message : "Could not delete.");
    }
  }

  function refreshFees(l: HbwLine) {
    const rate = rates.find((r) => r.name === l.rate_group);
    if (!rate) {
      setError("Pick a commodity in the Fees from column first.");
      return;
    }
    const f = feesFromRate(rate, l.cases);
    void patch(l.id, l.source === "PUR" ? { customs: null, qc: null, admin: f.admin, in_out: f.in_out } : f);
  }

  // The table as it is on screen (this ledger, month and search) for the picture and the Excel file.
  function exportTable(): ExportTable {
    const lead = LEAD[ledger];
    const numeric = cols.map((c) => c.k === "calc" || (c.k === "edit" && c.kind === "num"));
    const value = (l: HbwLine, c: Col): ExportCell => {
      if (c.k === "calc") return l.status === "active" ? c.get(l) : null;
      if (c.k === "select") {
        if (c.field === "source") return l.source === "PUR" ? "PUR" : "Grower";
        if (c.field === "rate_group") return l.rate_group ?? "";
        return l.cooling_carton === null ? "" : l.cooling_carton ? "Yes" : "No";
      }
      if (ledger === "hb" && l.source === "PUR" && (c.field === "customs" || c.field === "qc") && (l[c.field as "customs" | "qc"] ?? null) === null) return "n/a";
      if ((c.field === "freight_cost" || c.field === "warehouse_cost") && l.source !== "PUR") return "n/a";
      const v = l[c.field as keyof HbwLine] as string | number | null;
      if (c.kind === "date") return fmtD(v as string | null);
      return v === null || v === undefined ? "" : v;
    };
    const rows = groups.flatMap((g) => g.lines).map((l) => ({
      muted: l.status !== "active",
      cells: cols.map((c, i): ExportCell => {
        if (l.status === "void") return i < lead ? value(l, c) : i === lead ? "VOID" : "";
        return value(l, c);
      }),
    }));
    const sums = cols.map((c): ExportCell => {
      if (c.k === "calc") return visible.reduce((n, l) => n + (l.status === "active" ? (c.get(l) ?? 0) : 0), 0);
      if (c.k === "edit" && c.field === "cases") return totals.cases;
      return "";
    });
    sums[0] = "Total";
    const label = ledger === "hb" ? "HB → HBW" : "HBW → HBI";
    return {
      title: `HBW - ${label}`,
      subtitle: [month === "all" ? "All months" : monthLabel(month), search.trim() ? `Search: ${search.trim()}` : "", showVoid ? "" : "Voids hidden", `${rows.length} line${rows.length === 1 ? "" : "s"}`].filter(Boolean).join("  ·  "),
      headers: cols.map((c) => c.label),
      numeric,
      rows,
      totals: sums,
    };
  }
  const exportName = (ext: string) => `HBW-${ledger === "hb" ? "HB-to-HBW" : "HBW-to-HBI"}-${month === "all" ? "all-months" : month}.${ext}`;

  async function copyImage() {
    setExportMsg("Making the picture...");
    try {
      const blob = await tableAsPng(exportTable());
      if (typeof ClipboardItem !== "undefined" && navigator.clipboard?.write) {
        try {
          await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
          setExportMsg("Copied - paste it into an email or chat.");
          return;
        } catch {
          // fall through to a download
        }
      }
      downloadBlob(blob, exportName("png"));
      setExportMsg("This browser wouldn't copy it, so the picture was downloaded instead.");
    } catch (e) {
      setExportMsg(null);
      setError(e instanceof Error ? e.message : "Couldn't make the picture.");
    }
  }

  async function downloadExcel() {
    setExportMsg("Making the Excel file...");
    try {
      downloadBlob(await tableAsXlsx(exportTable()), exportName("xlsx"));
      setExportMsg("Excel file downloaded.");
    } catch (e) {
      setExportMsg(null);
      setError(e instanceof Error ? e.message : "Couldn't make the Excel file.");
    }
  }

  const money = (v: number | null) => (v === null ? "" : fmtMoney(v));

  function renderCell(l: HbwLine, c: Col, i: number) {
    if (c.k === "calc") {
      const v = l.status === "active" ? c.get(l) : null;
      return (
        <td key={i} className={`whitespace-nowrap px-1.5 py-0 min-w-[4.5rem] text-right text-[13px] tabular-nums ${c.bold ? "font-semibold" : "text-gray-700"} ${v !== null && v < 0 ? "text-red-600" : ""}`}>
          {money(v)}
        </td>
      );
    }
    if (c.k === "select") {
      if (c.field === "source") {
        return (
          <td key={i} className="px-0.5 py-0">
            <select className={`${inputCls} ${c.width}`} value={l.source === "PUR" ? "PUR" : "Grower"} onChange={(e) => void patch(l.id, { source: e.target.value })}>
              <option>Grower</option>
              <option>PUR</option>
            </select>
          </td>
        );
      }
      if (c.field === "rate_group") {
        return (
          <td key={i} className="px-0.5 py-0">
            <select className={`${inputCls} ${c.width}`} value={l.rate_group ?? ""} onChange={(e) => void patch(l.id, { rate_group: e.target.value || null })}>
              <option value="">-</option>
              {rateNames.map((n) => (
                <option key={n}>{n}</option>
              ))}
            </select>
          </td>
        );
      }
      return (
        <td key={i} className="px-0.5 py-0">
          <select
            className={`${inputCls} ${c.width}`}
            value={l.cooling_carton === null ? "" : l.cooling_carton ? "yes" : "no"}
            onChange={(e) => void patch(l.id, { cooling_carton: e.target.value === "" ? null : e.target.value === "yes" })}
          >
            <option value="">-</option>
            <option value="yes">Yes</option>
            <option value="no">No</option>
          </select>
        </td>
      );
    }
    const value = l[c.field as keyof HbwLine] as string | number | null;
    // A purchase-order (PUR) line: Customs / QC default to N/A (blank) but can be entered.
    const purCharge = ledger === "hb" && l.source === "PUR" && (c.field === "customs" || c.field === "qc");
    if ((c.field === "freight_cost" || c.field === "warehouse_cost") && l.source !== "PUR") {
      return (
        <td key={i} className="bg-gray-100 px-1 py-0 text-right text-[10px] text-gray-400">
          n/a
        </td>
      );
    }
    const alert = c.field === costField && needsCost(l);
    const lead =
      i === 0 ? (
        <button
          title="Void, freight only, re-fill fees, delete"
          className="mr-0.5 rounded px-1 text-gray-300 hover:bg-gray-200 hover:text-gray-700"
          onClick={(e) => {
            const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
            setMenu({ id: l.id, x: r.left, y: r.bottom });
          }}
        >
          ⋮
        </button>
      ) : undefined;
    return (
      <td key={i} className={alert ? "bg-red-100 px-0.5 py-0" : "px-0.5 py-0"}>
        <EditCell
          lead={lead}
          alert={alert}
          value={value}
          blank={purCharge ? "N/A" : undefined}
          kind={c.kind}
          width={c.width}
          list={c.list}
          onSave={(v) => void patch(l.id, { [c.field]: c.field === "commodity" ? (v ?? "") : v } as HbwLinePatch)}
        />
      </td>
    );
  }

  const statusBadge: Record<HbwStatus, string> = {
    active: "",
    void: "bg-gray-100 text-gray-400",
    freight_only: "bg-amber-50",
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">HBW</h1>
          <p className="text-sm text-gray-500">
            Gross profit on what we sell to HBW is split {ledger === "hb" ? "40% HB / 60% HBW" : "40% HBW / 60% HBI"}. Enter the cells; every total, split and invoice amount works itself out.
          </p>
        </div>
        <div className="flex gap-2">
          <button className={`${btn} bg-green-700 text-white hover:bg-green-800`} onClick={() => setPanel(panel === "add" ? "" : "add")}>
            + Add line
          </button>
          <button className={`${btn} border border-gray-300 hover:bg-gray-50`} onClick={() => setPanel(panel === "rates" ? "" : "rates")}>
            Fee rates
          </button>
          <button className={`${btn} border border-gray-300 hover:bg-gray-50`} onClick={() => setPanel(panel === "orders" ? "" : "orders")}>
            Upload orders report
          </button>
          <button className={`${btn} border border-gray-300 hover:bg-gray-50`} onClick={() => setPanel(panel === "import" ? "" : "import")}>
            Import workbook
          </button>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <div className="inline-flex overflow-hidden rounded-lg border border-gray-300 text-sm">
          {(
            [
              ["hb", "HB → HBW"],
              ["hbi", "HBW → HBI"],
            ] as const
          ).map(([k, label]) => (
            <button
              key={k}
              onClick={() => {
                setLedger(k);
                setMonth("all");
              }}
              className={`px-4 py-1.5 font-medium ${ledger === k ? "bg-green-700 text-white" : "bg-white text-gray-700 hover:bg-gray-50"}`}
            >
              {label}
            </button>
          ))}
        </div>
        <select className={fieldCls} value={sourceFilter} onChange={(e) => setSourceFilter(e.target.value as "all" | "PUR" | "Grower")} title="Purchases are grower code 800; every other code is a grower">
          <option value="all">All sources</option>
          <option value="PUR">Purchases only</option>
          <option value="Grower">Growers only</option>
        </select>
        <select className={fieldCls} value={month} onChange={(e) => setMonth(e.target.value)}>
          <option value="all">All months</option>
          {months.map((m) => (
            <option key={m} value={m}>
              {monthLabel(m)}
            </option>
          ))}
        </select>
        <input className={`${fieldCls} w-64`} placeholder="Search order #, PO #, commodity..." value={search} onChange={(e) => setSearch(e.target.value)} />
        <label className="flex items-center gap-1.5 text-sm text-gray-600">
          <input type="checkbox" checked={showVoid} onChange={(e) => setShowVoid(e.target.checked)} /> Show voids
        </label>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          {exportMsg && <span className="text-xs text-gray-500">{exportMsg}</span>}
          <button className={`${btn} border border-gray-300 hover:bg-gray-50`} onClick={() => void copyImage()} title="Copies what is on screen as a picture to paste into an email or chat">
            Copy as image
          </button>
          <button className={`${btn} border border-gray-300 hover:bg-gray-50`} onClick={() => void downloadExcel()} title="Downloads what is on screen as an Excel file">
            Download Excel
          </button>
        </div>
      </div>

      {inLedger.some(needsCost) && (
        <div className="rounded-lg border border-red-600 bg-red-50 px-3 py-2 text-sm font-bold text-red-700">
          {inLedger.filter(needsCost).length} line{inLedger.filter(needsCost).length === 1 ? "" : "s"} still need the vendor cost per case - enter it in the red box.
        </div>
      )}

      {error && <div className="rounded border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</div>}

      {panel === "add" && (
        <AddLinePanel
          ledger={ledger}
          rates={rates}
          commodities={commodities}
          onAdded={(l) => {
            setLines((prev) => [...prev, l]);
            setPanel("");
          }}
          onError={setError}
        />
      )}
      {panel === "rates" && (
        <RatesPanel
          rates={rates}
          setRates={setRates}
          onError={setError}
          onChanged={() => router.refresh()}
        />
      )}
      {panel === "import" && <ImportPanel onDone={() => router.refresh()} />}
      {panel === "orders" && (
        <OrdersPdfPanel
          onAdded={(added, removedIds, m) => {
            const gone = new Set(removedIds);
            setLines((prev) => [...prev.filter((l) => !gone.has(l.id)), ...added]);
            setLedger("hb");
            setMonth(m);
            router.refresh();
          }}
        />
      )}

      <div className="grid grid-cols-2 gap-3 md:grid-cols-6">
        {[
          ["Cases", totals.cases.toLocaleString("en-US")],
          ["Total sale", fmtMoney(totals.sale)],
          [ledger === "hb" ? "Gross profit" : "Net profit", fmtMoney(totals.a)],
          [ledger === "hb" ? "HB share (40%)" : "HBW share (40%)", fmtMoney(totals.b)],
          [ledger === "hb" ? "HBW share (60%)" : "HBI share (60%)", fmtMoney(totals.c)],
          [ledger === "hb" ? "Invoice to HBW" : "Invoice to HBI", fmtMoney(totals.invoice)],
        ].map(([label, v]) => (
          <div key={label} className="rounded-lg border border-gray-200 bg-white px-3 py-2">
            <div className="text-xs text-gray-500">{label}</div>
            <div className="text-lg font-semibold tabular-nums text-gray-900">{v}</div>
          </div>
        ))}
      </div>

      <datalist id="hbw-commodities">
        {commodities.map((c) => (
          <option key={c} value={c} />
        ))}
      </datalist>

      <div className="overflow-x-auto rounded-lg border border-gray-200 bg-white">
        <table className="min-w-full text-[13px]">
          <thead className="bg-gray-50 text-xs uppercase text-gray-500">
            <tr>
              {cols.map((c, i) => (
                <th key={i} className={`whitespace-normal align-bottom px-1.5 py-1 text-[10px] leading-tight ${c.k === "calc" || (c.k === "edit" && c.kind === "num") ? "text-right" : "text-left"} ${c.k === "calc" ? "bg-green-50" : ""}`}>
                  {c.label}
                </th>
              ))}
                          </tr>
          </thead>
          <tbody>
            {groups.length === 0 && (
              <tr>
                <td colSpan={cols.length} className="px-3 py-8 text-center text-gray-500">
                  Nothing here yet - add a line or import the workbook.
                </td>
              </tr>
            )}
            {groups.map((g) => {
              return (
                <Fragment key={g.key}>
                  {g.lines.map((l) => (
                    <tr key={l.id} className={`border-t border-gray-100 ${statusBadge[l.status]}`}>
                      {l.status === "void" ? (
                        <>
                          {cols.slice(0, LEAD[ledger]).map((c, i) => renderCell(l, c, i))}
                          <td colSpan={cols.length - LEAD[ledger]} className="px-2 py-0 text-xs font-semibold tracking-wide text-gray-400">
                            VOID
                          </td>
                        </>
                      ) : (
                        cols.map((c, i) => renderCell(l, c, i))
                      )}
                    </tr>
                  ))}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
      {menu &&
        (() => {
          const l = lines.find((x) => x.id === menu.id);
          if (!l) return null;
          const item = "block w-full px-3 py-1 text-left text-xs hover:bg-gray-100";
          return (
            <>
              <div className="fixed inset-0 z-40" onClick={() => setMenu(null)} />
              <div className="fixed z-50 w-44 overflow-hidden rounded-lg border border-gray-200 bg-white py-1 shadow-lg" style={{ left: menu.x, top: menu.y }}>
                {(["active", "void", "freight_only"] as const).map((st) => (
                  <button
                    key={st}
                    className={`${item} ${l.status === st ? "font-semibold text-green-700" : ""}`}
                    onClick={() => {
                      void patch(l.id, { status: st });
                      setMenu(null);
                    }}
                  >
                    {st === "active" ? "Active" : st === "void" ? "Void" : "Freight only"}
                  </button>
                ))}
                {ledger === "hb" && l.status === "active" && (
                  <button
                    className={item}
                    onClick={() => {
                      refreshFees(l);
                      setMenu(null);
                    }}
                  >
                    ↻ Re-fill fees from rate
                  </button>
                )}
                <button
                  className={`${item} text-red-600`}
                  onClick={() => {
                    setMenu(null);
                    void remove(l);
                  }}
                >
                  ✕ Delete line
                </button>
              </div>
            </>
          );
        })()}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------

function AddLinePanel({
  ledger,
  rates,
  commodities,
  onAdded,
  onError,
}: {
  ledger: HbwLedger;
  rates: HbwRate[];
  commodities: string[];
  onAdded: (l: HbwLine) => void;
  onError: (m: string | null) => void;
}) {
  const [f, setF] = useState<Record<string, string>>({ date: new Date().toISOString().slice(0, 10), source: "Grower", cooling: "" });
  const [busy, setBusy] = useState(false);
  const set = (k: string, v: string) => setF((p) => ({ ...p, [k]: v }));
  const num = (k: string) => {
    const p = parseNum(f[k] ?? "");
    return p === "bad" ? null : p;
  };
  const rateGroup = f.rate ?? guessRateGroup(f.commodity ?? "", rates.map((r) => r.name)) ?? "";
  const rate = rates.find((r) => r.name === rateGroup);
  const fees = feesFromRate(rate, num("cases"));

  async function submit() {
    if (!f.commodity?.trim() || !num("cases")) {
      onError("Enter the commodity and the cases.");
      return;
    }
    if (f.source === "PUR" && !num(ledger === "hb" ? "cost" : "unit")) {
      onError("A purchase-order (PUR) line needs the real cost of the product - what HBI paid the vendor per case.");
      return;
    }
    setBusy(true);
    onError(null);
    try {
      const base: HbwLinePatch = {
        order_ref: f.order?.trim() || null,
        po_ref: f.po?.trim() || null,
        so_ref: f.so?.trim() || null,
        sale_date: f.date || null,
        cases: num("cases"),
        commodity: f.commodity.trim(),
        source: f.source,
        price: num("price"),
        notes: f.notes?.trim() || null,
        freight_cost: f.source === "PUR" ? num("freight") : null,
        warehouse_cost: f.source === "PUR" ? num("whse") : null,
      };
      const row =
        ledger === "hb"
          ? await addHbwLine("hb", { ...base, rate_group: rateGroup || null, ...(f.source === "PUR" ? { customs: null, qc: null, admin: fees.admin, in_out: fees.in_out } : fees), product_cost: f.source === "PUR" ? num("cost") : null, temp_recorder: num("temp"), other_expenses: num("other") })
          : await addHbwLine("hbi", {
              ...base,
              so2_ref: f.so2?.trim() || null,
              unit_price: num("unit"),
              additional_charges: num("extra"),
              cooling_carton: f.cooling === "" ? null : f.cooling === "yes",
            });
      const n = (v: unknown) => (v === null || v === undefined ? null : Number(v));
      const r = row as Record<string, unknown>;
      onAdded({
        ...(r as unknown as HbwLine),
        cases: n(r.cases),
        price: n(r.price),
        customs: n(r.customs),
        qc: n(r.qc),
        admin: n(r.admin),
        in_out: n(r.in_out),
        temp_recorder: n(r.temp_recorder),
        other_expenses: n(r.other_expenses),
        product_cost: n(r.product_cost),
        freight_cost: n(r.freight_cost),
        warehouse_cost: n(r.warehouse_cost),
        unit_price: n(r.unit_price),
        additional_charges: n(r.additional_charges),
      });
    } catch (e) {
      onError(e instanceof Error ? e.message : "Could not add the line.");
    } finally {
      setBusy(false);
    }
  }

  const field = (k: string, label: string, props: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <label className="text-xs text-gray-500">
      {label}
      <input className={`${fieldCls} mt-0.5 block w-full text-gray-900`} value={f[k] ?? ""} onChange={(e) => set(k, e.target.value)} {...props} />
    </label>
  );

  const costField = (k: string, label: string) => (
    <label className="col-span-2 text-xs font-bold text-red-700">
      {label}
      <input
        className="mt-0.5 block w-full rounded border border-red-600 bg-red-50 px-2 py-1 text-sm font-bold text-red-700 focus:outline-none"
        inputMode="decimal"
        value={f[k] ?? ""}
        onChange={(e) => set(k, e.target.value)}
      />
    </label>
  );

  return (
    <div className="space-y-3 rounded-lg border border-gray-200 bg-white p-4">
      <div className="font-semibold text-gray-900">Add a line - {ledger === "hb" ? "HB → HBW" : "HBW → HBI"}</div>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-6">
        {field("order", ledger === "hb" ? "HB Order #" : "HBW SO #")}
        {field("po", "HB Inc PO #")}
        {ledger === "hb" ? field("so", "HBW SO #") : field("so", "HBI PO #")}
        {ledger === "hbi" && field("so2", "HBI SO #")}
        {field("date", "Date", { type: "date" })}
        {field("cases", "Cases", { inputMode: "decimal" })}
        <label className="text-xs text-gray-500">
          Source
          <select className={`${fieldCls} mt-0.5 block w-full text-gray-900`} value={f.source} onChange={(e) => set("source", e.target.value)}>
            <option>Grower</option>
            <option>PUR</option>
          </select>
        </label>
        {field("commodity", "Commodity", { list: "hbw-add-commodities" })}
        {field("price", ledger === "hb" ? "HBW Price" : "HBI FOB Price", { inputMode: "decimal" })}
        {ledger === "hb" ? (
          <>
            <label className="text-xs text-gray-500">
              Fees from
              <select className={`${fieldCls} mt-0.5 block w-full text-gray-900`} value={rateGroup} onChange={(e) => set("rate", e.target.value)}>
                <option value="">-</option>
                {rates.map((r) => (
                  <option key={r.id}>{r.name}</option>
                ))}
              </select>
            </label>
            {f.source === "PUR" && costField("cost", "VENDOR COST PER CASE (required)")}
            {field("temp", "Temp recorder", { inputMode: "decimal" })}
            {field("other", "Other expenses", { inputMode: "decimal" })}
          </>
        ) : (
          <>
            {f.source === "PUR" ? costField("unit", "VENDOR COST PER CASE (required)") : field("unit", "HBW PO Price", { inputMode: "decimal" })}
            {field("extra", "Additional charges", { inputMode: "decimal" })}
            <label className="text-xs text-gray-500">
              Cooling & Carton
              <select className={`${fieldCls} mt-0.5 block w-full text-gray-900`} value={f.cooling} onChange={(e) => set("cooling", e.target.value)}>
                <option value="">-</option>
                <option value="yes">Yes</option>
                <option value="no">No</option>
              </select>
            </label>
          </>
        )}
        {f.source === "PUR" && field("freight", "Freight cost $ (optional)", { inputMode: "decimal" })}
        {f.source === "PUR" && field("whse", "Warehouse cost $ (optional)", { inputMode: "decimal" })}
        {field("notes", "Notes")}
      </div>
      <datalist id="hbw-add-commodities">
        {commodities.map((c) => (
          <option key={c} value={c} />
        ))}
      </datalist>
      {ledger === "hb" && (
        <div className="text-xs text-gray-500">
          {f.source === "PUR" ? (
            <>Fees: Admin {fmtMoney(fees.admin) || "-"} · In &amp; Out {fmtMoney(fees.in_out) || "-"} - no Customs or QC on a purchase-order line (editable on the line afterwards)</>
          ) : (
            <>Fees: Customs {fmtMoney(fees.customs) || "-"} · QC {fmtMoney(fees.qc) || "-"} · Admin {fmtMoney(fees.admin) || "-"} · In &amp; Out {fmtMoney(fees.in_out) || "-"} (editable on the line afterwards)</>
          )}
        </div>
      )}
      <button disabled={busy} className={`${btn} bg-green-700 text-white hover:bg-green-800 disabled:opacity-50`} onClick={() => void submit()}>
        {busy ? "Adding..." : "Add line"}
      </button>
    </div>
  );
}

function RatesPanel({
  rates,
  setRates,
  onError,
  onChanged,
}: {
  rates: HbwRate[];
  setRates: React.Dispatch<React.SetStateAction<HbwRate[]>>;
  onError: (m: string | null) => void;
  onChanged: () => void;
}) {
  const [name, setName] = useState("");

  async function save(r: HbwRate, field: "customs" | "qc" | "admin" | "in_out", v: string) {
    const p = parseNum(v);
    if (p === "bad" || p === null) return;
    setRates((prev) => prev.map((x) => (x.id === r.id ? { ...x, [field]: p } : x)));
    try {
      await saveHbwRate(r.id, { [field]: p });
    } catch (e) {
      onError(e instanceof Error ? e.message : "Could not save.");
    }
  }

  return (
    <div className="space-y-3 rounded-lg border border-gray-200 bg-white p-4">
      <div>
        <div className="font-semibold text-gray-900">Fee rates (per case)</div>
        <div className="text-xs text-gray-500">Pre-fill Customs, QC, Admin and In &amp; Out on a new HB → HBW line (Grower source). Changing a rate doesn&apos;t touch lines already entered.</div>
      </div>
      <table className="text-sm">
        <thead className="text-xs uppercase text-gray-500">
          <tr>
            <th className="px-2 py-1 text-left">Commodity</th>
            <th className="px-2 py-1 text-right">Customs</th>
            <th className="px-2 py-1 text-right">QC</th>
            <th className="px-2 py-1 text-right">Admin</th>
            <th className="px-2 py-1 text-right">In &amp; Out</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {rates.map((r) => (
            <tr key={r.id} className="border-t border-gray-100">
              <td className="px-2 py-0.5">{r.name}</td>
              {(["customs", "qc", "admin", "in_out"] as const).map((k) => (
                <td key={k} className="px-0.5 py-0">
                  <input key={r[k]} defaultValue={r[k]} inputMode="decimal" className={`${inputCls} w-20 text-right tabular-nums`} onBlur={(e) => void save(r, k, e.target.value)} />
                </td>
              ))}
              <td className="px-2">
                <button
                  className="text-gray-400 hover:text-red-600"
                  title="Remove"
                  onClick={async () => {
                    if (!confirm(`Remove the ${r.name} rate? Lines already entered keep their fees.`)) return;
                    try {
                      await deleteHbwRate(r.id);
                      setRates((prev) => prev.filter((x) => x.id !== r.id));
                      onChanged();
                    } catch (e) {
                      onError(e instanceof Error ? e.message : "Could not remove.");
                    }
                  }}
                >
                  ✕
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="flex gap-2">
        <input className={`${fieldCls} w-56`} placeholder="New commodity (e.g. Cabbage)" value={name} onChange={(e) => setName(e.target.value)} />
        <button
          className={`${btn} border border-gray-300 hover:bg-gray-50`}
          onClick={async () => {
            try {
              await addHbwRate(name);
              setName("");
              onChanged();
            } catch (e) {
              onError(e instanceof Error ? e.message : "Could not add.");
            }
          }}
        >
          Add rate
        </button>
      </div>
      <div className="text-xs text-gray-400">New commodities appear here after the page refreshes (set their rates then).</div>
    </div>
  );
}

// Upload the iSolve "Orders - Data" PDF (Harvest Best Inc -> HBW): shows every order line, then adds the ticked ones to the chosen month.
// Grower code 800 is a purchase (PUR); every other code is a grower.
function OrdersPdfPanel({ onAdded }: { onAdded: (lines: HbwLine[], removedIds: string[], month: string) => void }) {
  const [preview, setPreview] = useState<HbwOrdersPreview | null>(null);
  const [ticked, setTicked] = useState<Set<string>>(new Set());
  const [month, setMonth] = useState("");
  const [removeEarlier, setRemoveEarlier] = useState(true);
  const [fillPo, setFillPo] = useState(true);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  // The chosen month: 14 months back and 2 ahead.
  const monthOptions = useMemo(() => {
    const out: string[] = [];
    const now = new Date();
    for (let i = -2; i <= 14; i++) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      out.push(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`);
    }
    if (preview?.suggestedMonth && !out.includes(preview.suggestedMonth)) out.push(preview.suggestedMonth);
    return out.sort().reverse();
  }, [preview]);

  async function read(file: File | null) {
    setPreview(null);
    setDone(null);
    setErr(null);
    if (!file) return;
    setBusy(true);
    try {
      const fd = new FormData();
      fd.set("file", file);
      const p = await readHbwOrdersPdf(fd);
      setPreview(p);
      setMonth(p.suggestedMonth ?? "");
      setRemoveEarlier(true);
      setFillPo(true);
      setTicked(new Set(p.lines.filter((l) => !l.duplicate).map((l) => l.key)));
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not read that file.");
    } finally {
      setBusy(false);
    }
  }

  const plain = (l: HbwOrdersPreview["lines"][number]) => ({ order_no: l.order_no, ship_date: l.ship_date, source: l.source, grower: l.grower, document: l.document, commodity: l.commodity, qty: l.qty, unit_price: l.unit_price, amount: l.amount });

  async function add() {
    if (!preview) return;
    setBusy(true);
    setErr(null);
    try {
      const picked = preview.lines.filter((l) => ticked.has(l.key));
      const r = await addHbwOrders({
        month,
        removeEarlier: removeEarlier && preview.earlierLines > 0,
        lines: picked.map(plain),
        fillPo: fillPo ? preview.lines.filter((l) => l.duplicate).map(plain) : [],
      });
      setDone(
        `Added ${r.inserted} line${r.inserted === 1 ? "" : "s"} to ${monthLabel(month)}${r.skipped ? ` (${r.skipped} skipped - already on the sheet)` : ""}${r.poFilled ? `; filled in the HB Inc PO # on ${r.poFilled} line${r.poFilled === 1 ? "" : "s"} already on the sheet` : ""}${r.removedIds.length ? `; removed ${r.removedIds.length} blank line${r.removedIds.length === 1 ? "" : "s"} from the earlier upload` : ""}. Purchase lines still need the vendor cost per case.`,
      );
      setPreview(null);
      onAdded(r.lines, r.removedIds, month);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not add the lines.");
    } finally {
      setBusy(false);
    }
  }

  const picked = preview ? preview.lines.filter((l) => ticked.has(l.key)) : [];
  const sum = (xs: HbwOrdersPreview["lines"], f: (l: HbwOrdersPreview["lines"][number]) => number) => xs.reduce((a, l) => a + f(l), 0);
  const purchases = picked.filter((l) => l.source === "PUR");
  const growers = picked.filter((l) => l.source !== "PUR");

  return (
    <div className="space-y-3 rounded-lg border border-gray-200 bg-white p-4">
      <div>
        <div className="font-semibold text-gray-900">Upload the HBW orders report</div>
        <div className="text-xs text-gray-500">
          The iSolve &quot;Orders - Data&quot; PDF for Harvest Best West. Each line becomes a line on the HB → HBW sheet in the month you pick, with the order number, commodity, cases and price. Grower code 800 is a purchase (PUR); every other code is a grower. Lines already on the sheet are skipped.
        </div>
      </div>
      <input type="file" accept="application/pdf,.pdf" disabled={busy} onChange={(e) => void read(e.target.files?.[0] ?? null)} className="text-sm" />
      {busy && !preview && <div className="text-sm text-gray-500">Working...</div>}
      {err && <div className="text-sm text-red-600">{err}</div>}
      {done && <div className="text-sm text-green-700">{done}</div>}
      {preview && (
        <>
          <div className="text-xs text-gray-600">
            {preview.lines.length} lines in the report: {preview.lines.filter((l) => l.source === "PUR").length} purchases, {preview.lines.filter((l) => l.source !== "PUR").length} growers. {sum(preview.lines, (l) => l.qty).toLocaleString("en-US")} cases, $
            {fmtMoney(sum(preview.lines, (l) => l.amount))}.
          </div>
          <div className="max-h-96 overflow-y-auto rounded border border-gray-200">
            <table className="w-full text-sm">
              <thead className="sticky top-0 bg-gray-50 text-left text-xs text-gray-500">
                <tr>
                  <th className="px-2 py-1.5">
                    <input
                      type="checkbox"
                      checked={preview.lines.filter((l) => !l.duplicate).every((l) => ticked.has(l.key))}
                      onChange={(e) => setTicked(e.target.checked ? new Set(preview.lines.filter((l) => !l.duplicate).map((l) => l.key)) : new Set())}
                    />
                  </th>
                  <th className="px-2 py-1.5">Order #</th>
                  <th className="px-2 py-1.5">Ship date</th>
                  <th className="px-2 py-1.5">Source</th>
                  <th className="px-2 py-1.5">Commodity</th>
                  <th className="px-2 py-1.5 text-right">Cases</th>
                  <th className="px-2 py-1.5 text-right">Price</th>
                  <th className="px-2 py-1.5 text-right">Amount</th>
                  <th className="px-2 py-1.5" />
                </tr>
              </thead>
              <tbody>
                {preview.lines.map((l) => (
                  <tr key={l.key} className={`border-t border-gray-100 ${l.duplicate ? "text-gray-400" : "text-gray-900"}`}>
                    <td className="px-2 py-1">
                      <input
                        type="checkbox"
                        checked={ticked.has(l.key)}
                        disabled={l.duplicate}
                        onChange={(e) =>
                          setTicked((p) => {
                            const n = new Set(p);
                            if (e.target.checked) n.add(l.key);
                            else n.delete(l.key);
                            return n;
                          })
                        }
                      />
                    </td>
                    <td className="px-2 py-1">{l.order_no.replace(/^0+(?=\d)/, "")}</td>
                    <td className="px-2 py-1">{fmtD(l.ship_date)}</td>
                    <td className="px-2 py-1">
                      <span className={`rounded px-1.5 py-0.5 text-xs font-medium ${l.source === "PUR" ? "bg-amber-100 text-amber-800" : "bg-green-100 text-green-800"}`}>{l.source === "PUR" ? "Purchase" : `Grower ${l.grower}`}</span>
                    </td>
                    <td className="px-2 py-1">{l.commodity}</td>
                    <td className="px-2 py-1 text-right">{l.qty.toLocaleString("en-US")}</td>
                    <td className="px-2 py-1 text-right">{l.unit_price.toFixed(4).replace(/0{1,2}$/, "")}</td>
                    <td className="px-2 py-1 text-right">{fmtMoney(l.amount)}</td>
                    <td className="px-2 py-1 text-xs">{l.duplicate ? "already on the sheet" : ""}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {preview.earlierLines > 0 && (
            <label className="flex items-center gap-2 text-sm text-gray-700">
              <input type="checkbox" checked={removeEarlier} onChange={(e) => setRemoveEarlier(e.target.checked)} />
              Remove the {preview.earlierLines} blank line{preview.earlierLines === 1 ? "" : "s"} the earlier Orders summary upload left for these orders
            </label>
          )}
          {preview.lines.some((l) => l.duplicate) && (
            <label className="flex items-center gap-2 text-sm text-gray-700">
              <input type="checkbox" checked={fillPo} onChange={(e) => setFillPo(e.target.checked)} />
              Fill in the HB Inc PO # (the report&apos;s Document number) on the {preview.lines.filter((l) => l.duplicate).length} line{preview.lines.filter((l) => l.duplicate).length === 1 ? "" : "s"} already on the sheet
            </label>
          )}
          <div className="flex flex-wrap items-center gap-3">
            <label className="flex items-center gap-2 text-sm text-gray-700">
              Add to the month
              <select className={fieldCls} value={month} onChange={(e) => setMonth(e.target.value)}>
                {monthOptions.map((m) => (
                  <option key={m} value={m}>
                    {monthLabel(m)}
                  </option>
                ))}
              </select>
            </label>
            <button disabled={busy || !month || (picked.length === 0 && !(fillPo && preview.lines.some((l) => l.duplicate)))} className={`${btn} bg-green-700 text-white hover:bg-green-800 disabled:opacity-50`} onClick={() => void add()}>
              {busy ? "Adding..." : picked.length === 0 ? "Fill in HB Inc PO #s" : `Add ${picked.length} line${picked.length === 1 ? "" : "s"} (${purchases.length} purchase, ${growers.length} grower - ${sum(picked, (l) => l.qty).toLocaleString("en-US")} cases, $${fmtMoney(sum(picked, (l) => l.amount))})`}
            </button>
          </div>
        </>
      )}
    </div>
  );
}

function ImportPanel({ onDone }: { onDone: () => void }) {
  const [file, setFile] = useState<File | null>(null);
  const [sheets, setSheets] = useState<string[]>(HBW_IMPORT_SHEETS.filter((s) => s !== "October"));
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<HbwImportResult | null>(null);
  const [err, setErr] = useState<string | null>(null);

  async function run() {
    if (!file) return;
    setBusy(true);
    setErr(null);
    setResult(null);
    try {
      const fd = new FormData();
      fd.set("file", file);
      for (const s of sheets) fd.append("sheet", s);
      const r = await importHbwWorkbook(fd);
      setResult(r);
      onDone();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Import failed.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-3 rounded-lg border border-gray-200 bg-white p-4">
      <div>
        <div className="font-semibold text-gray-900">Import the HB-HBW workbook</div>
        <div className="text-xs text-gray-500">
          Reads the entered values from each ticked tab (the January-September tabs go to HB → HBW, &quot;HBW-HBI&quot; to HBW → HBI). Totals and splits are worked out by HOPS, not read from the sheet. Anything already imported is skipped, so it is safe to run twice.
        </div>
      </div>
      <input type="file" accept=".xlsx" onChange={(e) => setFile(e.target.files?.[0] ?? null)} className="text-sm" />
      <div className="flex flex-wrap gap-x-4 gap-y-1">
        {HBW_IMPORT_SHEETS.map((s) => (
          <label key={s} className="flex items-center gap-1.5 text-sm text-gray-700">
            <input type="checkbox" checked={sheets.includes(s)} onChange={(e) => setSheets((p) => (e.target.checked ? [...p, s] : p.filter((x) => x !== s)))} />
            {s}
          </label>
        ))}
      </div>
      <button disabled={!file || busy || sheets.length === 0} className={`${btn} bg-green-700 text-white hover:bg-green-800 disabled:opacity-50`} onClick={() => void run()}>
        {busy ? "Importing..." : "Import"}
      </button>
      {err && <div className="text-sm text-red-600">{err}</div>}
      {result && (
        <div className="text-sm text-green-700">
          Imported {result.inserted} line{result.inserted === 1 ? "" : "s"}
          {result.skipped > 0 ? `, skipped ${result.skipped} already there` : ""}.
          {result.notes.length > 0 && <span className="text-amber-700"> {result.notes.join("; ")}</span>}
        </div>
      )}
    </div>
  );
}
