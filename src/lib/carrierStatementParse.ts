// Format-specific parsers for the three carriers whose own raw aging/
// outstanding reports we now import directly, instead of hand-retyping
// them into the generic tab-separated shape parsePastedInvoices expects
// first. Each carrier's own accounting software has a fixed, unchanging
// layout, so these are hand-mapped per carrier the same way fobEmailParse's
// resolveTargets is hand-mapped per pricing-email category.
import { addDays } from "./dates";
import type { ParsedInvoiceRow, ParseResult } from "./invoicingParse";

function parseUsDateToIso(raw: string): string | null {
  const m = raw.trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})$/);
  if (!m) return null;
  const [, mm, dd, yyyyRaw] = m;
  const yyyy = yyyyRaw.length === 2 ? `20${yyyyRaw}` : yyyyRaw;
  return `${yyyy}-${mm.padStart(2, "0")}-${dd.padStart(2, "0")}`;
}

function parseMoney(raw: string): number | null {
  const cleaned = raw.trim().replace(/[$,]/g, "");
  if (cleaned === "") return null;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : null;
}

// DSV's "Detail of Outstanding By Date" PDF - unpdf extracts each data row
// with its columns glued back in a scrambled, non-visual order (the same
// quirk documented in statementParse.ts's parsePdfBillsLine), verified
// directly against a real export:
//   CustPO InvcAmt RcptAmt Balance {0-7} {8-14} {22-28} Later {Credit}{Hold}{Slsprsn...} {15-21}{ShipDate} OrderNo
// Cust PO is free text and can itself contain spaces - two POs written as
// "34585 / 34600", a comma-separated pair like "35067, 35064", or even
// unrelated text like "PU#RICHARD - HARVEST" - so it can't be assumed to
// be exactly one token the way the fixed numeric/date fields can (a real
// invoice missing #35722 turned out to have exactly this shape). Instead
// this anchors on Invc Amt itself: the first token that's a genuine
// nonzero money value (a zero field always renders as the bare ".00" this
// report uses for every $0 column, never "0.00", so requiring a leading
// digit rules those out) - everything before it, however many tokens that
// takes, is Cust PO. The Slsprsn name can also be one or more words, which
// is why the end is anchored the same "don't assume a fixed token count"
// way: the last token alone (Order No.) and a money value glued directly
// against Ship Date just before it.
function parseDsvLine(rawLine: string): ParsedInvoiceRow | null {
  const tokens = rawLine.trim().split(/\s+/);
  if (tokens.length < 4) return null;

  const orderNo = tokens[tokens.length - 1];
  if (!/^\d+$/.test(orderNo)) return null;

  const dateToken = tokens[tokens.length - 2];
  const dateMatch = dateToken.match(/(\d{1,2}\/\d{1,2}\/\d{4})$/);
  if (!dateMatch) return null;

  const amountIdx = tokens.findIndex((t) => /^\d[\d,]*\.\d{2}$/.test(t));
  if (amountIdx === -1) return null;
  const amount = parseMoney(tokens[amountIdx]);
  if (amount === null) return null;

  return {
    invoice_no: orderNo,
    invoice_date: parseUsDateToIso(dateMatch[1]),
    customer_po: tokens.slice(0, amountIdx).join(" "),
    amount,
  };
}

export function parseDsvPdfText(text: string): ParseResult {
  const rows = text
    .split(/\r?\n/)
    .map(parseDsvLine)
    .filter((r): r is ParsedInvoiceRow => r !== null);

  if (rows.length === 0) {
    return { rows: [], error: "Couldn't find any invoice rows in this DSV statement - make sure it is the carrier's statement PDF." };
  }
  return { rows };
}

