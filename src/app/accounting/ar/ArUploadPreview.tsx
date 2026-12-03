"use client";

import { useMemo, useState } from "react";
import type { ArReportMeta, ParsedArInvoice } from "@/lib/arReportParse";
import { formatTimestamp } from "@/lib/dates";
import { formatReportAt, type LastReport } from "./uploadCheck";

// An invoice on the page now that is not in the new file, so it would be removed.
export interface RemovedInvoice {
  invoiceNo: string;
  customer: string;
  po: string | null;
  dueDate: string | null;
  balance: number;
  // It has a note, a last-contact date or a highlight that would be lost with it.
  hasNotes: boolean;
}

// An invoice in the new file that is not on the page yet, so it would be added.
export interface AddedInvoice {
  invoiceNo: string;
  customer: string;
  po: string | null;
  invoiceDate: string | null;
  dueDate: string | null;
  balance: number;
  // Added from the Pending to Invoice report (Invoicing), not from the AR report.
  fromInvoicing?: boolean;
}

export interface PreviewSummary {
  added: number;
  updated: number;
  removed: number;
  removedInvoices: RemovedInvoice[];
  addedInvoices: AddedInvoice[];
  // On the page, not on the AR report, but Invoicing on Pending to Invoice: they stay.
  keptInvoices: RemovedInvoice[];
}

// What the Pending to Invoice file loaded alongside the AR report holds.
export interface PendingInfo {
  fileName: string | null;
  orders: number;
  invoicing: number;
}

