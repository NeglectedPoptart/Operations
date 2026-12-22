// What a carrier's own statement leaves out. Their statement is their open balance, so an invoice on our list
// that isn't on it comes off - except one dated after the statement was run, which couldn't be on it yet.
import { normalizeInvoiceNo } from "./statementParse";

// Carriers that also send one invoice at a time, so a file from them is only a statement if it reads as one.
export const SINGLE_INVOICE_CARRIERS = new Set(["AFNIN", "ALIMAT", "FREIGHTUP", "PGTRANS", "RAPIDO", "ROCA", "RWB"]);

// Ali-Mat's statement rolls older invoices into "Balance Forward" without listing them, so it can't be used this way.
export const PARTIAL_STATEMENT_CARRIERS = new Set(["ALIMAT"]);

const pad = (n: number) => String(n).padStart(2, "0");

// The date the statement was run: "As of December 1, 2026" / "As of 12/1/2026", else its newest invoice date.
export function statementAsOf(text: string, rows: { invoice_date: string | null }[]): string | null {
  const m = text.match(/As of\s+([A-Za-z]+\.? \d{1,2},? \d{4}|\d{1,2}\/\d{1,2}\/\d{4})/i);
  if (m) {
    const d = new Date(m[1].replace(".", ""));
    if (!Number.isNaN(d.getTime())) return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  }
  return rows.map((r) => r.invoice_date ?? "").sort().pop() || null;
}

export function invoicesNotOnStatement<T extends { invoice_no: string; invoice_date: string | null }>(
  onList: T[],
  statement: { invoice_no: string; invoice_date: string | null }[],
  asOf: string | null,
): T[] {
  const found = new Set(statement.map((r) => normalizeInvoiceNo(r.invoice_no)));
  return onList.filter((i) => !found.has(normalizeInvoiceNo(i.invoice_no)) && (!asOf || !i.invoice_date || i.invoice_date <= asOf));
}