// Griffith's "Invoice Aging Report" PDF - unpdf extracts this one in normal
// reading order, one data row per line, always for customer "HARVEST BEST
// INC" - used as a fixed anchor to find where the PO#/BOL# block ends
// (both can themselves contain embedded spaces, e.g. "0034138/ 0034140" or
// "per bol", so they can't be split apart by token position alone). Only
// the first token of that block is kept as PO# - good enough for the common
// single-value case; a rare multi-value PO# is truncated to its first
// value rather than guessed at.
const GRIFFITH_LINE_RE =
  /^(\d{2}\/\d{2}\/\d{4})\s+\d{2}\/\d{2}\/\d{4}\s+(#\S+)\s+#\S+\s+(.+?)\s+HARVEST BEST INC\s+(?:\$[\d,]+\.\d{2}\s+){5}\$([\d,]+\.\d{2})\s*$/;

function parseGriffithLine(rawLine: string): ParsedInvoiceRow | null {
  const m = rawLine.trim().match(GRIFFITH_LINE_RE);
  if (!m) return null;
  const [, invOn, invNo, poBlock, balanceDue] = m;
  const poFirstToken = poBlock.trim().split(/\s+/)[0] ?? "";

  return {
    // Keeps the "#" prefix (unlike DSV/Jear's plain digits) - every Griffith
    // invoice already on file was imported that way (matching the "#" the
    // source PDF itself displays), so dropping it here would silently
    // duplicate every invoice already tracked instead of recognizing it as
    // already imported.
    invoice_no: invNo,
    invoice_date: parseUsDateToIso(invOn),
    customer_po: poFirstToken.replace(/^#/, ""),
    amount: parseMoney(balanceDue),
  };
}

export function parseGriffithPdfText(text: string): ParseResult {
  const rows = text
    .split(/\r?\n/)
    .map(parseGriffithLine)
    .filter((r): r is ParsedInvoiceRow => r !== null);

  if (rows.length === 0) {
    return {
      rows: [],
      error: "Couldn't find any invoice rows in this Griffith statement - make sure it is the carrier's statement PDF.",
    };
  }
  return { rows };
}

// Jerue's "Account Statement" PDF - unpdf extracts this one in normal
// reading order too, one data row per line:
//   Invoice#  PO#  ShipDate  Inv.Date  DaysOpen  Amount  Paid/Credits  BalanceDue
// PO# is always a single token here (no embedded spaces like Griffith's),
// so this can anchor on the fixed token shape directly rather than needing
// a named end-anchor. Amount (the original invoiced amount) is read, not
// Balance Due (which nets out payments/credits) - matching what was asked
// for.
const JERUE_LINE_RE =
  /^(\S+)\s+(\S+)\s+\d{1,2}\/\d{1,2}\/\d{4}\s+(\d{1,2}\/\d{1,2}\/\d{4})\s+\d+\s+([\d,]+\.\d{2})\s+[\d,]+\.\d{2}\s+[\d,]+\.\d{2}\s*$/;

function parseJerueLine(rawLine: string): ParsedInvoiceRow | null {
  const m = rawLine.trim().match(JERUE_LINE_RE);
  if (!m) return null;
  const [, invoiceNo, po, invDate, amount] = m;
  return {
    invoice_no: invoiceNo,
    invoice_date: parseUsDateToIso(invDate),
    customer_po: po,
    amount: parseMoney(amount),
  };
}

export function parseJeruePdfText(text: string): ParseResult {
  const rows = text
    .split(/\r?\n/)
    .map(parseJerueLine)
    .filter((r): r is ParsedInvoiceRow => r !== null);

  if (rows.length === 0) {
    return { rows: [], error: "Couldn't find any invoice rows in this Jerue statement - make sure it is the carrier's statement PDF." };
  }
  return { rows };
}

// Profreight's QuickBooks "Customer Open Balance" PDF - unpdf extracts this
// one in normal reading order, one data row per line:
//   Type  Date  Num  Memo  DueDate  OpenBalance
// Memo (Customer PO) is free text that can contain spaces ("59624 (15222)")
// or be blank, so it's everything between Num and the Due Date anchor. Num
// keeps its "P-" prefix as printed. Only "Invoice" rows are read - the
// header, customer name, and Total lines never match.
const PROFREIGHT_LINE_RE =
  /^Invoice\s+(\d{1,2}\/\d{1,2}\/\d{4})\s+(\S+)\s+(?:(.*?)\s+)?\d{1,2}\/\d{1,2}\/\d{4}\s+(-?[\d,]+\.\d{2})\s*$/;

function parseProfreightLine(rawLine: string): ParsedInvoiceRow | null {
  const m = rawLine.trim().match(PROFREIGHT_LINE_RE);
  if (!m) return null;
  const [, invDate, num, memo, openBalance] = m;
  return {
    invoice_no: num,
    invoice_date: parseUsDateToIso(invDate),
    customer_po: (memo ?? "").trim(),
    amount: parseMoney(openBalance),
  };
}

export function parseProfreightPdfText(text: string): ParseResult {
  const rows = text
    .split(/\r?\n/)
    .map(parseProfreightLine)
    .filter((r): r is ParsedInvoiceRow => r !== null);

  if (rows.length === 0) {
    return {
      rows: [],
      error: "Couldn't find any invoice rows in this Profreight statement - make sure it is the carrier's statement PDF.",
    };
  }
  return { rows };
}

// Jear emails an Excel table rather than a PDF - it has no invoice date at
// all, only a Due Date, so invoice_date is backed into as due date minus 30
// days (Jear's standard terms). Supports both a real tab-separated paste
// (Excel) and the flattened one-cell-per-line shape Outlook produces when
// copying an email's table (no tabs survive at all, just Customer/JEAR PO/
// Customer PO/Amount Due/Due Date/Days Past Due repeating in that fixed
// order) - whichever shape the pasted text is actually in.
const JEAR_COLUMNS = ["customer", "jearpo", "customerpo", "amountdue", "duedate", "dayspastdue"] as const;

function jearRowFromCells(cells: string[], dueDateOffsetDays = -30): ParsedInvoiceRow | null {
  const [, jearPo, customerPo, amountDue, dueDate] = cells;
  if (!jearPo) return null;
  const dueIso = parseUsDateToIso(dueDate ?? "");
  return {
    invoice_no: jearPo.trim(),
    invoice_date: dueIso ? addDays(dueIso, dueDateOffsetDays) : null,
    customer_po: (customerPo ?? "").trim(),
    amount: parseMoney(amountDue ?? ""),
  };
}

// Minimal RFC4180-ish CSV line splitter - handles quoted fields (embedded
// commas, escaped "" quotes), the one thing a plain split(",") can't. Kept
// separate from parseJearPastedTable's tab/flattened-paste splitting since
// this is a genuinely different input channel (a file, not a paste).
export function splitCsvLine(line: string): string[] {
  const cells: string[] = [];
  let cur = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"') {
        if (line[i + 1] === '"') {
          cur += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        cur += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      cells.push(cur);
      cur = "";
    } else {
      cur += ch;
    }
  }
  cells.push(cur);
  return cells.map((c) => c.trim());
}

// Jear's "Weekly SOA" CSV export (Upload Statement, separate from the Paste
// Statement flow above) - same six columns, but its own due-date-to-
// invoice-date offset (21 days, not 30) since the user asked to keep this
// upload path independent of the paste flow's existing terms rather than
// changing parseJearPastedTable's behavior.
export function parseJearStatementCsv(raw: string): ParseResult {
  const lines = raw
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l !== "");
  if (lines.length === 0) {
    return { rows: [], error: "That file looks empty." };
  }

  const grid = lines.map(splitCsvLine);
  const startIdx = grid[0][0]?.toLowerCase() === "customer" ? 1 : 0;

  const rows: ParsedInvoiceRow[] = grid
    .slice(startIdx)
    .filter((r) => r.some((c) => c !== ""))
    .map((cells) => jearRowFromCells(cells, -21))
    .filter((r): r is ParsedInvoiceRow => r !== null);

  if (rows.length === 0) {
    return { rows: [], error: "Couldn't find any invoice rows - make sure this is Jear's Weekly SOA export." };
  }
  return { rows };
}

export function parseJearPastedTable(raw: string): ParseResult {
  const lines = raw
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l !== "");

  if (lines.length === 0) {
    return { rows: [], error: "Nothing pasted." };
  }

  let rows: ParsedInvoiceRow[];
  if (lines.some((l) => l.includes("\t"))) {
    const grid = lines.map((l) => l.split("\t").map((c) => c.trim()));
    const startIdx = grid[0][0]?.toLowerCase() === "customer" ? 1 : 0;
    rows = grid
      .slice(startIdx)
      .filter((r) => r.some((c) => c !== ""))
      .map((cells) => jearRowFromCells(cells))
      .filter((r): r is ParsedInvoiceRow => r !== null);
  } else {
    const startIdx = lines[0].toLowerCase() === "customer" ? JEAR_COLUMNS.length : 0;
    const dataLines = lines.slice(startIdx);
    rows = [];
    for (let i = 0; i + JEAR_COLUMNS.length - 1 < dataLines.length; i += JEAR_COLUMNS.length) {
      const row = jearRowFromCells(dataLines.slice(i, i + JEAR_COLUMNS.length));
      if (row) rows.push(row);
    }
  }

  if (rows.length === 0) {
    return {
      rows: [],
      error: "Couldn't find any invoice rows - paste the whole emailed table, including its header row.",
    };
  }
  return { rows };
}

