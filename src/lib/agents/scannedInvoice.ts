import Anthropic from "@anthropic-ai/sdk";
import { getDocumentProxy, renderPageAsImage } from "unpdf";
import { claudeConfigured } from "./parseReply";

// A carrier's invoice that is a SCAN (a picture inside a PDF, no text to read - Ro-Ca's 1501 and 1509 are). The first
// page is drawn as a picture and Claude reads the carrier's name, the invoice number, the date and the total. To be
// trusted, the line prices Claude reads must add up to the total it read; otherwise nothing is added and the sender is
// told to check it by hand.

const SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["carrier_name", "invoice_no", "invoice_date", "total_due", "line_prices"],
  properties: {
    carrier_name: { type: "string", description: "The company that issued the invoice, as printed at the top (the letterhead / logo), e.g. RO-CA CARRIERS, LLC." },
    invoice_no: { anyOf: [{ type: "string" }, { type: "null" }], description: "The invoice number, digits/letters only, as printed after INVOICE #." },
    invoice_date: { anyOf: [{ type: "string" }, { type: "null" }], description: "The invoice's own date (next to 'Date:' near the top), as MM/DD/YYYY. NOT a line's date." },
    total_due: { anyOf: [{ type: "number" }, { type: "null" }], description: "The TOTAL DUE amount printed at the bottom, as a number in dollars." },
    line_prices: { type: "array", items: { type: "number" }, description: "The PRICE of every line item in the table, in order, as numbers in dollars." },
  },
} as const;

export interface ScannedInvoice {
  carrierName: string;
  invoiceNo: string;
  invoiceDate: string | null;
  total: number;
}

export function canReadScans(): boolean {
  return claudeConfigured();
}

export async function readScannedInvoice(data: Buffer): Promise<ScannedInvoice | { error: string; notInvoice?: boolean }> {
  if (!claudeConfigured()) return { error: "it is a scan (a picture) and Claude isn't set up to read it" };
  let png: Buffer;
  try {
    const pdf = await getDocumentProxy(new Uint8Array(data));
    png = Buffer.from(await renderPageAsImage(pdf, 1, { canvasImport: () => import("@napi-rs/canvas"), scale: 1.6 }));
  } catch (err) {
    return { error: `couldn't open the scan (${err instanceof Error ? err.message : String(err)})` };
  }
  try {
    const client = new Anthropic();
    const response = await client.messages.create({
      model: "claude-haiku-4-5",
      max_tokens: 1500,
      output_config: { format: { type: "json_schema", schema: SCHEMA } },
      system:
        "You read the first page of a freight carrier's invoice to Harvest Best Inc. Copy the figures exactly as printed. Never guess: if something is unreadable, return null for it.",
      messages: [
        {
          role: "user",
          content: [
            { type: "image", source: { type: "base64", media_type: "image/png", data: png.toString("base64") } },
            { type: "text", text: "Read this invoice: the carrier's name, the invoice number, the invoice date, the TOTAL DUE, and every line's price." },
          ],
        },
      ],
    });
    const text = response.content.find((b) => b.type === "text");
    if (response.stop_reason === "refusal" || !text || text.type !== "text") return { error: "Claude couldn't read the scan" };
    const out = JSON.parse(text.text) as { carrier_name: string; invoice_no: string | null; invoice_date: string | null; total_due: number | null; line_prices: number[] };
    if (!out.invoice_no || out.total_due === null) return { error: "it is a scan without an invoice number and total", notInvoice: true };
    const sum = out.line_prices.reduce((s, n) => s + n, 0);
    if (out.line_prices.length === 0 || Math.abs(sum - out.total_due) > 0.01) {
      return { error: `read the scan but its lines add up to $${sum.toFixed(2)} and the total reads $${out.total_due.toFixed(2)}, so I didn't trust it - add invoice ${out.invoice_no} by hand` };
    }
    const date = out.invoice_date && /^\d{1,2}\/\d{1,2}\/\d{4}$/.test(out.invoice_date.trim()) ? out.invoice_date.trim() : null;
    return { carrierName: out.carrier_name, invoiceNo: out.invoice_no.trim(), invoiceDate: date, total: out.total_due };
  } catch (err) {
    return { error: `couldn't read the scan (${err instanceof Error ? err.message : String(err)})` };
  }
}

// The scan's facts as the labelled text a typed invoice has, so the same parser reads both.
export function scannedInvoiceAsText(s: ScannedInvoice): string {
  return [s.carrierName, `INVOICE # ${s.invoiceNo}`, s.invoiceDate ? `Date : ${s.invoiceDate}` : "", `TOTAL DUE $${s.total.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`]
    .filter(Boolean)
    .join("\n");
}
