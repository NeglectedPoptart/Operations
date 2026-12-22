"use client";

import { useEffect, useMemo, useState, type ChangeEvent } from "react";
import { useConfirm } from "@/components/ConfirmProvider";
import { carrierKeyForBrokerName, CARRIER_PARSERS, CSV_CARRIERS, isCarrierStatementPdf } from "@/lib/carrierStatementParse";
import { daysSince, formatDateSlash } from "@/lib/dates";
import { copyOrDownloadPng, renderPriceSheetPng, type CanvasBlock } from "@/lib/fobPricing";
import { OVERDUE_DAYS, parsePastedInvoices, type ParsedInvoiceRow, type ParseResult } from "@/lib/invoicingParse";
import { invoicesNotOnStatement, PARTIAL_STATEMENT_CARRIERS, SINGLE_INVOICE_CARRIERS, statementAsOf } from "@/lib/statementMissing";
import type { Broker, InvoiceStatement, InvoiceStatus } from "@/lib/types";
import { deleteInvoiceStatement, extractPdfText, importInvoices, removeNotOnStatement, updateInvoiceStatement } from "./actions";
import { getInvoiceStatementsForBroker, logInvoicingOpened } from "../actions";
import StatementCheckerClient from "../StatementCheckerClient";

const field = "w-full rounded border border-gray-300 bg-white px-2 py-1 text-sm text-black";

