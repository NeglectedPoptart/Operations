import Anthropic from "@anthropic-ai/sdk";
import { getDocumentProxy, renderPageAsImage } from "unpdf";
import { claudeConfigured } from "./parseReply";

// A carrier's invoice that is a SCAN (a picture inside a PDF, no text to read - Ro-Ca's 1501 and 1509 are). The first
// pages are drawn as pictures (a long invoice runs onto page 2, with its TOTAL DUE there - 1509 does; the scanned PODs
// follow the invoice, and are ignored) and Claude reads the carrier's name, the invoice number, the date, the total and every
// line's price. To be trusted, the line prices must add up to the total it read - a long invoice (1501 has 18 lines)
// is easy to drop a line from, so a read that doesn't add up is tried again with a stronger model before giving up.
// When neither adds up, nothing is added and the sender is told to check it by hand.

const SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["carrier_name", "invoice_no", "invoice_date", "total_due", "lines"],
  properties: {
    carrier_name: { type: "string", description: "The company that issued the invoice, as printed at the top (the letterhead / logo), e.g. RO-CA CARRIERS, LLC." },
    invoice_no: { anyOf: [{ type: "string" }, { type: "null" }], description: "The invoice number, digits/letters only, as printed after INVOICE #." },
    invoice_date: { anyOf: [{ type: "string" }, { type: "null" }], description: "The invoice's own date (next to 'Date:' near the top), as MM/DD/YYYY. NOT a line's date." },
    total_due: { anyOf: [{ type: "number" }, { type: "null" }], description: "The TOTAL DUE amount printed at the bottom, as a number in dollars." },
    lines: {
      type: "array",
      description: "EVERY row of the items table, top to bottom, one entry per row - do not skip or merge rows, even when many rows look alike.",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["date", "price"],
        properties: {
          date: { anyOf: [{ type: "string" }, { type: "null" }], description: "The row's own date as printed, or null if it has none." },
          price: { type: "number", description: "The row's PRICE in dollars." },
        },
      },
    },
  },
} as const;

// The reading is tried with the fast model first, then a stronger one.
// How many pages from the front are shown to Claude.
const PAGES = 2;
const MODELS = ["claude-haiku-4-5", "claude-sonnet-5-5"];

export interface ScannedInvoice {
  carrierName: string;
  invoiceNo: string;
  invoiceDate: string | null;
  total: number;
}

interface Reading {
  carrier_name: string;
  invoice_no: string | null;
  invoice_date: string | null;
  total_due: number | null;
  lines: { date: string | null; price: number }[];
}

async function readOnce(pngs: Buffer[], model: string): Promise<Reading> {
  const client = new Anthropic();
  const response = await client.messages.create({
    model,
    max_tokens: 4000,
    output_config: { format: { type: "json_schema", schema: SCHEMA } },
    system:
      "You read a freight carrier's invoice to Harvest Best Inc. You get its first pages as pictures. A long invoice continues on the next page and ends at the TOTAL DUE line; pages after that are scanned proof-of-delivery paperwork - ignore them. Copy the figures exactly as printed. Go through the items table row by row from the first row to the last and list every single row. Never guess: if something is unreadable, return null for it.",
    messages: [
      {
        role: "user",
        content: [
          ...pngs.map((png) => ({ type: "image" as const, source: { type: "base64" as const, media_type: "image/png" as const, data: png.toString("base64") } })),
          { type: "text" as const, text: "Read this invoice: the carrier's name, the invoice number, the invoice date, the TOTAL DUE (it may be on page 2), and every row of the table - across all of the invoice's pages - with its date and price." },
        ],
      },
    ],
  });
  const text = response.content.find((b) => b.type === "text");
  if (response.stop_reason === "refusal" || !text || text.type !== "text") throw new Error("Claude couldn't read the scan");
  return JSON.parse(text.text) as Reading;
}

export async function readScannedInvoice(data: Buffer): Promise<ScannedInvoice | { error: string; notInvoice?: boolean }> {
  if (!claudeConfigured()) return { error: "it is a scan (a picture) and Claude isn't set up to read it" };
  const pngs: Buffer[] = [];
  try {
    const pdf = await getDocumentProxy(new Uint8Array(data));
    for (let p = 1; p <= Math.min(PAGES, pdf.numPages); p++) {
      pngs.push(Buffer.from(await renderPageAsImage(pdf, p, { canvasImport: () => import("@napi-rs/canvas"), scale: 1.8 })));
    }
  } catch (err) {
    return { error: `couldn't open the scan (${err instanceof Error ? err.message : String(err)})` };
  }
  let lastError = "couldn't read the scan";
  for (const model of MODELS) {
    try {
      const out = await readOnce(pngs, model);
      if (!out.invoice_no || out.total_due === null) return { error: "it is a scan without an invoice number and total", notInvoice: true };
      const sum = out.lines.reduce((s, l) => s + l.price, 0);
      if (out.lines.length === 0 || Math.abs(sum - out.total_due) > 0.01) {
        lastError = `read the scan but its ${out.lines.length} lines add up to $${sum.toFixed(2)} and the total reads $${out.total_due.toFixed(2)}, so I didn't trust it - add invoice ${out.invoice_no} by hand`;
        continue;
      }
      const date = out.invoice_date && /^\d{1,2}\/\d{1,2}\/\d{4}$/.test(out.invoice_date.trim()) ? out.invoice_date.trim() : null;
      return { carrierName: out.carrier_name, invoiceNo: out.invoice_no.trim(), invoiceDate: date, total: out.total_due };
    } catch (err) {
      lastError = `couldn't read the scan (${err instanceof Error ? err.message : String(err)})`;
    }
  }
  return { error: lastError };
}

// The scan's facts as the labelled text a typed invoice has, so the same parser reads both.
export function scannedInvoiceAsText(s: ScannedInvoice): string {
  return [s.carrierName, `INVOICE # ${s.invoiceNo}`, s.invoiceDate ? `Date : ${s.invoiceDate}` : "", `TOTAL DUE $${s.total.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`]
    .filter(Boolean)
    .join("\n");
}
