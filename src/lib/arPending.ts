// Accounts Receivable + the "Orders Pending to Invoice" report, loaded together.
//
// The AR Aging report only lists invoices once they are posted, so an order whose status is still "Invoicing" on the
// Pending to Invoice report is missing from it - and a plain AR sync would delete it (and its notes) as "paid". So the
// AR upload takes both PDFs, and an invoice that is not on the AR report is only treated as paid when it is not on the
// Pending to Invoice report as Invoicing either:
//   - on the AR report                          -> refreshed as usual
//   - not on AR, but Invoicing on Pending       -> kept, notes and all (and added if it was never on the list)
//   - on neither                                -> paid, removed
// No Supabase / unpdf imports here so the plan can be checked on its own.

export interface PendingInvoicingRow {
  order_no: string;
  customer: string;
  po: string;
  order_date: string | null;
  ship_date: string | null;
  fob_amt: number | null;
}

export function isArReportText(text: string): boolean {
  return /AR Aging Detail/i.test(text);
}

export function isPendingToInvoiceText(text: string): boolean {
  return /Orders Pending to Invoice/i.test(text);
}

// "I-00036053" (AR) and "0036053" (Pending to Invoice) are the same number: compare digits without leading zeros.
export function normInvoiceNo(s: string): string {
  return s.replace(/\D/g, "").replace(/^0+/, "");
}

// The invoice number an order gets on the AR report ("0036053" -> "I-00036053"), so the real invoice lines up with the
// row added from the Pending to Invoice report when it shows up on a later AR upload.
export function arInvoiceNoForOrder(orderNo: string): string {
  const digits = orderNo.replace(/\D/g, "");
  return `I-${digits.padStart(8, "0")}`;
}

// "H.E. Butt Grocery Company, H.E. Butt [ HEBG ]" -> HEBG / "H.E. Butt Grocery Company, H.E. Butt"
export function pendingCustomerCode(customer: string): string {
  return customer.match(/\[\s*([^\]]+?)\s*\]\s*$/)?.[1] ?? "";
}
export function pendingCustomerName(customer: string): string {
  return customer.replace(/\s*\[[^\]]*\]\s*$/, "").trim();
}

export function pendingInvoicingFrom(
  rows: { status: string; order_no: string; customer: string; po: string; order_date: string | null; ship_date: string | null; fob_amt: number | null }[],
): PendingInvoicingRow[] {
  return rows
    .filter((r) => r.status.trim().toLowerCase() === "invoicing")
    .map((r) => ({ order_no: r.order_no, customer: r.customer, po: r.po, order_date: r.order_date, ship_date: r.ship_date, fob_amt: r.fob_amt }));
}

export interface ArSyncPlan<T> {
  // On the list now, not on the AR report and not Invoicing either: paid off.
  remove: T[];
  // On the list now, not on the AR report, but Invoicing on Pending to Invoice: stays, notes and all.
  keep: T[];
  // Invoicing on Pending to Invoice and not on the list at all: added.
  addFromPending: PendingInvoicingRow[];
}

export function planArSync<T extends { invoice_no: string }>(existing: T[], reportInvoiceNos: string[], pending: PendingInvoicingRow[]): ArSyncPlan<T> {
  const reportExact = new Set(reportInvoiceNos);
  const reportNorm = new Set(reportInvoiceNos.map(normInvoiceNo));
  const pendingByNorm = new Map(pending.map((p) => [normInvoiceNo(p.order_no), p]));
  const existingNorm = new Set(existing.map((e) => normInvoiceNo(e.invoice_no)));

  const remove: T[] = [];
  const keep: T[] = [];
  for (const e of existing) {
    if (reportExact.has(e.invoice_no)) continue;
    if (pendingByNorm.has(normInvoiceNo(e.invoice_no))) keep.push(e);
    else remove.push(e);
  }
  const addFromPending = [...pendingByNorm.entries()].filter(([n]) => !reportNorm.has(n) && !existingNorm.has(n)).map(([, p]) => p);
  return { remove, keep, addFromPending };
}

const dayNumber = (iso: string): number => {
  const [y, m, d] = iso.slice(0, 10).split("-").map(Number);
  return Math.round(Date.UTC(y, m - 1, d) / 86_400_000);
};

// Each customer's usual payment terms (most common due date minus invoice date, in days) from the AR report, to give
// an invoice added from Pending to Invoice a due date. Customers with no invoice on the report have none.
export function termsDaysByCustomer(rows: { customerCode: string; invoiceDate: string | null; dueDate: string | null }[]): Map<string, number> {
  const counts = new Map<string, Map<number, number>>();
  for (const r of rows) {
    if (!r.invoiceDate || !r.dueDate) continue;
    const days = dayNumber(r.dueDate) - dayNumber(r.invoiceDate);
    if (days < 0 || days > 120) continue;
    const key = r.customerCode.toLowerCase();
    const byDays = counts.get(key) ?? new Map<number, number>();
    byDays.set(days, (byDays.get(days) ?? 0) + 1);
    counts.set(key, byDays);
  }
  const out = new Map<string, number>();
  for (const [code, byDays] of counts) out.set(code, [...byDays.entries()].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0][0]);
  return out;
}

export function addDaysIso(iso: string, days: number): string {
  const d = new Date(dayNumber(iso) * 86_400_000 + days * 86_400_000);
  return d.toISOString().slice(0, 10);
}
