import Anthropic from "@anthropic-ai/sdk";
import { claudeConfigured } from "./parseReply";

// Copies a screenshot of the iSolve inbound grid cell for cell, every column as printed (Supreme Tab > Inbound List).

export const DAILY_INBOUND_COLUMNS = ["whse", "type", "document", "truck_ref", "sender", "name", "from_place", "shipped", "rec_date", "status", "eta", "qty", "pallets", "checkin_status", "tg"] as const;
export type DailyInboundColumn = (typeof DAILY_INBOUND_COLUMNS)[number];
export type DailyInboundCells = Record<DailyInboundColumn, string | null>;

const cell = (description: string) => ({ anyOf: [{ type: "string" }, { type: "null" }], description });

const SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["rows"],
  properties: {
    rows: {
      type: "array",
      description: "Every row of the grid, top to bottom.",
      items: {
        type: "object",
        additionalProperties: false,
        required: [...DAILY_INBOUND_COLUMNS],
        properties: {
          whse: cell("Whse column, e.g. 01."),
          type: cell("Type column, e.g. PO or Lot."),
          document: cell("Document column exactly as printed, e.g. 16166 or G094.FCON-56."),
          truck_ref: cell("Truck / Ref column exactly as printed."),
          sender: cell("Sender column exactly as printed, e.g. 094 or FORTU."),
          name: cell("Name column exactly as printed."),
          from_place: cell("From column exactly as printed, e.g. Tochpan, Puebla."),
          shipped: cell("Shipped column exactly as printed, e.g. 12/14/2026."),
          rec_date: cell("Rec Date column exactly as printed."),
          status: cell("Status column exactly as printed, e.g. 2.Confirmed."),
          eta: cell("ETA column exactly as printed."),
          qty: cell("Qty column exactly as printed, commas included, e.g. 1,456."),
          pallets: cell("Pallets* column exactly as printed, e.g. 26.00."),
          checkin_status: cell("CheckIn Status column exactly as printed."),
          tg: cell("TG column exactly as printed."),
        },
      },
    },
  },
} as const;

const TYPES = ["image/png", "image/jpeg", "image/webp", "image/gif"] as const;

export async function readDailyInboundScreenshot(base64: string, mediaType: string): Promise<{ rows: DailyInboundCells[] } | { error: string }> {
  if (!claudeConfigured()) return { error: "Claude isn't set up on this server." };
  if (!(TYPES as readonly string[]).includes(mediaType)) return { error: "Paste a PNG or JPG screenshot." };
  try {
    const response = await new Anthropic().messages.create({
      model: "claude-sonnet-5-5",
      max_tokens: 8000,
      output_config: { format: { type: "json_schema", schema: SCHEMA } },
      system: "You copy a screenshot of an inbound grid from Harvest Best's warehouse system cell for cell. Copy every row exactly as printed, top to bottom, never skipping, merging or re-ordering rows, and never reformatting a cell. A row that looks selected or struck through is still a row - copy it. If a cell is blank return null for it. Never guess.",
      messages: [
        {
          role: "user",
          content: [
            { type: "image", source: { type: "base64", media_type: mediaType as (typeof TYPES)[number], data: base64 } },
            { type: "text", text: "Copy every row of this inbound grid, all columns." },
          ],
        },
      ],
    });
    const text = response.content.find((b) => b.type === "text");
    if (response.stop_reason === "refusal" || !text || text.type !== "text") return { error: "Claude couldn't read that screenshot." };
    const rows = (JSON.parse(text.text) as { rows: DailyInboundCells[] }).rows;
    if (rows.length === 0) return { error: "No rows found in that screenshot." };
    return { rows };
  } catch (err) {
    return { error: `Couldn't read the screenshot: ${err instanceof Error ? err.message : "try again"}` };
  }
}