// PGTrans's own "Open Invoices" export (a QuickBooks-style report, pasted
// as tab-separated text - a spreadsheet .xls export copy-pastes the same
// way, no upload needed). Columns are fixed by position (Date, Type, No.,
// Customer, Memo, Amount, Status) rather than keyword-matched like
// parsePastedInvoices, since "No." doesn't contain either of that parser's
// invoice-number keywords ("inv", "bill") and would otherwise go
// unrecognized. There's no Customer PO column at all in this format.
const PGTRANS_COL = { date: 0, invoiceNo: 2, amount: 5 } as const;

// Scotlynn's statement of account, a small table in the body of their "Welcome back" / statement email:
//   Order | Reference | Bill date | Amount | Age
// Order is Scotlynn's own number (the invoice), Reference is our order / PO. The email text has each cell on its own line, so the whole
// thing is read as one run of text after the header.
export const SCOTLYNN_TABLE = /Order\s+Reference\s+Bill\s+date\s+Amount\s+Age/i;

export function parseScotlynnStatementText(raw: string): ParseResult {
  const flat = raw.replace(/\r/g, "").replace(/[\t\n]+/g, " ").replace(/\s+/g, " ");
  const head = flat.match(SCOTLYNN_TABLE);
  if (!head || head.index === undefined) return { rows: [], error: "Couldn't find Scotlynn's statement table (Order / Reference / Bill date / Amount / Age)." };
  let after = flat.slice(head.index + head[0].length);
  const end = after.search(/Accepted Payment|Remittance\s*&|Thank you/i);
  if (end > 0) after = after.slice(0, end);
  const rows: ParsedInvoiceRow[] = [];
  for (const m of after.matchAll(/(\d{5,})\s+(.+?)\s+(\d{1,2}\/\d{1,2}\/\d{4})\s+\$?\s*(-?[\d,]+\.\d{2})\s+(\d+)(?=\s|$)/g)) {
    rows.push({ invoice_no: m[1], invoice_date: parseUsDateToIso(m[3]), customer_po: m[2].trim(), amount: parseMoney(m[4]) });
  }
  return rows.length > 0 ? { rows } : { rows: [], error: "No invoice rows found in Scotlynn's table." };
}

export function parsePgtransPastedTable(raw: string): ParseResult {
  const lines = raw
    .split(/\r?\n/)
    .map((l) => l.replace(/\s+$/, ""))
    .filter((l) => l.trim() !== "");

  if (lines.length === 0) {
    return { rows: [], error: "Nothing pasted." };
  }

  const grid = lines.map((l) => l.split("\t"));
  // Skips the report's own "Type: All transactions Status: Open ..."
  // parameter line above the real header, wherever it appears.
  const headerIdx = grid.findIndex((r) => (r[0] ?? "").trim().toLowerCase() === "date");
  const dataRows = headerIdx >= 0 ? grid.slice(headerIdx + 1) : grid;

  const rows: ParsedInvoiceRow[] = dataRows
    .filter((r) => (r[PGTRANS_COL.date] ?? "").trim() !== "" && (r[PGTRANS_COL.invoiceNo] ?? "").trim() !== "")
    .map((r) => ({
      invoice_no: (r[PGTRANS_COL.invoiceNo] ?? "").trim(),
      invoice_date: parseUsDateToIso((r[PGTRANS_COL.date] ?? "").trim()),
      customer_po: "",
      amount: parseMoney(r[PGTRANS_COL.amount] ?? ""),
    }));

  if (rows.length === 0) {
    return {
      rows: [],
      error: "Couldn't find any invoice rows - paste the whole export, including its header row.",
    };
  }
  return { rows };
}

// AMP's ("A.M.P. Carriers, LLC") "A/R Aging QuickZoom" PDF - a QuickBooks
// report wide enough that printing it to PDF splits it across two pages:
// Type/Date/Num/P.O. #/Name/Aging on page 1, Open Balance alone on page 2,
// in the same row order. unpdf extracts both pages in normal reading order
// one after the other (verified directly against a real export - no column
// scrambling like DSV's PDF), so each invoice row is matched to its amount
// positionally: the Nth invoice line pairs with the Nth dollar amount after
// the "Open Balance" header. P.O. # is anchored the same way Griffith's is
// (against the literal "Harvest Best Inc" customer name) since it can
// itself contain a space, e.g. "34933 B".
// A newer export fits on one page with the Open Balance at the end of each invoice line
// ("Invoice 09/18/2026 57021 35125 Harvest Best Inc 74 520.00"); those lines carry their own amount.
const AMP_LINE_RE = /^Invoice\s+(\d{1,2}\/\d{1,2}\/\d{4})\s+(\S+)(?:\s+(.+?))?\s+Harvest Best Inc\s+\d+(?:\s+([\d,]+\.\d{2}))?\s*$/;

