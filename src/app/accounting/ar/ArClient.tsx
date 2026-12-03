"use client";

import { useEffect, useMemo, useState, type ChangeEvent } from "react";
import { useConfirm } from "@/components/ConfirmProvider";
import HorizontalBarChart from "@/components/HorizontalBarChart";
import { AR_AGING_BUCKETS, arAgeDays, arAgingBucket, type ArAgingBucket } from "@/lib/arAging";
import {
  BUCKET_BADGE,
  DiscrepancyBadge,
  ShortPayBadge,
  creditsSummary,
  DISCREPANCY_BADGE,
  HIGHLIGHT_ROW_CLASS,
  buildGroups,
  buildPlainTextTable,
  buildTableHtml,
  computeArSummaryTotals,
  computeTroubleTotals,
  formatMoney,
  payDiscrepancy,
  type ArSummaryTotals,
  type CustomerGroup,
} from "@/lib/arShared";
import { parseArReportMeta, parsePdfArReport, type ArReportMeta, type ParsedArInvoice } from "@/lib/arReportParse";
import { isArReportText, isPendingToInvoiceText, pendingCustomerCode, pendingCustomerName, pendingInvoicingFrom, planArSync, type PendingInvoicingRow } from "@/lib/arPending";
import { parsePdfPasFiles } from "@/lib/pasFilesParse";
import { formatDate, formatElapsed, formatTimestamp } from "@/lib/dates";
import { copyOrDownloadPng, renderPriceSheetPng, type CanvasBlock } from "@/lib/fobPricing";
import { AR_HIGHLIGHTS, type ArCustomer, type ArHighlight, type ArInvoice, type ArSummarySnapshot } from "@/lib/types";
import { AR_UPLOADER_NAME } from "@/lib/arUpload";
import { deleteArInvoiceRow, extractPdfText, importArReport, logArOpened, saveArBaseline, updateArInvoiceRow } from "./actions";
import ArUploadConfirmModal from "./ArUploadConfirmModal";
import ArUploadPreview, { type PendingInfo } from "./ArUploadPreview";
import { checkReportDate, warningText, type LastReport } from "./uploadCheck";

const field = "w-full rounded border border-gray-300 bg-white px-2 py-1 text-sm text-black";

const AR_HEADERS = [
  "Customer",
  "Invoice #",
  "PO",
  "Invoice Date",
  "Due Date",
  "Doc Amount",
  "Balance",
  "Short/Over Pay",
  "Aging",
  "Last Contact",
  "Notes",
  "Credits Applied",
  "Trouble",
];

function creditsText(invoice: ArInvoice): string {
  const c = creditsSummary(invoice);
  if (!c) return "";
  return [c.paid > 0 && `Paid ${formatMoney(c.paid)}`, c.adjustments !== 0 && `Adjustment ${formatMoney(c.adjustments)}`]
    .filter(Boolean)
    .join(" · ");
}

function arRowValues(invoice: ArInvoice, customerName: string): string[] {
  const bucket = arAgingBucket(invoice);
  const discrepancy = payDiscrepancy(invoice);
  return [
    customerName,
    invoice.invoice_no,
    invoice.po ?? "",
    formatDate(invoice.invoice_date),
    formatDate(invoice.due_date),
    formatMoney(invoice.doc_amount),
    formatMoney(invoice.balance),
    discrepancy ? `${discrepancy.kind === "short" ? "Short" : "Over"} $${discrepancy.amount.toFixed(2)}` : "",
    AR_AGING_BUCKETS.find((b) => b.key === bucket)?.label ?? "",
    invoice.last_contact ? formatDate(invoice.last_contact) : "",
    invoice.notes ?? "",
    creditsText(invoice),
    invoice.trouble_status === "pending" ? "Trouble - claim pending" : invoice.trouble_status === "posted" ? "Trouble Resolved - Adjusted" : "",
  ];
}

// Very visible on purpose - a trouble claim is still open on these ("t").
function TroubleBadge() {
  return (
    <span className="mt-0.5 inline-flex items-center gap-1 whitespace-nowrap rounded bg-red-600 px-1.5 py-0.5 text-[11px] font-bold uppercase tracking-wide text-white">
      ⚠ Trouble
      <span className="font-medium normal-case opacity-90">· claim pending</span>
    </span>
  );
}

// The claim was already reviewed and adjusted ("T") - fine to collect/pay.
function ResolvedBadge() {
  return (
    <span className="mt-0.5 inline-flex items-center gap-1 whitespace-nowrap rounded bg-green-600 px-1.5 py-0.5 text-[11px] font-bold text-white">
      ✓ Trouble Resolved - Adjusted
    </span>
  );
}

interface ChangeMetric {
  key: keyof ArSummaryTotals;
  label: string;
  kind: "money" | "count";
  // Which direction of change is an improvement - null when a change is
  // neither good nor bad (e.g. more customers isn't inherently either).
  good: "up" | "down" | null;
}

const CHANGE_METRICS: ChangeMetric[] = [
  { key: "total", label: "Total Outstanding", kind: "money", good: "down" },
  { key: "customers", label: "Customers", kind: "count", good: null },
  { key: "escalated", label: "Escalated", kind: "count", good: "down" },
  { key: "needsContact", label: "Needs Contact", kind: "count", good: "down" },
  { key: "troubleClaims", label: "Trouble Claims", kind: "count", good: "down" },
  { key: "shortTotal", label: "Short Pay Total", kind: "money", good: "down" },
  { key: "overTotal", label: "Over Pay Total", kind: "money", good: null },
];