const money = (n: number) => `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

// What an AR report file contains, laid out so a wrong file stands out: the date the report
// was generated (highlighted), who ran it, how many customers/invoices, and what loading it
// would change. Shown in the upload box and again in the confirmation pop-ups.
export default function ArUploadPreview({
  fileName,
  meta,
  invoices,
  summary,
  existingCount,
  lastReport,
  highlightWarning,
  pendingInfo,
}: {
  fileName: string | null;
  meta: ArReportMeta;
  invoices: ParsedArInvoice[];
  summary: PreviewSummary;
  existingCount: number;
  lastReport: LastReport | null;
  // Colours the report date red/amber instead of yellow when it needs a closer look.
  highlightWarning?: boolean;
  pendingInfo?: PendingInfo | null;
}) {
  const customers = useMemo(() => {
    const map = new Map<string, { name: string; count: number; balance: number }>();
    for (const inv of invoices) {
      const key = inv.customerCode;
      const row = map.get(key) ?? { name: inv.customerName || inv.customerCode, count: 0, balance: 0 };
      row.count += 1;
      row.balance += inv.balance;
      map.set(key, row);
    }
    return [...map.values()].sort((a, b) => b.balance - a.balance);
  }, [invoices]);
  const total = invoices.reduce((s, i) => s + i.balance, 0);
  // Taking away a big share of what's on the page is the sign of a partial/wrong report.
  const bigRemoval = summary.removed > 0 && (summary.removed >= 10 || summary.removed >= existingCount * 0.25);
  const [showRemoved, setShowRemoved] = useState(false);
  const [showAdded, setShowAdded] = useState(false);
  const [showKept, setShowKept] = useState(false);
  const addedTotal = summary.addedInvoices.reduce((s, i) => s + i.balance, 0);
  const removedTotal = summary.removedInvoices.reduce((s, i) => s + i.balance, 0);
  const withNotes = summary.removedInvoices.filter((i) => i.hasNotes).length;
  const keptTotal = summary.keptInvoices.reduce((s, i) => s + i.balance, 0);

  return (
    <div className="space-y-3 text-sm">
      <div className={`rounded-lg border-2 px-4 py-3 ${highlightWarning ? "border-red-500 bg-red-50 text-black" : "border-yellow-400 bg-yellow-100 text-black"}`}>
        <p className="text-xs font-bold uppercase tracking-wide text-black/60">Report date - when this report was generated</p>
        <p className="text-xl font-extrabold">{meta.reportAt ? formatReportAt(meta.reportAt) : "Not found in this PDF"}</p>
        <p className="text-xs text-black/60">
          {meta.runBy ? `Run by ${meta.runBy}` : ""}
          {meta.runBy && meta.asOf ? " · " : ""}
          {meta.asOf ? `Aging as of ${meta.asOf}` : ""}
          {fileName ? ` · ${fileName}` : ""}
        </p>
        <p className="mt-1 text-xs font-medium text-black/70">
          {lastReport
            ? `Last report loaded: ${lastReport.report_at ? formatReportAt(lastReport.report_at) : "date not recorded"} (uploaded ${formatTimestamp(lastReport.uploaded_at)}${lastReport.uploaded_by ? ` by ${lastReport.uploaded_by}` : ""})`
            : "No earlier report on record."}
        </p>
      </div>

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <Stat label="Customers in this file" value={String(customers.length)} />
        <Stat label="Invoices in this file" value={String(invoices.length)} />
        <Stat label="Total balance" value={money(total)} />
        <Stat label="On the page now" value={`${existingCount} invoices`} />
      </div>
      {pendingInfo && (
        <p className="rounded border border-sky-300 bg-sky-50 px-3 py-2 text-xs text-sky-900">
          <b>Pending to Invoice</b> loaded too{pendingInfo.fileName ? ` (${pendingInfo.fileName})` : ""}: {pendingInfo.orders} orders, <b>{pendingInfo.invoicing} Invoicing</b>. An invoice that is not on the AR report but is Invoicing there stays on the list with its notes; one on neither is treated as paid and removed.
        </p>
      )}

      <p className="font-medium">
        {summary.added} new · {summary.updated} updated ·{" "}
        {summary.keptInvoices.length > 0 && <span className="font-bold text-sky-700">{summary.keptInvoices.length} kept (Invoicing) · </span>}
        <span className={summary.removed > 0 ? "font-bold text-red-600" : ""}>{summary.removed} will be removed</span> (on neither report)
      </p>
      {summary.keptInvoices.length > 0 && (
        <div className="rounded border border-sky-300">
          <button
            type="button"
            onClick={() => setShowKept((v) => !v)}
            aria-expanded={showKept}
            className="flex w-full items-center justify-between gap-2 bg-sky-50 px-3 py-2 text-left text-sm font-bold text-sky-800 hover:bg-sky-100"
          >
            <span>
              {showKept ? "▾" : "▸"} {summary.keptInvoices.length} invoice{summary.keptInvoices.length === 1 ? "" : "s"} stay - not on the AR report yet, but Invoicing on Pending to Invoice
            </span>
            <span className="text-xs font-semibold">{money(keptTotal)}</span>
          </button>
          {showKept && (
            <div className="max-h-64 overflow-y-auto">
              <table className="w-full text-xs">
                <thead className="sticky top-0 bg-gray-100 text-left text-black">
                  <tr>
                    <th className="px-2 py-1">Customer</th>
                    <th className="px-2 py-1">Invoice</th>
                    <th className="px-2 py-1">PO</th>
                    <th className="px-2 py-1 text-right">Balance</th>
                  </tr>
                </thead>
                <tbody>
                  {summary.keptInvoices.map((i) => (
                    <tr key={`${i.customer}-${i.invoiceNo}`} className="border-t border-black/10">
                      <td className="px-2 py-1">{i.customer}</td>
                      <td className="px-2 py-1 font-medium">{i.invoiceNo}</td>
                      <td className="px-2 py-1">{i.po ?? ""}</td>
                      <td className="px-2 py-1 text-right">{money(i.balance)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
      {summary.added > 0 && (
        <div className="rounded border border-green-300">
          <button
            type="button"
            onClick={() => setShowAdded((v) => !v)}
            aria-expanded={showAdded}
            className="flex w-full items-center justify-between gap-2 bg-green-50 px-3 py-2 text-left text-sm font-bold text-green-800 hover:bg-green-100"
          >
            <span>
              {showAdded ? "▾" : "▸"} {summary.added} new invoice{summary.added === 1 ? "" : "s"} set to be added - see the list
            </span>
            <span className="text-xs font-semibold">{money(addedTotal)}</span>
          </button>
          {showAdded && (
            <div className="max-h-64 overflow-y-auto">
              <table className="w-full text-xs">
                <thead className="sticky top-0 bg-gray-100 text-left text-black">
                  <tr>
                    <th className="px-2 py-1">Customer</th>
                    <th className="px-2 py-1">Invoice</th>
                    <th className="px-2 py-1">PO</th>
                    <th className="px-2 py-1">Invoice date</th>
                    <th className="px-2 py-1">Due</th>
                    <th className="px-2 py-1 text-right">Balance</th>
                  </tr>
                </thead>
                <tbody>
                  {summary.addedInvoices.map((i) => (
                    <tr key={`${i.customer}-${i.invoiceNo}`} className="border-t border-black/10">
                      <td className="px-2 py-1">{i.customer}</td>
                      <td className="px-2 py-1 font-medium">
                        {i.invoiceNo}
                        {i.fromInvoicing && <span className="ml-1 rounded bg-sky-200 px-1 text-[10px] font-bold text-sky-900">Invoicing</span>}
                      </td>
                      <td className="px-2 py-1">{i.po ?? ""}</td>
                      <td className="px-2 py-1">{i.invoiceDate ?? ""}</td>
                      <td className="px-2 py-1">{i.dueDate ?? ""}</td>
                      <td className="px-2 py-1 text-right">{money(i.balance)}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot className="border-t-2 border-black/20 bg-gray-50 font-bold">
                  <tr>
                    <td className="px-2 py-1" colSpan={5}>
                      Total being added
                    </td>
                    <td className="px-2 py-1 text-right">{money(addedTotal)}</td>
                  </tr>
                </tfoot>
              </table>
            </div>
          )}
        </div>
      )}
      {summary.removed > 0 && (
        <div className="rounded border border-red-300">
          <button
            type="button"
            onClick={() => setShowRemoved((v) => !v)}
            aria-expanded={showRemoved}
            className="flex w-full items-center justify-between gap-2 bg-red-50 px-3 py-2 text-left text-sm font-bold text-red-700 hover:bg-red-100"
          >
            <span>
              {showRemoved ? "▾" : "▸"} {summary.removed} invoice{summary.removed === 1 ? "" : "s"} set to be removed - see the list
            </span>
            <span className="text-xs font-semibold">{money(removedTotal)}</span>
          </button>
          {showRemoved && (
            <div className="max-h-64 overflow-y-auto">
              <table className="w-full text-xs">
                <thead className="sticky top-0 bg-gray-100 text-left text-black">
                  <tr>
                    <th className="px-2 py-1">Customer</th>
                    <th className="px-2 py-1">Invoice</th>
                    <th className="px-2 py-1">PO</th>
                    <th className="px-2 py-1">Due</th>
                    <th className="px-2 py-1 text-right">Balance</th>
                  </tr>
                </thead>
                <tbody>
                  {summary.removedInvoices.map((i) => (
                    <tr key={`${i.customer}-${i.invoiceNo}`} className="border-t border-black/10">
                      <td className="px-2 py-1">{i.customer}</td>
                      <td className="px-2 py-1 font-medium">
                        {i.invoiceNo}
                        {i.hasNotes && (
                          <span title="Has a note, last-contact date or highlight that will be lost" className="ml-1 rounded bg-amber-200 px-1 text-[10px] font-bold text-amber-900">
                            notes
                          </span>
                        )}
                      </td>
                      <td className="px-2 py-1">{i.po ?? ""}</td>
                      <td className="px-2 py-1">{i.dueDate ?? ""}</td>
                      <td className="px-2 py-1 text-right">{money(i.balance)}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot className="border-t-2 border-black/20 bg-gray-50 font-bold">
                  <tr>
                    <td className="px-2 py-1" colSpan={4}>
                      Total being removed{withNotes > 0 ? ` · ${withNotes} with notes` : ""}
                    </td>
                    <td className="px-2 py-1 text-right">{money(removedTotal)}</td>
                  </tr>
                </tfoot>
              </table>
            </div>
          )}
        </div>
      )}
      {bigRemoval && (
        <p className="rounded border border-red-400 bg-red-50 px-3 py-2 text-sm font-semibold text-red-700">
          ⚠ This would REMOVE {summary.removed} invoice{summary.removed === 1 ? "" : "s"} - and the notes, last-contact dates and highlights on them. If that isn&apos;t what you expect, this may be the wrong or a partial report.
        </p>
      )}

      <div className="max-h-52 overflow-y-auto rounded border border-black/15">
        <table className="w-full text-xs">
          <thead className="sticky top-0 bg-gray-100 text-left text-black">
            <tr>
              <th className="px-2 py-1">Customer</th>
              <th className="px-2 py-1 text-right">Invoices</th>
              <th className="px-2 py-1 text-right">Balance</th>
            </tr>
          </thead>
          <tbody>
            {customers.map((c) => (
              <tr key={c.name} className="border-t border-black/10">
                <td className="px-2 py-1">{c.name}</td>
                <td className="px-2 py-1 text-right">{c.count}</td>
                <td className="px-2 py-1 text-right">{money(c.balance)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded border border-black/15 px-2 py-1.5">
      <p className="text-[11px] text-black/60">{label}</p>
      <p className="font-bold">{value}</p>
    </div>
  );
}