export function parseAmpPdfText(text: string): ParseResult {
  const lines = text.split(/\r?\n/).map((l) => l.trim());

  const invoiceRows = lines
    .map((line) => line.match(AMP_LINE_RE))
    .filter((m): m is RegExpMatchArray => m !== null)
    .map((m) => ({
      invoice_no: m[2],
      invoice_date: parseUsDateToIso(m[1]),
      customer_po: (m[3] ?? "").trim(),
      inlineAmount: m[4] ? parseMoney(m[4]) : null,
    }));

  if (invoiceRows.length === 0) {
    return { rows: [], error: "Couldn't find any invoice rows in this AMP statement - make sure it is AMP's A/R Aging statement PDF." };
  }

  // One-page layout: every invoice line already has its Open Balance.
  if (invoiceRows.every((r) => r.inlineAmount !== null)) {
    return { rows: invoiceRows.map(({ inlineAmount, ...r }) => ({ ...r, amount: inlineAmount as number })) };
  }

  const balanceHeaderIdx = lines.findIndex((l) => l === "Open Balance");
  if (balanceHeaderIdx === -1) {
    return {
      rows: [],
      error: "Couldn't find the Open Balance column in this AMP statement - make sure it is the carrier's statement PDF.",
    };
  }
  const amounts = lines
    .slice(balanceHeaderIdx + 1)
    .filter((l) => /^[\d,]+\.\d{2}$/.test(l))
    .slice(0, invoiceRows.length)
    .map(parseMoney);

  if (amounts.length !== invoiceRows.length) {
    return {
      rows: [],
      error: "Couldn't match every invoice to an Open Balance amount - make sure it is the carrier's statement PDF.",
    };
  }

  const rows: ParsedInvoiceRow[] = invoiceRows.map((r, i) => ({ invoice_no: r.invoice_no, invoice_date: r.invoice_date, customer_po: r.customer_po, amount: amounts[i] }));
  return { rows };
}

// Ali-Mat Logistics LLC's own statement PDF - unpdf extracts it in normal
// reading order, one row per line. Two layouts have been seen:
//   1. Date  "Invoice #NNNN: Due MM/DD/YYYY."  Amount  Open Amount
//   2. Date  "Invoice #NNNN"  Amount  Running Balance   (the "Statement NO." layout,
//      which also has Balance Forward and Payment lines and an aging summary on top)
// The invoice number is embedded inside the Description text rather than
// its own column, and a repeated due date is dropped - neither is needed on
// this list. No Customer PO column exists in this format. Amount (the
// original invoiced amount) is read, same choice as Jerue's parser above.
// Only Invoice lines are read: Balance Forward (invoices from before this
// statement's first row, not itemized) and Payment lines never match, so
// older invoices already on the list are not touched.
const ALIMAT_LINE_RE =
  /^(\d{1,2}\/\d{1,2}\/\d{4})\s+Invoice\s*#\s*(\d+):?(?:\s+Due\s+\d{1,2}\/\d{1,2}\/\d{4}\.?)?\s+([\d,]+\.\d{2})\s+-?[\d,]+\.\d{2}\s*$/;

function parseAlimatLine(rawLine: string): ParsedInvoiceRow | null {
  const m = rawLine.trim().match(ALIMAT_LINE_RE);
  if (!m) return null;
  const [, date, invoiceNo, amount] = m;
  return {
    invoice_no: invoiceNo,
    invoice_date: parseUsDateToIso(date),
    customer_po: "",
    amount: parseMoney(amount),
  };
}

// Ali-Mat's own INVOICE PDF (one invoice per file, forwarded to HOPS as "New payment request from Ali-Mat Logistics LLC -
// invoice NNNN"). unpdf reads it as one labelled field per line:
//   Invoice no.: 2505 / Terms: Due on receipt / Invoice date: 10/01/2026 / Due date: 10/01/2026 / ... / Total $50.00
// Total (the invoiced amount) is read. The line item only carries a reference number and a description, not a customer
// PO, so Customer PO is left blank (the statement has no PO column either).
export function isAlimatInvoiceText(text: string): boolean {
  return /Invoice details/i.test(text) && /Invoice\s*no\.?\s*:\s*\d+/i.test(text);
}

export function parseAlimatInvoicePdfText(text: string): ParseResult {
  if (!/ali[\s_-]?mat/i.test(text)) return { rows: [], error: "This isn't an Ali-Mat invoice." };
  const invoiceNo = text.match(/Invoice\s*no\.?\s*:\s*(\d+)/i)?.[1];
  const invoiceDate = text.match(/Invoice date\s*:\s*(\d{1,2}\/\d{1,2}\/\d{4})/i)?.[1];
  const amount = text.match(/(?<![A-Za-z])Total\s+\$?\s*([\d,]+\.\d{2})/i)?.[1];
  if (!invoiceNo || amount === undefined) return { rows: [], error: "Couldn't find an invoice number and Total in this Ali-Mat invoice." };
  return { rows: [{ invoice_no: invoiceNo, invoice_date: invoiceDate ? parseUsDateToIso(invoiceDate) : null, customer_po: "", amount: parseMoney(amount) }] };
}

// Whether a PDF from a carrier that sends single invoices is a STATEMENT (many invoices, counts as checking the carrier)
// rather than one invoice.
export function isCarrierStatementPdf(carrier: string, text: string): boolean {
  if (carrier === "FREIGHTUP") return isFreightupStatementText(text);
  if (carrier === "RAPIDO") return isRapidoStatementText(text);
  if (carrier === "AFNIN") return isAfninStatementText(text);
  // PGTrans's invoice PDF is one invoice; only its own spreadsheet export is a statement (and that is never a PDF).
  if (carrier === "PGTRANS") return !isPgtransInvoiceText(text);
  // AMP's statement is its QuickBooks "A/R Aging QuickZoom" report.
  if (carrier === "AMP") return /A\/R Aging/i.test(text);
  return carrier === "ALIMAT" ? !isAlimatInvoiceText(text) : isFreightBillingStatement(text);
}

export function parseAlimatPdfText(text: string): ParseResult {
  // A single invoice rather than the statement.
  if (isAlimatInvoiceText(text)) return parseAlimatInvoicePdfText(text);
  const rows = text
    .split(/\r?\n/)
    .map(parseAlimatLine)
    .filter((r): r is ParsedInvoiceRow => r !== null);

  if (rows.length === 0) {
    return { rows: [], error: "Couldn't find any invoice rows in this Ali-Mat statement or invoice - make sure it is the carrier's statement or invoice PDF." };
  }
  return { rows };
}

// Freightup Logistics Inc (QuickBooks): its statement lists "DATE  Invoice #4304  AMOUNT  BALANCE  View and pay" per line,
//   11/25/2026 Invoice #4304 4,550.00 4,550.00 View and pay
// and its invoice PDF is one labelled page: "INVOICE 4355 / DATE 12/01/2026 / ... / BALANCE DUE $2,050.00".
// Amount is the invoiced amount (not the running balance). A credit memo line is kept as a negative amount.
const FREIGHTUP_STATEMENT_ROW = /^(\d{1,2}\/\d{1,2}\/\d{4})\s+(Invoice|Credit Memo)\s*#\s*(\S+)\s+(-?\$?\s?[\d,]+\.\d{2})\s+-?\$?\s?[\d,]+\.\d{2}(?:\s|$)/i;
export function isFreightupStatementText(text: string): boolean {
  return text.split(/\r?\n/).some((l) => FREIGHTUP_STATEMENT_ROW.test(l.trim()));
}