function formatMetricValue(n: number, kind: "money" | "count"): string {
  return kind === "money" ? `$${n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : n.toLocaleString();
}

function formatDelta(diff: number, kind: "money" | "count"): string {
  if (diff === 0) return "no change";
  const sign = diff > 0 ? "+" : "-";
  return `${sign}${formatMetricValue(Math.abs(diff), kind)}`;
}

// Compares a manually-set checkpoint (baseline, persisted in
// ar_summary_snapshot - see saveArBaseline) against the current live
// totals, computed fresh every render. Deliberately NOT tied to "the last
// sync" - a sync alone used to silently replace the comparison point,
// which meant the diff you'd just looked at was gone the moment you
// reloaded the page. Now the baseline only moves when someone explicitly
// resets it, so this panel stays meaningful (and available) across visits.
function ChangesPanel({
  baseline,
  current,
  onClose,
}: {
  baseline: ArSummarySnapshot;
  current: ArSummaryTotals;
  onClose: () => void;
}) {
  const now = new Date().toISOString();
  return (
    <div className="space-y-3 rounded-lg border border-black/10 p-4 shadow-sm dark:border-white/10">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-bold text-green-700 dark:text-green-400">Changes Since Baseline</h2>
        <button onClick={onClose} className="text-xs font-medium text-black/50 hover:underline dark:text-white/50">
          Hide
        </button>
      </div>
      <p className="text-xs text-black/50 dark:text-white/50">
        Baseline set {formatTimestamp(baseline.captured_at)} ({formatElapsed(baseline.captured_at, now)} ago)
      </p>
      <div className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
        {CHANGE_METRICS.map((m) => {
          const beforeVal = baseline[SNAPSHOT_KEY[m.key]] as number;
          const afterVal = current[m.key];
          const diff = afterVal - beforeVal;
          const colorClass =
            diff === 0
              ? "text-black/50 dark:text-white/50"
              : m.good === null
                ? "text-blue-600 dark:text-blue-400"
                : (diff > 0) === (m.good === "up")
                  ? "text-green-600 dark:text-green-400"
                  : "text-red-600 dark:text-red-400";
          return (
            <div key={m.key}>
              <p className="text-black/60 dark:text-white/60">{m.label}</p>
              <p className="text-lg font-bold">{formatMetricValue(afterVal, m.kind)}</p>
              <p className={`text-xs font-semibold ${colorClass}`}>{formatDelta(diff, m.kind)}</p>
            </div>
          );
        })}
      </div>
    </div>
  );
}

// ArSummaryTotals (camelCase, computed client/shared) vs ArSummarySnapshot
// (snake_case, the stored row) name a couple of fields differently -
// mapped here rather than renaming one side to match the other's
// convention (each already matches its own domain: JS object vs DB row).
const SNAPSHOT_KEY: Record<keyof ArSummaryTotals, keyof ArSummarySnapshot> = {
  total: "total",
  customers: "customers",
  escalated: "escalated",
  needsContact: "needs_contact",
  troubleClaims: "trouble_claims",
  shortTotal: "short_total",
  overTotal: "over_total",
};

export default function ArClient({
  initialCustomers,
  initialInvoices,
  initialBaseline,
  initialLastReport,
  canUpload,
}: {
  initialCustomers: ArCustomer[];
  initialInvoices: ArInvoice[];
  initialBaseline: ArSummarySnapshot | null;
  initialLastReport: LastReport | null;
  // Only the one person allowed to load a new AR report sees the upload controls.
  canUpload: boolean;
}) {
  const confirm = useConfirm();
  useEffect(() => {
    logArOpened().catch(() => {});
  }, []);
  const [customers, setCustomers] = useState(initialCustomers);
  const [invoices, setInvoices] = useState(initialInvoices);
  const [showUpload, setShowUpload] = useState(canUpload && initialInvoices.length === 0);
  const [previewInvoices, setPreviewInvoices] = useState<ParsedArInvoice[] | null>(null);
  const [parseError, setParseError] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);
  // What the chosen PDF says about itself, the last report on record, and which check pop-up is showing.
  const [previewMeta, setPreviewMeta] = useState<ArReportMeta | null>(null);
  const [previewFile, setPreviewFile] = useState<string | null>(null);
  // The Pending to Invoice PDF chosen together with the AR report: its Invoicing rows (protected from removal) and a summary.
  const [previewPending, setPreviewPending] = useState<PendingInvoicingRow[] | null>(null);
  const [pendingInfo, setPendingInfo] = useState<PendingInfo | null>(null);
  const [lastReport, setLastReport] = useState<LastReport | null>(initialLastReport);
  const [confirmStep, setConfirmStep] = useState<"double" | "triple" | null>(null);
  const [uploadingPdf, setUploadingPdf] = useState(false);
  const [search, setSearch] = useState("");
  const [filterRed, setFilterRed] = useState(false);
  const [filterYellow, setFilterYellow] = useState(false);
  const [filterTrouble, setFilterTrouble] = useState(false);
  const [filter21, setFilter21] = useState(false);
  const [filterShort, setFilterShort] = useState(false);
  const [filterOver, setFilterOver] = useState(false);
  const [sortAlpha, setSortAlpha] = useState(false);
  const [copied, setCopied] = useState(false);
  const [imageStatus, setImageStatus] = useState<string | null>(null);
  const [baseline, setBaseline] = useState(initialBaseline);
  const [showChanges, setShowChanges] = useState(false);
  const [savingBaseline, setSavingBaseline] = useState(false);
  // Collapsed by default - a customer's invoice table only renders once
  // its name is clicked, so scrolling the full customer list (or jumping
  // straight to the one you searched for) doesn't mean paging past every
  // other customer's open table first.
  const [expandedCustomerIds, setExpandedCustomerIds] = useState<Set<string>>(new Set());

  function toggleCustomer(id: string) {
    setExpandedCustomerIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  // Every open invoice is listed below. Ones with a trouble claim still
  // pending ("t") get a red Trouble badge and their own summary box, kept out
  // of the main summary figures. Ones already reviewed and adjusted ("T") are
  // resolved: a green badge, otherwise treated like any other invoice.
  const troubleTotals = useMemo(() => computeTroubleTotals(invoices), [invoices]);
  const nonTroubleInvoices = useMemo(() => invoices.filter((i) => i.trouble_status !== "pending"), [invoices]);

  const totals = useMemo(() => {
    const byBucket = new Map<ArAgingBucket, number>(AR_AGING_BUCKETS.map((b) => [b.key, 0]));
    let total = 0;
    let escalated = 0;
    let needsContact = 0;
    let shortTotal = 0;
    let overTotal = 0;
    for (const inv of nonTroubleInvoices) {
      total += inv.balance;
      byBucket.set(arAgingBucket(inv), (byBucket.get(arAgingBucket(inv)) ?? 0) + inv.balance);
      if (inv.highlight === "red") escalated++;
      if (inv.highlight === "yellow") needsContact++;
      const d = payDiscrepancy(inv);
      if (d) {
        if (d.kind === "short") shortTotal += d.amount;
        else overTotal += d.amount;
      }
    }
    return { total, byBucket, escalated, needsContact, shortTotal, overTotal };
  }, [nonTroubleInvoices]);

  // Same math as `totals` above but in the shared ArSummaryTotals shape,
  // for comparing against the persisted baseline in ChangesPanel.
  const currentSummaryTotals = useMemo(() => computeArSummaryTotals(invoices), [invoices]);

  const highlightFilterActive = filterRed || filterYellow;
  const discrepancyFilterActive = filterShort || filterOver;
  const groups = useMemo(() => {
    const q = search.trim().toLowerCase();
    const all = buildGroups(customers, invoices);
    const filtered = all
      .map((g) => {
        let invs = g.invoices;
        if (filterTrouble) invs = invs.filter((i) => i.trouble_status === "pending");
        // 21+ days old - the 21-40, 41-60 and 61+ aging buckets of the report.
        if (filter21) invs = invs.filter((i) => (arAgeDays(i) ?? 0) >= 21);
        if (highlightFilterActive) {
          invs = invs.filter((i) => (filterRed && i.highlight === "red") || (filterYellow && i.highlight === "yellow"));
        }
        if (discrepancyFilterActive) {
          invs = invs.filter((i) => {
            const d = payDiscrepancy(i);
            return (filterShort && d?.kind === "short") || (filterOver && d?.kind === "over");
          });
        }
        if (q) {
          const nameMatches = g.customer.customer_name.toLowerCase().includes(q) || g.customer.customer_code.toLowerCase().includes(q);
          if (!nameMatches) {
            invs = invs.filter((i) => i.invoice_no.toLowerCase().includes(q) || (i.po ?? "").toLowerCase().includes(q));
          }
        }
        return { ...g, invoices: invs };
      })
      .filter((g) => g.invoices.length > 0);
    // buildGroups orders by balance, largest first; this swaps that for A-Z.
    return sortAlpha
      ? [...filtered].sort((a, b) => a.customer.customer_name.localeCompare(b.customer.customer_name))
      : filtered;
  }, [customers, invoices, search, filterTrouble, filter21, highlightFilterActive, filterRed, filterYellow, discrepancyFilterActive, filterShort, filterOver, sortAlpha]);

  // Both PDFs are chosen together: the AR Aging report and the Pending to Invoice report. Which is which is read
  // from the text of each file, so the order they are picked in doesn't matter.
  async function handlePdfUpload(e: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files ?? []);
    e.target.value = "";
    if (files.length === 0) return;
    setUploadingPdf(true);
    setParseError(null);
    try {
      let arFile: { name: string; text: string } | null = null;
      let ptiFile: { name: string; text: string } | null = null;
      for (const file of files) {
        const formData = new FormData();
        formData.append("file", file);
        const result = await extractPdfText(formData);
        if ("error" in result) {
          setParseError(`Couldn't read ${file.name} (${result.error}). It may be password protected or corrupted - try again.`);
          return;
        }
        if (isArReportText(result.text)) arFile = { name: file.name, text: result.text };
        else if (isPendingToInvoiceText(result.text)) ptiFile = { name: file.name, text: result.text };
      }
      if (!arFile || !ptiFile) {
        setParseError(
          !arFile && !ptiFile
            ? "Neither file looks like the AR Aging Detail or the Orders Pending to Invoice report. Choose both PDFs together."
            : !arFile
              ? "The AR Aging Detail PDF is missing - choose it together with the Pending to Invoice PDF."
              : "The Orders Pending to Invoice PDF is missing - choose it together with the AR Aging PDF, so invoices still in Invoicing aren't removed.",
        );
        setPreviewInvoices(null);
        return;
      }
      const parsed = parsePdfArReport(arFile.text);
      if (parsed.error) {
        setParseError(parsed.error);
        setPreviewInvoices(null);
        return;
      }
      const pti = parsePdfPasFiles(ptiFile.text);
      if (pti.error) {
        setParseError(pti.error);
        setPreviewInvoices(null);
        return;
      }
      const invoicingRows = pendingInvoicingFrom(pti.rows);
      setPreviewInvoices(parsed.invoices);
      setPreviewMeta(parseArReportMeta(arFile.text));
      setPreviewFile(arFile.name);
      setPreviewPending(invoicingRows);
      setPendingInfo({ fileName: ptiFile.name, orders: pti.rows.length, invoicing: invoicingRows.length });
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      setParseError(`Couldn't read that PDF (${detail}). It may be password protected or corrupted - try again.`);
    } finally {
      setUploadingPdf(false);
    }
  }

  const existingInvoiceNos = useMemo(() => new Set(invoices.map((i) => i.invoice_no)), [invoices]);
  const previewSummary = useMemo(() => {
    if (!previewInvoices) return null;
    const addedRows = previewInvoices.filter((r) => !existingInvoiceNos.has(r.invoiceNo));
    const updated = previewInvoices.length - addedRows.length;
    // The same plan the server follows: on neither report = removed; Invoicing on Pending to Invoice = kept / added.
    const plan = planArSync(invoices, previewInvoices.map((r) => r.invoiceNo), previewPending ?? []);
    const gone = plan.remove;
    const nameOf = new Map(customers.map((c) => [c.id, c.customer_name || c.customer_code]));
    const toRow = (i: ArInvoice) => ({
      invoiceNo: i.invoice_no,
      customer: nameOf.get(i.customer_id) ?? "Unknown customer",
      po: i.po,
      dueDate: i.due_date,
      balance: i.balance,
      hasNotes: Boolean((i.notes ?? "").trim() || i.last_contact || (i.highlight && i.highlight !== "none")),
    });
    const keptInvoices = plan.keep.map(toRow).sort((a, b) => a.customer.localeCompare(b.customer) || a.invoiceNo.localeCompare(b.invoiceNo));
    const removedInvoices = gone
      .map((i) => ({
        invoiceNo: i.invoice_no,
        customer: nameOf.get(i.customer_id) ?? "Unknown customer",
        po: i.po,
        dueDate: i.due_date,
        balance: i.balance,
        hasNotes: Boolean((i.notes ?? "").trim() || i.last_contact || (i.highlight && i.highlight !== "none")),
      }))
      .sort((a, b) => a.customer.localeCompare(b.customer) || a.invoiceNo.localeCompare(b.invoiceNo));
    const addedInvoices = addedRows
      .map((r) => ({
        invoiceNo: r.invoiceNo,
        customer: r.customerName || r.customerCode,
        po: r.po,
        invoiceDate: r.invoiceDate,
        dueDate: r.dueDate,
        balance: r.balance,
      }))
      .sort((a, b) => a.customer.localeCompare(b.customer) || a.invoiceNo.localeCompare(b.invoiceNo));
    const fromPending = plan.addFromPending.map((p) => ({
      invoiceNo: p.order_no,
      customer: pendingCustomerName(p.customer) || pendingCustomerCode(p.customer),
      po: p.po || null,
      invoiceDate: p.ship_date ?? p.order_date,
      dueDate: null,
      balance: p.fob_amt ?? 0,
      fromInvoicing: true,
    }));
    const allAdded = [...addedInvoices, ...fromPending].sort((a, b) => a.customer.localeCompare(b.customer) || a.invoiceNo.localeCompare(b.invoiceNo));
    return { added: allAdded.length, updated, removed: gone.length, removedInvoices, addedInvoices: allAdded, keptInvoices };
  }, [previewInvoices, previewPending, existingInvoiceNos, invoices, customers]);

  async function handleConfirmImport() {
    if (!previewInvoices) return;
    setImporting(true);
    try {
      const { customers: newCustomers, invoices: newInvoices } = await importArReport(previewInvoices, previewMeta ? { ...previewMeta, fileName: previewFile } : null, previewPending);
      setCustomers(newCustomers);
      setInvoices(newInvoices);
      if (previewMeta) {
        setLastReport({ report_at: previewMeta.reportAt, uploaded_by: "you", uploaded_at: new Date().toISOString(), file_name: previewFile });
      }
      setPreviewInvoices(null);
      setPreviewMeta(null);
      setPreviewFile(null);
      setPreviewPending(null);
      setPendingInfo(null);
      setConfirmStep(null);
      setShowUpload(false);
    } catch (err) {
      alert(err instanceof Error ? `Couldn't sync: ${err.message}` : "Couldn't sync - try again.");
    } finally {
      setImporting(false);
    }
  }

  async function handleSaveBaseline() {
    if (
      baseline &&
      !(await confirm(
        `Reset the comparison baseline to today's numbers? You won't be able to see changes vs the ${formatTimestamp(baseline.captured_at)} baseline anymore.`,
      ))
    ) {
      return;
    }
    setSavingBaseline(true);
    try {
      const row = await saveArBaseline();
      setBaseline(row);
      setShowChanges(true);
    } finally {
      setSavingBaseline(false);
    }
  }

  function handleCancelPreview() {
    setPreviewInvoices(null);
    setPreviewMeta(null);
    setPreviewFile(null);
    setPreviewPending(null);
    setPendingInfo(null);
    setConfirmStep(null);
    setParseError(null);
  }

  function updateLocal(id: string, patch: Partial<ArInvoice>) {
    setInvoices((prev) => prev.map((i) => (i.id === id ? { ...i, ...patch } : i)));
  }

  function handleFieldSave(id: string, patch: Partial<Pick<ArInvoice, "last_contact" | "notes" | "highlight">>) {
    updateLocal(id, patch);
    updateArInvoiceRow(id, patch).catch(() => {});
  }

  async function handleDelete(id: string) {
    if (!(await confirm("Remove this invoice? (It'll come back on the next import if it's still open in the ERP.)"))) return;
    setInvoices((prev) => prev.filter((i) => i.id !== id));
    await deleteArInvoiceRow(id).catch(() => {});
  }

  const flatRows = useMemo(() => groups.flatMap((g) => g.invoices.map((inv) => arRowValues(inv, g.customer.customer_name))), [groups]);

  async function handleCopyEmail() {
    const html = buildTableHtml("Accounts Receivable", AR_HEADERS, flatRows);
    const text = buildPlainTextTable("Accounts Receivable", AR_HEADERS, flatRows);
    try {
      if (typeof ClipboardItem !== "undefined") {
        await navigator.clipboard.write([
          new ClipboardItem({ "text/html": new Blob([html], { type: "text/html" }), "text/plain": new Blob([text], { type: "text/plain" }) }),
        ]);
      } else {
        await navigator.clipboard.writeText(text);
      }
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      alert("Could not copy to clipboard - your browser may not support it.");
    }
  }

  async function handleCopyImage() {
    try {
      const blocks: CanvasBlock[] = [
        {
          title: "Accounts Receivable",
          headerColor: "#8DC63F",
          columnHeaders: AR_HEADERS,
          rows: flatRows.length > 0 ? flatRows.map((cells) => ({ cells })) : [{ cells: ["Nothing here.", ...Array(AR_HEADERS.length - 1).fill("")] }],
        },
      ];
      const blob = await renderPriceSheetPng({
        title: "Accounts Receivable",
        message: `Total Outstanding: $${totals.total.toFixed(2)}   Escalated: ${totals.escalated}`,
        blocks,
      });
      const result = await copyOrDownloadPng(blob, "accounts-receivable.png");
      setImageStatus(result === "copied" ? "Image copied!" : "Image downloaded!");
      setTimeout(() => setImageStatus(null), 2500);
    } catch {
      alert("Could not create the image - try again.");
    }
  }

  // One customer's breakdown - what's listed under them right now, so any
  // active filter/search applies. The Customer column is dropped (it's the
  // same on every row) and the customer's name becomes the title.
  const [customerCopy, setCustomerCopy] = useState<string | null>(null);
  const activeFilters = [
    filter21 && "21+ Days",
    filterTrouble && "Trouble",
    filterRed && "Escalated",
    filterYellow && "Needs Contact",
    filterShort && "Short Pay",
    filterOver && "Over Pay",
  ].filter(Boolean) as string[];

  function customerTable(g: CustomerGroup) {
    return {
      title: g.customer.customer_name,
      headers: AR_HEADERS.slice(1),
      rows: g.invoices.map((inv) => arRowValues(inv, g.customer.customer_name).slice(1)),
    };
  }

  function flashCustomerCopy(label: string) {
    setCustomerCopy(label);
    setTimeout(() => setCustomerCopy(null), 2000);
  }

  async function handleCopyCustomerEmail(g: CustomerGroup) {
    const { title, headers, rows } = customerTable(g);
    const html = buildTableHtml(title, headers, rows);
    const text = buildPlainTextTable(title, headers, rows);
    try {
      if (typeof ClipboardItem !== "undefined") {
        await navigator.clipboard.write([
          new ClipboardItem({ "text/html": new Blob([html], { type: "text/html" }), "text/plain": new Blob([text], { type: "text/plain" }) }),
        ]);
      } else {
        await navigator.clipboard.writeText(text);
      }
      flashCustomerCopy(`${g.customer.id}:email`);
    } catch {
      alert("Could not copy to clipboard - your browser may not support it.");
    }
  }

  async function handleCopyCustomerImage(g: CustomerGroup) {
    const { title, headers, rows } = customerTable(g);
    try {
      const blob = await renderPriceSheetPng({
        title,
        message: [
          `Balance: $${g.totalBalance.toFixed(2)}`,
          `${g.invoices.length} invoice${g.invoices.length === 1 ? "" : "s"}`,
          activeFilters.length > 0 ? `Filtered: ${activeFilters.join(", ")}` : "",
        ]
          .filter(Boolean)
          .join("   "),
        blocks: [{ title, headerColor: "#8DC63F", columnHeaders: headers, rows: rows.map((cells) => ({ cells })) }],
      });
      const result = await copyOrDownloadPng(blob, `${title.replace(/[^A-Za-z0-9]+/g, "-")}-ar.png`);
      flashCustomerCopy(`${g.customer.id}:${result === "copied" ? "image" : "downloaded"}`);
    } catch {
      alert("Could not create the image - try again.");
    }
  }

  const bucketChartData = AR_AGING_BUCKETS.map((b) => ({ label: b.label, value: totals.byBucket.get(b.key) ?? 0 }));

  // The upload safety checks: the report's own date against the last report loaded.
  const dateWarning = previewMeta && lastReport ? checkReportDate(previewMeta.reportAt, lastReport) : null;
  const missingDate = !!previewMeta && !previewMeta.reportAt;
  const previewPanel =
    previewInvoices && previewSummary && previewMeta ? (
      <ArUploadPreview
        fileName={previewFile}
        meta={previewMeta}
        invoices={previewInvoices}
        summary={previewSummary}
        existingCount={invoices.length}
        lastReport={lastReport}
        highlightWarning={!!dateWarning || missingDate}
        pendingInfo={pendingInfo}
      />
    ) : null;
  const confirmWarnings = [
    ...(missingDate ? ["Could not find a report date in this PDF - make sure it is the AR Aging Detail by Customer export."] : []),
    ...(confirmStep === "triple" && dateWarning && lastReport ? [warningText(dateWarning, lastReport)] : []),
  ];

  return (
    <div className="relative left-1/2 right-1/2 -mx-[50vw] w-screen lg:mx-[calc(7.5rem-50vw)] lg:w-[calc(100vw-15rem)] px-4 sm:px-8">
      {confirmStep && previewPanel && (
        <ArUploadConfirmModal
          key={confirmStep}
          level={confirmStep}
          warnings={confirmWarnings}
          preview={previewPanel}
          busy={importing}
          onCancel={() => setConfirmStep(null)}
          onConfirm={() => {
            // A date that is too close to (or older than) the last report gets a second, stricter check.
            if (confirmStep === "double" && dateWarning) setConfirmStep("triple");
            else void handleConfirmImport();
          }}
        />
      )}
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h1 className="text-2xl font-bold">Accounts Receivable</h1>
          <div className="flex flex-wrap gap-2">
            <button onClick={handleCopyEmail} className="rounded-md bg-green-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-green-700">
              {copied ? "Copied!" : "Copy for Email"}
            </button>
            <button onClick={handleCopyImage} className="rounded-md bg-teal-700 px-3 py-1.5 text-sm font-medium text-white hover:bg-teal-800">
              {imageStatus ?? "Copy as Image"}
            </button>
            <button
              onClick={() => setShowChanges((s) => !s)}
              disabled={!baseline}
              title={baseline ? undefined : "Save a baseline first"}
              className="rounded-md border border-gray-300 px-3 py-1.5 text-sm font-medium hover:bg-black/5 disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent dark:border-white/20 dark:hover:bg-white/10"
            >
              {showChanges ? "Hide Changes" : "Show Changes"}
            </button>
            <button
              onClick={handleSaveBaseline}
              disabled={savingBaseline}
              title={baseline ? "Reset the comparison point to today's numbers" : "Start tracking changes from today's numbers"}
              className="rounded-md border border-gray-300 px-3 py-1.5 text-sm font-medium hover:bg-black/5 disabled:opacity-60 dark:border-white/20 dark:hover:bg-white/10"
            >
              {savingBaseline ? "Saving..." : baseline ? "Reset Baseline" : "Set Baseline"}
            </button>
            {canUpload ? (
            <button
              onClick={() => setShowUpload((s) => !s)}
              className="rounded-md border border-gray-300 px-3 py-1.5 text-sm font-medium hover:bg-black/5 dark:border-white/20 dark:hover:bg-white/10"
            >
              {showUpload ? "Hide upload" : "Upload PDF"}
            </button>
            ) : (
              <span title="Uploading a new AR report is limited to one person" className="rounded-md bg-black/5 px-3 py-1.5 text-xs font-medium text-black/60 dark:bg-white/10 dark:text-white/60">
                🔒 Only {AR_UPLOADER_NAME} uploads the AR report
              </span>
            )}
          </div>
        </div>

        {showChanges && baseline && (
          <ChangesPanel baseline={baseline} current={currentSummaryTotals} onClose={() => setShowChanges(false)} />
        )}

        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <div className="space-y-3 rounded-lg border border-black/10 p-4 shadow-sm dark:border-white/10">
            <h2 className="text-sm font-bold text-green-700 dark:text-green-400">Summary</h2>
            <div className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-3">
              <div>
                <p className="text-black/60 dark:text-white/60">Total Outstanding</p>
                <p className="text-xl font-bold">${totals.total.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</p>
              </div>
              <div>
                <p className="text-black/60 dark:text-white/60">Customers</p>
                <p className="text-xl font-bold">{groups.filter((g) => g.invoices.some((i) => i.trouble_status !== "pending")).length}</p>
              </div>
              <div>
                <p className="text-black/60 dark:text-white/60">Escalated</p>
                <p className="text-xl font-bold text-red-600 dark:text-red-400">{totals.escalated}</p>
              </div>
              <div>
                <p className="text-black/60 dark:text-white/60">Short Pay Total</p>
                <p className="text-xl font-bold text-amber-600 dark:text-amber-400">${totals.shortTotal.toFixed(2)}</p>
              </div>
              <div>
                <p className="text-black/60 dark:text-white/60">Over Pay Total</p>
                <p className="text-xl font-bold text-purple-600 dark:text-purple-400">${totals.overTotal.toFixed(2)}</p>
              </div>
            </div>
          </div>
          <div className="space-y-3 rounded-lg border border-black/10 p-4 shadow-sm dark:border-white/10">
            <h2 className="text-sm font-bold text-green-700 dark:text-green-400">Outstanding by Aging Bucket</h2>
            <HorizontalBarChart data={bucketChartData} formatValue={(v) => `$${Math.round(v).toLocaleString()}`} />
          </div>
        </div>

        {troubleTotals.count > 0 && (
          <div className="space-y-3 rounded-lg border-2 border-red-600 p-4 shadow-sm">
            <h2 className="text-sm font-bold text-red-600 dark:text-red-400">⚠ Trouble Invoices - claim pending (not included in the summary above)</h2>
            <div className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
              <div>
                <p className="text-black/60 dark:text-white/60">Outstanding Troubles</p>
                <p className="text-xl font-bold text-red-600 dark:text-red-400">
                  ${troubleTotals.total.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </p>
              </div>
              <div>
                <p className="text-black/60 dark:text-white/60">Trouble Invoices</p>
                <p className="text-xl font-bold text-red-600 dark:text-red-400">{troubleTotals.count}</p>
              </div>
              <div>
                <p className="text-black/60 dark:text-white/60">Short Pay Total</p>
                <p className="text-xl font-bold text-amber-600 dark:text-amber-400">${troubleTotals.shortTotal.toFixed(2)}</p>
              </div>
              <div>
                <p className="text-black/60 dark:text-white/60">Over Pay Total</p>
                <p className="text-xl font-bold text-purple-600 dark:text-purple-400">${troubleTotals.overTotal.toFixed(2)}</p>
              </div>
            </div>
          </div>
        )}

        {canUpload && showUpload && (
          <div className="space-y-3 rounded-lg border border-black/10 p-4 dark:border-white/10">
            <p className="text-sm text-black/60 dark:text-white/60">
              Choose <b>both</b> PDFs together: the whole &quot;AR Aging Detail by Customer&quot; export and the &quot;Orders
              Pending to Invoice&quot; report. This syncs the list: balances/dates refresh, an invoice that&apos;s on neither
              report is removed (paid off), one still <b>Invoicing</b> on Pending to Invoice stays with its notes (and is
              added if it&apos;s new), and any Last Contact/Notes/Highlight on a still-open invoice is kept.
            </p>
            {parseError && <p className="text-sm text-red-600">{parseError}</p>}
            {!previewInvoices && (
              <label className="inline-block cursor-pointer rounded-md bg-green-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-green-700">
                {uploadingPdf ? "Reading PDFs..." : "Choose both PDFs (AR + Pending to Invoice)"}
                <input type="file" accept="application/pdf" multiple onChange={handlePdfUpload} disabled={uploadingPdf} className="hidden" />
              </label>
            )}
            {previewInvoices && previewSummary && previewMeta && (
              <div className="space-y-3">
                {previewPanel}
                <p className="text-xs text-black/60 dark:text-white/60">
                  Last Contact, Notes and Highlight on every invoice that stays on the report are kept as they are.
                </p>
                <div className="flex gap-2">
                  <button
                    onClick={() => setConfirmStep("double")}
                    disabled={importing}
                    className="rounded-md bg-green-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-green-700 disabled:opacity-60"
                  >
                    Confirm &amp; Sync
                  </button>
                  <button
                    onClick={handleCancelPreview}
                    className="rounded-md px-3 py-1.5 text-sm font-medium text-black/60 hover:bg-black/5 dark:text-white/60 dark:hover:bg-white/10"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        <div className="flex flex-wrap items-center gap-4 rounded-md bg-black/5 px-3 py-2 text-sm dark:bg-white/5">
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search customer, invoice #, or PO..."
            className="w-64 rounded-md border border-gray-300 bg-white px-2 py-1.5 text-sm text-black"
          />
          <span className="font-medium text-black/60 dark:text-white/60">Filter:</span>
          <label className="flex items-center gap-1.5">
            <input type="checkbox" checked={filterRed} onChange={(e) => setFilterRed(e.target.checked)} />
            Escalated
          </label>
          <label className="flex items-center gap-1.5">
            <input type="checkbox" checked={filterYellow} onChange={(e) => setFilterYellow(e.target.checked)} />
            Needs Contact
          </label>
          <label className="flex items-center gap-1.5">
            <input type="checkbox" checked={filter21} onChange={(e) => setFilter21(e.target.checked)} />
            21+ Days
          </label>
          <label className="flex items-center gap-1.5">
            <input type="checkbox" checked={filterTrouble} onChange={(e) => setFilterTrouble(e.target.checked)} />
            Trouble
          </label>
          <label className="flex items-center gap-1.5">
            <input type="checkbox" checked={filterShort} onChange={(e) => setFilterShort(e.target.checked)} />
            Short Pay
          </label>
          <label className="flex items-center gap-1.5">
            <input type="checkbox" checked={filterOver} onChange={(e) => setFilterOver(e.target.checked)} />
            Over Pay
          </label>
          <label className="flex items-center gap-1.5 border-l border-black/15 pl-4 dark:border-white/20">
            <input type="checkbox" checked={sortAlpha} onChange={(e) => setSortAlpha(e.target.checked)} />
            Sort A-Z
          </label>
        </div>

        <div className="space-y-4">
          {groups.length === 0 && (
            <p className="rounded-lg border border-black/10 p-4 text-center text-sm text-black/40 dark:border-white/10 dark:text-white/40">
              {invoices.length === 0 ? "No open invoices yet - upload the AR Aging report PDF above." : "Nothing matches the current search/filter."}
            </p>
          )}
          {groups.map((g) => {
            const expanded = expandedCustomerIds.has(g.customer.id);
            return (
            <div key={g.customer.id} className="space-y-2 rounded-lg border border-black/10 p-4 shadow-sm dark:border-white/10">
              <button
                onClick={() => toggleCustomer(g.customer.id)}
                className="flex w-full flex-wrap items-center justify-between gap-2 text-left"
              >
                <div className="flex items-center gap-2">
                  <svg
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth={2}
                    className={`h-4 w-4 shrink-0 text-black/40 transition-transform dark:text-white/40 ${expanded ? "rotate-90" : ""}`}
                  >
                    <path d="M9 6l6 6-6 6" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                  <div>
                    <h2 className="text-lg font-bold text-green-700 dark:text-green-400">{g.customer.customer_name}</h2>
                    <p className="text-xs text-black/40 dark:text-white/40">
                      {g.customer.customer_code}
                      {g.customer.credit_limit !== null && ` · Credit Limit ${formatMoney(g.customer.credit_limit)}`}
                      {` · ${g.invoices.length} invoice${g.invoices.length === 1 ? "" : "s"}`}
                    </p>
                  </div>
                </div>
                <div className="flex flex-col items-end gap-1">
                  <p className="text-lg font-bold">{formatMoney(g.totalBalance)}</p>
                  <div className="flex gap-1">
                    {g.shortTotal > 0 && (
                      <span className={`whitespace-nowrap rounded px-1.5 py-0.5 text-xs font-semibold ${DISCREPANCY_BADGE.short}`}>
                        Short ${g.shortTotal.toFixed(2)}
                      </span>
                    )}
                    {g.overTotal > 0 && (
                      <span className={`whitespace-nowrap rounded px-1.5 py-0.5 text-xs font-semibold ${DISCREPANCY_BADGE.over}`}>
                        Over ${g.overTotal.toFixed(2)}
                      </span>
                    )}
                  </div>
                </div>
              </button>
              {expanded && (
              <>
              <div className="flex flex-wrap justify-end gap-2">
                <button
                  onClick={() => handleCopyCustomerEmail(g)}
                  className="rounded-md bg-green-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-green-700"
                >
                  {customerCopy === `${g.customer.id}:email` ? "Copied!" : "Copy for Email"}
                </button>
                <button
                  onClick={() => handleCopyCustomerImage(g)}
                  className="rounded-md bg-teal-700 px-2.5 py-1 text-xs font-medium text-white hover:bg-teal-800"
                >
                  {customerCopy === `${g.customer.id}:image`
                    ? "Image copied!"
                    : customerCopy === `${g.customer.id}:downloaded`
                      ? "Image downloaded!"
                      : "Copy as Image"}
                </button>
              </div>
              <div className="overflow-x-auto rounded-lg border border-black/10 dark:border-white/10">
                <table className="w-full text-sm">
                  <thead className="bg-black/5 text-left dark:bg-white/5">
                    <tr>
                      <th className="px-2 py-2">Invoice #</th>
                      <th className="px-2 py-2">PO</th>
                      <th className="px-2 py-2">Invoice Date</th>
                      <th className="px-2 py-2">Due Date</th>
                      <th className="px-2 py-2 text-right">Doc Amount</th>
                      <th className="px-2 py-2 text-right">Balance</th>
                      <th className="px-2 py-2">Aging</th>
                      <th className="px-2 py-2">Last Contact</th>
                      <th className="px-2 py-2">Notes</th>
                      <th className="px-2 py-2">Highlight</th>
                      <th className="w-16 px-2 py-2" />
                    </tr>
                  </thead>
                  <tbody>
                    {g.invoices.map((inv) => {
                      const bucket = arAgingBucket(inv);
                      const discrepancy = payDiscrepancy(inv);
                      return (
                        <tr
                          key={inv.id}
                          className={`border-t border-black/10 dark:border-white/10 ${HIGHLIGHT_ROW_CLASS[inv.highlight]} ${inv.trouble_status === "pending" ? "border-l-4 border-l-red-600" : discrepancy?.kind === "short" ? "border-l-4 border-l-yellow-400" : ""}`}
                        >
                          <td className="px-2 py-1.5">
                            <div>{inv.invoice_no}</div>
                            {discrepancy?.kind === "short" && <ShortPayBadge amount={discrepancy.amount} />}
                            {inv.trouble_status === "pending" && <TroubleBadge />}
                            {inv.trouble_status === "posted" && <ResolvedBadge />}
                            {inv.pending_invoicing && (
                              <span title="Invoicing on the Pending to Invoice report - not on the AR report yet" className="mt-0.5 inline-flex rounded bg-sky-600 px-1.5 py-0.5 text-[11px] font-bold uppercase tracking-wide text-white">
                                Invoicing
                              </span>
                            )}
                          </td>
                          <td className="px-2 py-1.5">{inv.po ?? ""}</td>
                          <td className="px-2 py-1.5">{formatDate(inv.invoice_date)}</td>
                          <td className="px-2 py-1.5">{formatDate(inv.due_date)}</td>
                          <td className="px-2 py-1.5 text-right tabular-nums">{formatMoney(inv.doc_amount)}</td>
                          <td className="px-2 py-1.5 text-right">
                            <div className="flex items-center justify-end gap-1.5">
                              <span className="font-semibold tabular-nums">{formatMoney(inv.balance)}</span>
                              {discrepancy?.kind === "over" && <DiscrepancyBadge discrepancy={discrepancy} />}
                            </div>
                            {(() => {
                              const c = creditsSummary(inv);
                              if (!c) return null;
                              return (
                                <div className="mt-0.5 space-y-0 text-right text-[11px] leading-tight text-black/60 dark:text-white/60">
                                  {c.paid > 0 && <div>Paid {formatMoney(c.paid)}</div>}
                                  {c.adjustments !== 0 && <div>Adjusted {formatMoney(c.adjustments)}</div>}
                                </div>
                              );
                            })()}
                          </td>
                          <td className="px-2 py-1.5">
                            <span className={`rounded px-1.5 py-0.5 text-xs font-medium ${BUCKET_BADGE[bucket]}`}>
                              {AR_AGING_BUCKETS.find((b) => b.key === bucket)?.label}
                            </span>
                          </td>
                          <td className="min-w-[7rem] px-1 py-1">
                            <input
                              type="date"
                              defaultValue={inv.last_contact ?? ""}
                              onBlur={(e) => handleFieldSave(inv.id, { last_contact: e.target.value || null })}
                              className={field}
                            />
                          </td>
                          <td className="min-w-[10rem] px-1 py-1">
                            <input
                              defaultValue={inv.notes ?? ""}
                              onBlur={(e) => handleFieldSave(inv.id, { notes: e.target.value })}
                              className={field}
                            />
                          </td>
                          <td className="min-w-[8rem] px-1 py-1">
                            <select
                              value={inv.highlight}
                              onChange={(e) => handleFieldSave(inv.id, { highlight: e.target.value as ArHighlight })}
                              className={field}
                            >
                              {AR_HIGHLIGHTS.map((h) => (
                                <option key={h.value} value={h.value}>
                                  {h.label}
                                </option>
                              ))}
                            </select>
                          </td>
                          <td className="px-2 py-1.5">
                            <button onClick={() => handleDelete(inv.id)} className="text-xs font-medium text-red-600 hover:underline">
                              Delete
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              </>
              )}
            </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