function formatMoney(n: number | null) {
  return n === null ? "-" : `$${n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function matchKey(invoiceNo: string): string {
  return invoiceNo.trim().toLowerCase();
}

function statusLabel(status: InvoiceStatus | null): string {
  if (status === "pending") return "Pending";
  if (status === "done") return "Done";
  return "-";
}

type ImageFilter = "all" | "pending" | "done" | "overdue";

const IMAGE_FILTERS: { value: ImageFilter; label: string }[] = [
  { value: "all", label: "All Items" },
  { value: "pending", label: "Pending" },
  { value: "done", label: "Done" },
  { value: "overdue", label: `Over ${OVERDUE_DAYS} Days` },
];

function matchesImageFilter(item: InvoiceStatement, filter: ImageFilter, age: number | null): boolean {
  switch (filter) {
    case "pending":
      return item.status === "pending";
    case "done":
      return item.status === "done";
    case "overdue":
      return age !== null && age > OVERDUE_DAYS;
    default:
      return true;
  }
}

const INVOICE_HEADERS = ["Invoice #", "Date", "Customer PO", "Amount", "Age", "Status", "Notes"];
function invoiceRowValues(item: InvoiceStatement): string[] {
  const age = daysSince(item.invoice_date);
  return [
    item.invoice_no + (item.flagged ? " \u{1F6A9}" : ""),
    formatDateSlash(item.invoice_date) || "-",
    item.customer_po || "-",
    formatMoney(item.amount),
    age !== null ? String(age) : "-",
    statusLabel(item.status),
    item.notes || "",
  ];
}

interface PreviewRow extends ParsedInvoiceRow {
  alreadyImported: boolean;
}

function PastePreview({
  rows,
  missing,
  asOf,
  keep,
  onToggleKeep,
  onConfirm,
  onCancel,
  adding,
}: {
  rows: PreviewRow[];
  // On our list but not on this statement; null when the file isn't a full statement.
  missing: InvoiceStatement[] | null;
  asOf: string | null;
  keep: Set<string>;
  onToggleKeep: (id: string) => void;
  onConfirm: () => void;
  onCancel: () => void;
  adding: boolean;
}) {
  const newCount = rows.filter((r) => !r.alreadyImported).length;
  const skipCount = rows.length - newCount;
  const removeCount = (missing ?? []).filter((i) => !keep.has(i.id)).length;

  return (
    <div className="space-y-3 rounded-lg border border-black/10 p-3 dark:border-white/10">
      <p className="text-sm">
        Found {rows.length} row{rows.length === 1 ? "" : "s"}: {newCount} new, {skipCount} already imported (will be
        skipped).
      </p>
      <div className="overflow-x-auto rounded-lg border border-black/10 dark:border-white/10">
        <table className="w-full text-sm">
          <thead className="bg-black/5 text-left dark:bg-white/5">
            <tr>
              <th className="px-2 py-2">Invoice #</th>
              <th className="px-2 py-2">Date</th>
              <th className="px-2 py-2">Customer PO</th>
              <th className="px-2 py-2">Amount</th>
              <th className="px-2 py-2">Status</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={i} className="border-t border-black/10 dark:border-white/10">
                <td className="px-2 py-1">{r.invoice_no}</td>
                <td className="px-2 py-1">{formatDateSlash(r.invoice_date) || "-"}</td>
                <td className="px-2 py-1">{r.customer_po || "-"}</td>
                <td className="px-2 py-1">{formatMoney(r.amount)}</td>
                <td className="px-2 py-1">
                  {r.alreadyImported ? (
                    <span className="text-black/40 dark:text-white/40">already imported</span>
                  ) : (
                    <span className="font-medium text-green-700 dark:text-green-400">new</span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {missing && missing.length > 0 && (
        <div className="space-y-1 rounded-lg border border-red-300 p-3 dark:border-red-800">
          <p className="text-sm font-medium text-red-700 dark:text-red-400">
            On our list but not on this statement{asOf ? ` (as of ${formatDateSlash(asOf)})` : ""} - ticked ones come off the list:
          </p>
          {missing.map((i) => (
            <label key={i.id} className="flex flex-wrap items-center gap-2 text-sm">
              <input type="checkbox" checked={!keep.has(i.id)} onChange={() => onToggleKeep(i.id)} />
              <span className="font-medium">{i.invoice_no}</span>
              <span>{formatDateSlash(i.invoice_date) || "-"}</span>
              <span>PO {i.customer_po || "-"}</span>
              <span>{formatMoney(i.amount)}</span>
              {i.notes && <span className="italic text-black/60 dark:text-white/60">{i.notes}</span>}
            </label>
          ))}
        </div>
      )}
      <div className="flex gap-2">
        <button
          onClick={onConfirm}
          disabled={adding || (newCount === 0 && !missing)}
          className="rounded-md bg-green-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-green-700 disabled:opacity-60"
        >
          {adding ? "Saving..." : missing ? `Apply: add ${newCount}, remove ${removeCount}` : `Add ${newCount} New Row${newCount === 1 ? "" : "s"}`}
        </button>
        <button
          onClick={onCancel}
          className="rounded-md px-3 py-1.5 text-sm font-medium text-black/60 hover:bg-black/5 dark:text-white/60 dark:hover:bg-white/10"
        >
          Cancel
        </button>
      </div>
    </div>
  );
}

function rowClass(status: InvoiceStatus | null, age: number | null) {
  if (status === "done") return "bg-green-100 dark:bg-green-900/30";
  if (age !== null && age > OVERDUE_DAYS) return "bg-red-100 dark:bg-red-900/30";
  if (status === "pending") return "bg-yellow-100 dark:bg-yellow-900/30";
  return "";
}

export default function InvoicingClient({
  broker,
  initialItems,
}: {
  broker: Broker;
  initialItems: InvoiceStatement[];
}) {
  const confirm = useConfirm();
  useEffect(() => {
    logInvoicingOpened(broker.id).catch(() => {});
  }, [broker.id]);
  const [items, setItems] = useState(initialItems);
  const [previewRows, setPreviewRows] = useState<PreviewRow[] | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [missing, setMissing] = useState<InvoiceStatement[] | null>(null);
  const [asOf, setAsOf] = useState<string | null>(null);
  const [keep, setKeep] = useState<Set<string>>(new Set());
  const [adding, setAdding] = useState(false);
  const [uploadingPdf, setUploadingPdf] = useState(false);
  const [uploadingCsv, setUploadingCsv] = useState(false);
  const [showAddForm, setShowAddForm] = useState(false);
  const [showChecker, setShowChecker] = useState(false);
  const [newInvoiceNo, setNewInvoiceNo] = useState("");
  const [newInvoiceDate, setNewInvoiceDate] = useState("");
  const [newCustomerPo, setNewCustomerPo] = useState("");
  const [newAmount, setNewAmount] = useState("");
  const [addError, setAddError] = useState<string | null>(null);
  const [savingNew, setSavingNew] = useState(false);
  const [imageStatus, setImageStatus] = useState<string | null>(null);
  const [imageFilter, setImageFilter] = useState<ImageFilter>("all");

  const carrierKey = carrierKeyForBrokerName(broker.name) ?? broker.name;
  const carrierParser = CARRIER_PARSERS.get(carrierKey);
  const csvParser = CSV_CARRIERS.get(carrierKey);

  // Server-side fetch already sorts oldest-first, but rows added later
  // (paste-import, Statement Checker) just get appended to local state -
  // re-sorting on every render keeps oldest-on-top/newest-on-bottom true no
  // matter when a row was added, not just at initial page load.
  const sortedItems = useMemo(() => {
    return [...items].sort((a, b) => {
      if (!a.invoice_date && !b.invoice_date) return 0;
      if (!a.invoice_date) return 1;
      if (!b.invoice_date) return -1;
      return a.invoice_date.localeCompare(b.invoice_date);
    });
  }, [items]);

  function updateLocal(id: string, patch: Partial<InvoiceStatement>) {
    setItems((prev) => prev.map((i) => (i.id === id ? { ...i, ...patch } : i)));
  }

  function handleFieldSave(id: string, patch: Partial<Pick<InvoiceStatement, "status" | "notes" | "flagged">>) {
    updateLocal(id, patch);
    updateInvoiceStatement(id, broker.id, patch).catch(() => {});
  }

  function handleTogglePending(item: InvoiceStatement) {
    handleFieldSave(item.id, { status: item.status === "pending" ? null : "pending" });
  }

  function handleToggleDone(item: InvoiceStatement) {
    const nextStatus = item.status === "done" ? null : "done";
    // The flag only means something while the row is marked Done (Statement
    // Checker found it Done-but-still-has-a-balance) - un-marking Done
    // clears it since that premise no longer applies.
    handleFieldSave(item.id, { status: nextStatus, flagged: nextStatus === "done" ? item.flagged : false });
  }

  function handleDismissFlag(id: string) {
    handleFieldSave(id, { flagged: false });
  }

  async function handleDelete(id: string) {
    if (!(await confirm("Delete this invoice row?"))) return;
    setItems((prev) => prev.filter((i) => i.id !== id));
    await deleteInvoiceStatement(id, broker.id).catch(() => {});
  }

  // Shared by the paste flow and the PDF-upload flow below - both end up
  // with a ParseResult, then build the same preview/already-imported table.
  // statementText is given when the file is this carrier's full statement, so what it leaves out can come off.
  function applyParseResult(result: ParseResult, statementText: string | null = null) {
    setMissing(null);
    setKeep(new Set());
    if (result.error) {
      setPreviewError(result.error);
      setPreviewRows(null);
      return;
    }
    const existingKeys = new Set(items.map((i) => matchKey(i.invoice_no)));
    setPreviewRows(result.rows.map((r) => ({ ...r, alreadyImported: existingKeys.has(matchKey(r.invoice_no)) })));
    if (statementText !== null) {
      const date = statementAsOf(statementText, result.rows);
      setAsOf(date);
      setMissing(invoicesNotOnStatement(items, result.rows, date));
    }
  }

  async function handlePdfUpload(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setPreviewError(null);
    setUploadingPdf(true);
    try {
      const formData = new FormData();
      formData.append("file", file);
      const result = await extractPdfText(formData);
      if ("error" in result) {
        setPreviewError(`Couldn't read that PDF (${result.error}).`);
        return;
      }
      const isStatement =
        !!carrierParser &&
        !PARTIAL_STATEMENT_CARRIERS.has(carrierKey) &&
        (!SINGLE_INVOICE_CARRIERS.has(carrierKey) || isCarrierStatementPdf(carrierKey, result.text));
      applyParseResult((carrierParser ?? parsePastedInvoices)(result.text), isStatement ? result.text : null);
    } finally {
      setUploadingPdf(false);
    }
  }

  // A plain CSV, unlike the PDF path above - read directly in the browser
  // (File.text()), no server round-trip to extract text from a binary
  // format needed. Reuses the same preview/confirm flow as Paste Statement,
  // just reveals it via this separate button instead of the paste toggle.
  async function handleCsvUpload(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file || !csvParser) return;
    setPreviewError(null);
    setUploadingCsv(true);
    try {
      const text = await file.text();
      applyParseResult(csvParser(text), text);
    } finally {
      setUploadingCsv(false);
    }
  }

  async function handleConfirmImport() {
    if (!previewRows) return;
    setAdding(true);
    try {
      const newRows: ParsedInvoiceRow[] = previewRows
        .filter((r) => !r.alreadyImported)
        .map(({ invoice_no, invoice_date, customer_po, amount }) => ({ invoice_no, invoice_date, customer_po, amount }));
      const inserted = newRows.length > 0 ? await importInvoices(broker.id, newRows) : [];
      const removeIds = (missing ?? []).filter((i) => !keep.has(i.id)).map((i) => i.id);
      if (missing) await removeNotOnStatement(broker.id, removeIds);
      setItems((prev) => [...prev.filter((i) => !removeIds.includes(i.id)), ...(inserted as InvoiceStatement[])]);
      setPreviewRows(null);
    } finally {
      setAdding(false);
    }
  }

  // For a one-off invoice that wasn't in an import - something that came
  // up on its own, or entered ahead of the next statement so it's already
  // here to reconcile against when that statement does arrive.
  async function handleAddManualInvoice() {
    const invoiceNo = newInvoiceNo.trim();
    if (!invoiceNo) return;
    setAddError(null);
    setSavingNew(true);
    try {
      const row: ParsedInvoiceRow = {
        invoice_no: invoiceNo,
        invoice_date: newInvoiceDate || null,
        customer_po: newCustomerPo.trim(),
        amount: newAmount.trim() === "" ? null : Number(newAmount),
      };
      const inserted = await importInvoices(broker.id, [row]);
      if (inserted.length === 0) {
        setAddError(`Invoice #${invoiceNo} is already on this list.`);
        return;
      }
      setItems((prev) => [...prev, ...(inserted as InvoiceStatement[])]);
      setNewInvoiceNo("");
      setNewInvoiceDate("");
      setNewCustomerPo("");
      setNewAmount("");
      setShowAddForm(false);
    } finally {
      setSavingNew(false);
    }
  }

  async function handleCopyImage() {
    try {
      const filterLabel = IMAGE_FILTERS.find((f) => f.value === imageFilter)?.label ?? "All Items";
      const filtered = sortedItems.filter((item) => matchesImageFilter(item, imageFilter, daysSince(item.invoice_date)));
      const blocks: CanvasBlock[] = [
        {
          title: `${broker.name} - Invoicing (${filterLabel})`,
          headerColor: "#8DC63F",
          columnHeaders: INVOICE_HEADERS,
          rows:
            filtered.length > 0
              ? filtered.map((item) => ({ cells: invoiceRowValues(item) }))
              : [{ cells: ["Nothing matches this filter.", "", "", "", "", "", ""] }],
        },
      ];
      const blob = await renderPriceSheetPng({
        title: `${broker.name} - Invoicing (${filterLabel})`,
        message: "",
        blocks,
      });
      const result = await copyOrDownloadPng(blob, `${broker.name.toLowerCase()}-invoicing-${imageFilter}.png`);
      setImageStatus(result === "copied" ? "Image copied!" : "Image downloaded!");
      setTimeout(() => setImageStatus(null), 2500);
    } catch {
      alert("Could not create the image - try again.");
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold">{broker.name} - Invoicing</h1>
        <div className="flex items-center gap-2">
          <select
            value={imageFilter}
            onChange={(e) => setImageFilter(e.target.value as ImageFilter)}
            title="Which rows to include when copying as an image"
            className="rounded-md border border-gray-300 bg-white px-2 py-1.5 text-sm text-black"
          >
            {IMAGE_FILTERS.map((f) => (
              <option key={f.value} value={f.value}>
                {f.label}
              </option>
            ))}
          </select>
          <button
            onClick={handleCopyImage}
            className="rounded-md bg-teal-700 px-3 py-1.5 text-sm font-medium text-white hover:bg-teal-800"
          >
            {imageStatus ?? "Copy as Image"}
          </button>
          <button
            onClick={() => setShowAddForm((v) => !v)}
            className="rounded-md border border-black/20 px-3 py-1.5 text-sm font-medium hover:bg-black/5 dark:border-white/20 dark:hover:bg-white/10"
          >
            {showAddForm ? "Hide add invoice" : "+ Add Invoice"}
          </button>
          <button
            onClick={() => setShowChecker((v) => !v)}
            className="rounded-md border border-green-600 px-3 py-1.5 text-sm font-medium text-green-700 hover:bg-green-50 dark:text-green-400 dark:hover:bg-green-900/20"
          >
            {showChecker ? "Hide Statement Checker" : "Run Statement Checker"}
          </button>
          <label className="cursor-pointer rounded-md bg-green-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-green-700">
            {uploadingPdf ? "Reading PDF..." : "Upload Statement (PDF)"}
            <input type="file" accept="application/pdf" onChange={handlePdfUpload} disabled={uploadingPdf} className="hidden" />
          </label>
          {csvParser && (
            <label className="cursor-pointer rounded-md border border-black/20 px-3 py-1.5 text-sm font-medium hover:bg-black/5 dark:border-white/20 dark:hover:bg-white/10">
              {uploadingCsv ? "Reading..." : "Upload Weekly SOA (CSV)"}
              <input type="file" accept=".csv,text/csv" onChange={handleCsvUpload} disabled={uploadingCsv} className="hidden" />
            </label>
          )}
        </div>
      </div>

      {showChecker && (
        <StatementCheckerClient
          brokers={[broker]}
          fixedBrokerId={broker.id}
          onApplied={() => {
            void getInvoiceStatementsForBroker(broker.id).then((fresh) => setItems(fresh as InvoiceStatement[]));
          }}
        />
      )}

      {showAddForm && (
        <div className="space-y-3 rounded-lg border border-black/10 p-3 dark:border-white/10">
          <p className="text-sm text-black/60 dark:text-white/60">
            For a single invoice that wasn&apos;t in an import - something new that came up on its own, or one you
            want to enter ahead of the next statement.
          </p>
          <div className="flex flex-wrap items-end gap-3">
            <label className="text-sm">
              <span className="block text-xs font-medium text-black/60 dark:text-white/60">Invoice #</span>
              <input value={newInvoiceNo} onChange={(e) => setNewInvoiceNo(e.target.value)} className={`${field} mt-1 w-32`} />
            </label>
            <label className="text-sm">
              <span className="block text-xs font-medium text-black/60 dark:text-white/60">Date</span>
              <input
                type="date"
                value={newInvoiceDate}
                onChange={(e) => setNewInvoiceDate(e.target.value)}
                className={`${field} mt-1`}
              />
            </label>
            <label className="text-sm">
              <span className="block text-xs font-medium text-black/60 dark:text-white/60">Customer PO</span>
              <input value={newCustomerPo} onChange={(e) => setNewCustomerPo(e.target.value)} className={`${field} mt-1 w-32`} />
            </label>
            <label className="text-sm">
              <span className="block text-xs font-medium text-black/60 dark:text-white/60">Amount</span>
              <input
                type="number"
                step="0.01"
                value={newAmount}
                onChange={(e) => setNewAmount(e.target.value)}
                className={`${field} mt-1 w-28`}
              />
            </label>
            <button
              onClick={handleAddManualInvoice}
              disabled={savingNew || newInvoiceNo.trim() === ""}
              className="rounded-md bg-green-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-green-700 disabled:opacity-60"
            >
              {savingNew ? "Adding..." : "Add"}
            </button>
          </div>
          {addError && <p className="text-sm text-red-600">{addError}</p>}
        </div>
      )}

      {(previewRows || previewError) && (
        <div className="space-y-3">
          <p className="text-sm text-black/60 dark:text-white/60">Rows already on this list (matched on Invoice #) are skipped. A full statement also lists what it leaves out.</p>
          {previewError && <p className="text-sm text-red-600">{previewError}</p>}
          {previewRows && (
            <PastePreview
              rows={previewRows}
              missing={missing}
              asOf={asOf}
              keep={keep}
              onToggleKeep={(id) =>
                setKeep((prev) => {
                  const next = new Set(prev);
                  if (!next.delete(id)) next.add(id);
                  return next;
                })
              }
              onConfirm={handleConfirmImport}
              onCancel={() => setPreviewRows(null)}
              adding={adding}
            />
          )}
        </div>
      )}

      <div className="overflow-x-auto rounded-lg border border-black/10 dark:border-white/10">
        <table className="w-full text-sm">
          <thead className="bg-black/5 text-left dark:bg-white/5">
            <tr>
              <th className="px-2 py-2">Invoice #</th>
              <th className="px-2 py-2">Date</th>
              <th className="px-2 py-2">Customer PO</th>
              <th className="px-2 py-2">Amount</th>
              <th className="px-2 py-2">Age</th>
              <th className="px-2 py-2">Status</th>
              <th className="px-2 py-2">Notes</th>
              <th className="w-16 px-2 py-2" />
            </tr>
          </thead>
          <tbody>
            {sortedItems.map((item) => {
              const age = daysSince(item.invoice_date);
              return (
                <tr key={item.id} className={`border-t border-black/10 dark:border-white/10 ${rowClass(item.status, age)}`}>
                  <td className="px-2 py-1.5 font-medium">
                    {item.invoice_no}
                    {item.flagged && (
                      <button
                        onClick={() => handleDismissFlag(item.id)}
                        title="Statement Checker: marked Done here but still has a balance - click to dismiss"
                        className="ml-1.5 text-red-600 hover:opacity-70"
                      >
                        🚩
                      </button>
                    )}
                  </td>
                  <td className="px-2 py-1.5">{formatDateSlash(item.invoice_date) || "-"}</td>
                  <td className="px-2 py-1.5">{item.customer_po || "-"}</td>
                  <td className="px-2 py-1.5">{formatMoney(item.amount)}</td>
                  <td className="px-2 py-1.5 font-semibold">{age ?? "-"}</td>
                  <td className="px-2 py-1.5">
                    <div className="flex gap-1">
                      <button
                        onClick={() => handleTogglePending(item)}
                        className={`rounded px-2 py-0.5 text-xs font-medium ${
                          item.status === "pending"
                            ? "bg-yellow-400 text-yellow-900"
                            : "bg-black/5 text-black/60 hover:bg-yellow-100 dark:bg-white/10 dark:text-white/60"
                        }`}
                      >
                        Pending
                      </button>
                      <button
                        onClick={() => handleToggleDone(item)}
                        className={`rounded px-2 py-0.5 text-xs font-medium ${
                          item.status === "done"
                            ? "bg-green-600 text-white"
                            : "bg-black/5 text-black/60 hover:bg-green-100 dark:bg-white/10 dark:text-white/60"
                        }`}
                      >
                        Done
                      </button>
                    </div>
                  </td>
                  <td className="min-w-[10rem] px-2 py-1">
                    <input
                      defaultValue={item.notes ?? ""}
                      onBlur={(e) => handleFieldSave(item.id, { notes: e.target.value || null })}
                      className={field}
                    />
                  </td>
                  <td className="px-2 py-1.5">
                    <button
                      onClick={() => handleDelete(item.id)}
                      className="text-xs font-medium text-red-600 hover:underline"
                    >
                      Delete
                    </button>
                  </td>
                </tr>
              );
            })}
            {items.length === 0 && (
              <tr>
                <td colSpan={8} className="px-3 py-4 text-center text-black/40 dark:text-white/40">
                  No invoices yet - upload a statement above to get started.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