export function parseFreightupPdfText(text: string): ParseResult {
  if (isFreightupStatementText(text)) {
    const rows: ParsedInvoiceRow[] = [];
    for (const raw of text.split(/\r?\n/)) {
      const m = raw.trim().match(FREIGHTUP_STATEMENT_ROW);
      if (!m) continue;
      let amount = parseMoney(m[4].replace(/[\s$]/g, ""));
      if (amount !== null && /credit/i.test(m[2]) && amount > 0) amount = -amount;
      rows.push({ invoice_no: m[3], invoice_date: parseUsDateToIso(m[1]), customer_po: "", amount });
    }
    return { rows };
  }
  const invoiceNo = text.match(/^INVOICE[ \t]+(\w+)/im)?.[1];
  const invoiceDate = text.match(/^DATE[ \t]+(\d{1,2}\/\d{1,2}\/\d{4})/im)?.[1];
  const amount = text.match(/BALANCE DUE[ \t]+\$?\s*([\d,]+\.\d{2})/i)?.[1];
  if (!invoiceNo || amount === undefined) return { rows: [], error: "Couldn't find an invoice number and Balance Due in this Freightup invoice." };
  return { rows: [{ invoice_no: invoiceNo, invoice_date: invoiceDate ? parseUsDateToIso(invoiceDate) : null, customer_po: "", amount: parseMoney(amount) }] };
}

// The STATEMENT PDF carriers billing through the same freight-billing system send (RWB Trucking, Primary Freight):
//   Date | Invoice Number | Pro Number | PO Number | Shipper Ref # | Due Date | Amount | Open Amount
// Pro Number, PO Number and Shipper Ref # can each be blank, so a row's middle is just whatever is left between the
// invoice number and the due date. unpdf reads one row per line, e.g.
//   11/23/2026 132748395 3415 P2611-038-610124 36057 1/7/2027 $1,800.00 $1,800.00
//   11/24/2026 132890178 #36056, #36166 12/24/2026 $2,650.00 $2,650.00
// Customer PO is the PO Number column: the Pxxxx-xxx-xxxxxx reference when the row has one, otherwise what's left.
// Amount is the invoiced Amount, not the Open Amount (same as the carriers' invoices and other statements).
export function isFreightBillingStatement(text: string): boolean {
  return /\bSTATEMENT\b/.test(text) && /Open Amount/i.test(text) && /Invoice Number/i.test(text);
}

export function parseFreightBillingStatementPdfText(text: string): ParseResult {
  const rows: ParsedInvoiceRow[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const m = raw.trim().match(/^(\d{1,2}\/\d{1,2}\/\d{4})\s+(\S+)\s+(.*?)\s*(\d{1,2}\/\d{1,2}\/\d{4})\s+\$?\s*([\d,]+\.\d{2})\s+\$?\s*([\d,]+\.\d{2})$/);
    if (!m) continue;
    const middle = m[3].trim().split(/\s+/).filter(Boolean);
    const pos = middle.filter((t) => /^[A-Z]\d{4}-\d{3}-\d+$/i.test(t));
    rows.push({
      invoice_no: m[2],
      invoice_date: parseUsDateToIso(m[1]),
      customer_po: pos.length > 0 ? pos.join(", ") : middle.join(" "),
      amount: parseMoney(m[5]),
    });
  }
  if (rows.length === 0) return { rows: [], error: "Couldn't find any invoice rows in this statement." };
  return { rows };
}

// Premier Global Transportation ("PG Trans", file names start "PGT - Billing Documents - 67792 (35843).pdf"): one invoice per
// PDF, forwarded to HOPS as it arrives, usually with our own rate confirmation and the signed BOL behind it. unpdf reads the
// invoice page's boxes out of order but each value on its own line:
//   Date Invoice # / Customer PO / 35843 / 11/04/2026 / Qty / ... / Mode / Brokerage / 67792 / INVOICE / ... / Total $2,400.00
// The invoice number is the number right above the word INVOICE. Customer PO is the box on the invoice (our order number,
// sometimes with a note like "temple - 35823"); the date is the one under it. Total is the invoiced amount, before any payment.
export function isPgtransInvoiceText(text: string): boolean {
  return /Premier Global Transportation/i.test(text) && /(\d{4,})\s*\n\s*INVOICE\b/.test(text);
}

export function parsePgtransInvoicePdfText(text: string): ParseResult {
  const invoiceNo = text.match(/(\d{4,})\s*\n\s*INVOICE\b/)?.[1];
  const box = text.match(/Customer PO\s*\n([^\n]*)\n(\d{1,2}\/\d{1,2}\/\d{4})\s*\n/i);
  const date = box?.[2] ?? text.match(/\b(\d{1,2}\/\d{1,2}\/\d{4})\s*\nQty/)?.[1];
  const po = (box?.[1] ?? "").trim();
  const amount = text.match(/(?<![A-Za-z])Total\s+\$\s*([\d,]+\.\d{2})/)?.[1];
  if (!invoiceNo || amount === undefined) return { rows: [], error: "Couldn't find an invoice number and Total in this Premier Global Transportation invoice." };
  return { rows: [{ invoice_no: invoiceNo, invoice_date: date ? parseUsDateToIso(date) : null, customer_po: po, amount: parseMoney(amount) }] };
}

// PGTrans sends either its QuickBooks "Open Invoices" export (a table) or one invoice PDF at a time.
export function parsePgtransAny(text: string): ParseResult {
  return isPgtransInvoiceText(text) ? parsePgtransInvoicePdfText(text) : parsePgtransPastedTable(text);
}

// RWB and Primary Freight: a statement lists every open invoice; a single invoice PDF is one line.
export function parseFreightBillingPdfText(text: string): ParseResult {
  return isFreightBillingStatement(text) ? parseFreightBillingStatementPdfText(text) : parseRwbInvoicePdfText(text);
}

// RWB Trucking's own invoice PDF (not a statement - one invoice per file, forwarded to HOPS as it arrives).
// unpdf reads it in normal order, one labelled field per line:
//   Invoice # 132748395 / PO Number P2611-038-610124 / Invoice Date 11/23/2026 / ... / Total Due $1,800.00
// Total Due (the invoiced amount, before any payment) is read rather than Balance Due, matching the statements.
export function parseRwbInvoicePdfText(text: string): ParseResult {
  const invoiceNo = text.match(/Invoice\s*#\s*(\d+)/i)?.[1];
  const invoiceDate = text.match(/Invoice Date[ \t]+(\d{1,2}\/\d{1,2}\/\d{4})/i)?.[1];
  const amount = text.match(/Total Due[ \t]+\$?\s*([\d,]+\.\d{2})/i)?.[1];
  // PO Number can be left blank - only a value on the same line counts (the next line is another label).
  const po = text.match(/PO Number[ \t]+(\S+)/i)?.[1] ?? text.match(/PO Reference:[ \t]+(\S+)/i)?.[1] ?? "";
  if (!invoiceNo || amount === undefined) {
    return { rows: [], error: "Couldn't find an invoice number and Total Due in this RWB invoice." };
  }
  return {
    rows: [{ invoice_no: invoiceNo, invoice_date: invoiceDate ? parseUsDateToIso(invoiceDate) : null, customer_po: /^(payment|invoice)$/i.test(po) ? "" : po, amount: parseMoney(amount) }],
  };
}

// AFNIN's STATEMENT (its own PDF, headed just "STATEMENT / HARVEST BEST" - it never says AFNIN, so the invoice numbers, AF271B and
// the like, are what identify it). unpdf reads one row per line: "DATE INVOICE BALANCE COMMENTS", e.g.
//   10/5/26 AF251B 525    /    12/4/26 AF281B CM -170 CREDIT MEMO    /    TOTAL.- 4,360
// A credit memo is kept as a negative amount.
const AFNIN_STATEMENT_ROW = /^(\d{1,2}\/\d{1,2}\/\d{2,4})\s+(AF[A-Z0-9-]*\d[A-Z0-9-]*)\s+(?:(CM)\s+)?(-?\$?\s?[\d,]+(?:\.\d{2})?)(?:\s|$)/i;
export function isAfninStatementText(text: string): boolean {
  return /STATEMENT/i.test(text) && !/INVOICE:\s*[A-Z0-9]/i.test(text) && text.split(/\r?\n/).some((l) => AFNIN_STATEMENT_ROW.test(l.trim()));
}
function parseAfninStatementText(text: string): ParseResult {
  const rows: ParsedInvoiceRow[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const m = raw.trim().match(AFNIN_STATEMENT_ROW);
    if (!m) continue;
    let amount = parseMoney(m[4].replace(/\s/g, ""));
    if (amount !== null && m[3] && amount > 0) amount = -amount;
    rows.push({ invoice_no: m[2].toUpperCase(), invoice_date: parseUsDateToIso(m[1]), customer_po: "", amount });
  }
  if (rows.length === 0) return { rows: [], error: "Couldn't find any invoice rows in this AFNIN statement." };
  return { rows };
}

// AFNIN Logistics' own invoice PDF (one invoice per file, forwarded to HOPS as it arrives, usually with a separate
// scanned "POD_Invoice_..." file that has no text). unpdf reads it as:
//   AFNIN LOGISTICS AND SUPPLY LLC DATE: 11/10/2026 / INVOICE: AF271B / ... one "FREIGHT ... PU# ... PO# ... $ 85.00"
//   line per truck (a PO# can wrap onto the next line) / SUBTOTAL 625.00$ / TOTAL 625.00$
// The Customer PO column gets every PO# on the invoice.
export function parseAfninInvoicePdfText(text: string): ParseResult {
  if (isAfninStatementText(text)) return parseAfninStatementText(text);
  // Only an AFNIN invoice: this parser also gets tried on files that name no carrier, so it must not match other carriers' PDFs.
  if (!/AFNIN/i.test(text)) return { rows: [], error: "This isn't an AFNIN invoice." };
  const invoiceNo = text.match(/INVOICE:\s*([A-Z0-9-]+)/i)?.[1];
  const invoiceDate = text.match(/DATE:\s*(\d{1,2}\/\d{1,2}\/\d{4})/i)?.[1];
  // TOTAL, not SUBTOTAL; the amount can sit either side of its "$".
  const amount = text.match(/(?<![A-Za-z])TOTAL\s*\$?\s*([\d,]+\.\d{2})/i)?.[1];
  if (!invoiceNo || amount === undefined) {
    return { rows: [], error: "Couldn't find an invoice number and TOTAL in this AFNIN invoice." };
  }
  const pos = [...new Set([...text.matchAll(/PO#\s*([A-Z0-9-]+)/gi)].map((m) => m[1]))];
  return {
    rows: [{ invoice_no: invoiceNo, invoice_date: invoiceDate ? parseUsDateToIso(invoiceDate) : null, customer_po: pos.join(", "), amount: parseMoney(amount) }],
  };
}

// Ro-Ca Carriers, LLC's own invoice PDF (one invoice per file; the same invoice is sometimes a scan with the signed
// PODs behind it - the Freight Statements agent turns a scan into this same labelled text first). unpdf reads a typed one as:
//   INVOICE # 1484 / address, Roca.carriers21@gmail.com / BILL TO: HARVEST BEST INC / ... DATE: PRICE rows /
//   TOTAL DUE $1,265.00 / ... Date : 10/5/2026
// Only a Ro-Ca invoice: this parser also gets tried on files that name no carrier.
export const ROCA_NAME = /ro[\s._-]?ca[\s._-]?carriers/i;
export function parseRocaInvoicePdfText(text: string): ParseResult {
  if (!ROCA_NAME.test(text)) return { rows: [], error: "This isn't a Ro-Ca invoice." };
  const invoiceNo = text.match(/INVOICE\s*#\s*:?\s*(\d+)/i)?.[1];
  const invoiceDate = text.match(/(?<![A-Za-z])Date\s*:\s*(\d{1,2}\/\d{1,2}\/\d{4})/i)?.[1];
  const amount = text.match(/TOTAL\s*DUE\s*:?\s*\$?\s*([\d,]+(?:\.\d{2})?)/i)?.[1];
  if (!invoiceNo || amount === undefined) return { rows: [], error: "Couldn't find an invoice number and TOTAL DUE in this Ro-Ca invoice." };
  return { rows: [{ invoice_no: invoiceNo, invoice_date: invoiceDate ? parseUsDateToIso(invoiceDate) : null, customer_po: "", amount: parseMoney(amount) }] };
}

// Rapido & Furioso Logistics LLC (QuickBooks-made PDFs). Its invoices can come several to a file (one per page - "harvest.pdf"
// is invoices 9245, 9256 and 10122 together) or one to a file, and its STATEMENT lists every open invoice:
//   Invoice:   Invoice details / Invoice no.: 9245 / Invoice date: 06/01/2026 / 1. Delivery ponce to fast&fresh #13633 1 $275.00 $275.00 / Total $275.00
//   Statement: STATEMENT NO. 9803 / DATE 10/30/2026 / TOTAL DUE $740.00 / 06/01/2026 Invoice #9245: Due 06/08/2026. 275.00 275.00
// The emails come from the carrier's accounts-payable address ("F&F AP"), so only the PDF's own text names the carrier.
// Customer PO holds the order numbers written on the delivery lines (#13633). Amount is the invoiced amount, not the open amount.
export const RAPIDO_NAME = /rapido\s*(?:&|and|y)?\s*furioso/i;
export function isRapidoStatementText(text: string): boolean {
  return /STATEMENT\s*NO\.?\s*\d+/i.test(text);
}
export function parseRapidoPdfText(text: string): ParseResult {
  if (!RAPIDO_NAME.test(text)) return { rows: [], error: "This isn't a Rapido & Furioso invoice or statement." };
  const rows: ParsedInvoiceRow[] = [];
  if (isRapidoStatementText(text)) {
    for (const raw of text.split(/\r?\n/)) {
      const m = raw.trim().match(/^(\d{1,2}\/\d{1,2}\/\d{4})\s+Invoice\s*#\s*(\d+)\s*:.*?\s([\d,]+\.\d{2})\s+[\d,]+\.\d{2}$/i);
      if (m) rows.push({ invoice_no: m[2], invoice_date: parseUsDateToIso(m[1]), customer_po: "", amount: parseMoney(m[3]) });
    }
    if (rows.length === 0) return { rows: [], error: "Couldn't find any invoice rows in this Rapido & Furioso statement." };
    return { rows };
  }
  const seen = new Set<string>();
  for (const part of text.split(/Invoice details/i).slice(1)) {
    const invoiceNo = part.match(/Invoice\s*no\.?\s*:\s*(\d+)/i)?.[1];
    const invoiceDate = part.match(/Invoice date\s*:\s*(\d{1,2}\/\d{1,2}\/\d{4})/i)?.[1];
    const amount = part.match(/(?<![A-Za-z])Total\s+\$?\s*([\d,]+\.\d{2})/i)?.[1];
    if (!invoiceNo || amount === undefined || seen.has(invoiceNo)) continue;
    seen.add(invoiceNo);
    const refs = [...new Set([...part.matchAll(/#\s*([A-Z0-9-]*\d[A-Z0-9-]*)/gi)].map((r) => r[1]))];
    rows.push({ invoice_no: invoiceNo, invoice_date: invoiceDate ? parseUsDateToIso(invoiceDate) : null, customer_po: refs.join(", "), amount: parseMoney(amount) });
  }
  if (rows.length === 0) return { rows: [], error: "Couldn't find an invoice number and Total in this Rapido & Furioso invoice." };
  return { rows };
}

// Vita's Statement PDF. Vita sends TWO statements with the same layout: "Vita Express Transport, LLC" (the freight
// invoices - this is the carrier called Vita in HOPS) and "Vita Cold Storage LLC" (warehouse charges, which are not
// carrier invoices). Only the Transport one is read; the Cold Storage one is reported as not this carrier's.
// unpdf reads each invoice as:
//   09/29/2026 Invoice #7213: Due 09/29/2026. / PO# 0065535 (any number of reference lines) / 140.00 140.00
// Invoice number is stored as INV-7213 (how the accounting system's bills name them, so the two line up).
// Amount is the invoiced AMOUNT, not the open amount; Customer PO holds the reference lines.
export function isVitaColdStorage(text: string): boolean {
  return /Vita Cold Storage/i.test(text) && !/Vita Express Transport/i.test(text);
}

export function parseVitaStatementPdfText(text: string): ParseResult {
  if (!/Vita Express Transport/i.test(text)) return { rows: [], error: "This isn't Vita's Transport statement." };
  const rows: ParsedInvoiceRow[] = [];
  let current: { no: string; date: string; refs: string[] } | null = null;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    const head = line.match(/^(\d{2}\/\d{2}\/\d{4})\s+Invoice\s*#\s*(\d+)\s*:/i);
    if (head) {
      current = { no: head[2], date: head[1], refs: [] };
      continue;
    }
    if (!current) continue;
    const money = line.match(/^([\d,]+\.\d{2})\s+[\d,]+\.\d{2}$/);
    if (money) {
      rows.push({
        invoice_no: `INV-${current.no}`,
        invoice_date: parseUsDateToIso(current.date),
        customer_po: current.refs.join(", "),
        amount: parseMoney(money[1]),
      });
      current = null;
      continue;
    }
    // A page's repeated "Current Due / 1-30 Days ..." summary, or a column header, ends the reference lines.
    if (/^(Current|Due|Amount|DATE\b|\d+(-|\+)\s*\d*\s*Days|Past Due)/i.test(line)) continue;
    if (line) current.refs.push(line.replace(/^PO#\s*/i, ""));
  }
  if (rows.length === 0) return { rows: [], error: "Couldn't find any invoice rows in this Vita statement." };
  return { rows };
}

// U & P Transport LLC sends the "Funded Detail Aging By Days" report from its factoring company (Quickpay Funding).
// unpdf reads one invoice per line:
//   Invoice#  Invoice Date  Sch#  Invoice Amount  Balance  Age  {aging bucket}
//   1773 11/3/2026 143674 85.00 85.00 30 85.00
// The report has no customer PO, so that column stays blank. A funded invoice is on the report until it is paid, so
// the rows are the open invoices; the client total line at the bottom starts with "*" and is not read as an invoice.
const UP_LINE_RE = /^(\d+)\s+(\d{1,2}\/\d{1,2}\/\d{4})\s+(\d+)\s+([\d,]+\.\d{2})\s+([\d,]+\.\d{2})\s+(\d+)(?:\s+[\d,]+\.\d{2})*\s*$/;

export function parseUpPdfText(text: string): ParseResult {
  const rows: ParsedInvoiceRow[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const m = raw.trim().match(UP_LINE_RE);
    if (!m) continue;
    rows.push({ invoice_no: m[1], invoice_date: parseUsDateToIso(m[2]), customer_po: "", amount: parseMoney(m[4]) });
  }
  if (rows.length === 0) return { rows: [], error: "Couldn't find any invoice rows in this U & P statement - make sure it is the Funded Detail Aging report PDF." };
  return { rows };
}

// ---------------------------------------------------------------------------
// Which parser goes with which carrier. Shared by the Invoicing page (Upload / Paste Statement) and the
// Freight Statements agent, so an emailed statement is read exactly the way an uploaded one is. Keyed on the
// broker's exact name (see Broker rows in the brokers table).
export type StatementParser = (text: string) => ParseResult;

export const CARRIER_PARSERS = new Map<string, StatementParser>([
  ["AFNIN", parseAfninInvoicePdfText],
  ["ALIMAT", parseAlimatPdfText],
  ["AMP", parseAmpPdfText],
  ["DSV Logistics LLC", parseDsvPdfText],
  ["FREIGHTUP", parseFreightupPdfText],
  ["GRIFFITH", parseGriffithPdfText],
  ["JEAR", parseJearPastedTable],
  ["JERUE", parseJeruePdfText],
  ["PGTRANS", parsePgtransAny],
  ["PROFREIGHT", parseProfreightPdfText],
  ["RAPIDO", parseRapidoPdfText],
  ["ROCA", parseRocaInvoicePdfText],
  ["U&P", parseUpPdfText],
  // Matched to the broker whose name starts with "RWB" (its full name is "RWB Trucking, LLC./Wintrust Bank").
  ["RWB", parseFreightBillingPdfText],
  // Scotlynn: the statement is the table in the email itself.
  ["SCOTLYNN", parseScotlynnStatementText],
  // Primary Freight, LLC (a different carrier from Freightup Logistics Inc).
  ["PRIMARY FREIGHT", parseFreightBillingPdfText],
  ["VITA", parseVitaStatementPdfText],
]);

// Only these carriers send an actual PDF - Jear's is an emailed Excel table. PGTrans sends a spreadsheet export or one invoice PDF.
export const PDF_CARRIERS = new Set(["AFNIN", "ALIMAT", "AMP", "DSV Logistics LLC", "FREIGHTUP", "GRIFFITH", "JERUE", "PGTRANS", "PRIMARY FREIGHT", "PROFREIGHT", "RAPIDO", "ROCA", "RWB", "U&P", "VITA"]);

// Jear also sends a separate weekly CSV export ("Weekly SOA") with its own due-date-to-invoice-date terms.
export const CSV_CARRIERS = new Map<string, StatementParser>([["JEAR", parseJearStatementCsv]]);

// How each carrier's name shows up in an email's subject, a file name, the sender or the statement's own text.
export const CARRIER_NAME_HINTS: [string, RegExp][] = [
  ["AFNIN", /afnin/i],
  ["ALIMAT", /ali[\s_-]?mat/i],
  // Letters on either side rule a match out, but an underscore or digit doesn't ("AMP_statement.pdf" is AMP).
  ["AMP", /A\.M\.P\.|(?<![A-Za-z])AMP(?![A-Za-z])/],
  ["DSV Logistics LLC", /(?<![a-z])DSV(?![a-z])/i],
  ["GRIFFITH", /griffith/i],
  ["JEAR", /(?<![a-z])jear(?![a-z])/i],
  ["JERUE", /jerue/i],
  ["PGTRANS", /pg[\s_-]?trans|premier[\s_-]?global|(?<![A-Za-z])PGT(?![A-Za-z])/i],
  ["FREIGHTUP", /freight[\s_-]?up/i],
  ["PRIMARY FREIGHT", /primary[\s_-]?freight/i],
  ["PROFREIGHT", /pro[\s_-]?freight/i],
  ["RAPIDO", /rapido/i],
  ["SCOTLYNN", /scotlynn/i],
  ["ROCA", ROCA_NAME],
  ["RWB", /RWB\s+Trucking|(?<![A-Za-z])RWB(?![A-Za-z])/i],
  // "U & P Transport LLC" - the factoring report spells it with spaces around the ampersand.
  ["U&P", /(?<![A-Za-z])U\s?(?:&|and)\s?P(?![A-Za-z])/],
  ["VITA", /(?<![a-z])vita(?![a-z])/i],
];

// Other names a carrier's broker row can go by in HOPS (the parser is keyed on the name above).
const BROKER_NAME_ALIASES: [string, RegExp][] = [
  // Ali-Mat Logistics LLC, however the broker row spells it (Ali-Mat, Ali Mat, AliMat).
  ["ALIMAT", /^ali[s_-]?mat/i],
  // A.M.P. Carriers, LLC - the broker row is usually spelled with the dots (A.M.P. Carriers LLC), sometimes AMP.
  ["AMP", /^a\.?\s?m\.?\s?p\.?(?![a-z])/i],
  ["RAPIDO", /^rapido/i],
  ["ROCA", /^ro[\s._-]?ca(?![a-z])/i],
  ["SCOTLYNN", /^scotlynn/i],
  ["PRIMARY FREIGHT", /^primary/i],
  ["PGTRANS", /^(?:premier[\s_-]?global|pgt(?![a-z]))/i],
  ["U&P", /^u\s?(?:&|and)\s?p(?![a-z])/i],
];

// The parser key for a broker row's name: the exact key (any capitalization), a name that starts with it, or an alias.
export function carrierKeyForBrokerName(name: string): string | null {
  const n = name.trim().toLowerCase();
  const keys = [...CARRIER_PARSERS.keys()];
  const exact = keys.find((k) => k.toLowerCase() === n);
  if (exact) return exact;
  const starts = keys.filter((k) => n.startsWith(k.toLowerCase()));
  if (starts.length === 1) return starts[0];
  return BROKER_NAME_ALIASES.find(([, re]) => re.test(name))?.[0] ?? null;
}
