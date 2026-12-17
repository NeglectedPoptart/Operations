import Anthropic from "@anthropic-ai/sdk";
import { claudeConfigured } from "./parseReply";

// Copies a screenshot of the iSolve orders grid cell for cell, every column as printed (Supreme Tab > Inbound List > Orders).

export const DAILY_ORDER_COLUMNS = ["wh", "order_no", "inst", "po", "customer", "name", "rank", "slsp", "terms", "orig_ship", "ship_to", "status", "truck_load", "truck_id", "eta", "door", "order_type", "qty", "pallets"] as const;
export type DailyOrderColumn = (typeof DAILY_ORDER_COLUMNS)[number];
export type DailyOrderCells = Record<DailyOrderColumn, string | null>;

// Plain strings, not string-or-null: the structured-output schema allows at most 16 union-typed fields and this grid has 19 columns.
// A blank cell comes back as "" and is stored as null by the caller.
const cell = (description: string) => ({ type: "string", description: description.replace(/, or null when (blank|there is none)\.?$/, ".") + " Empty string when the cell is blank." });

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
        required: [...DAILY_ORDER_COLUMNS],
        properties: {
          wh: cell("Wh column exactly as printed, e.g. 01 or *01."),
          order_no: cell("Order No column exactly as printed, e.g. 0036402."),
          inst: cell("Inst column - the number inside the orange circle, or null when there is none."),
          po: cell("PO column exactly as printed, e.g. TUE P2612- or MISSING."),
          customer: cell("Customer column (the short code) exactly as printed, e.g. HEBB."),
          name: cell("Name column exactly as printed."),
          rank: cell("Rank column exactly as printed, or null when blank."),
          slsp: cell("Slsp column exactly as printed, e.g. JR."),
          terms: cell("Terms column exactly as printed, e.g. Deliver or FOB."),
          orig_ship: cell("Orig. Ship column exactly as printed, e.g. 12/14/2026."),
          ship_to: cell("Ship To column exactly as printed, even if it is cut off at the edge of the cell."),
          status: cell("Status column exactly as printed, e.g. 2.Confirmed."),
          truck_load: cell("TruckLoad column exactly as printed, e.g. 0."),
          truck_id: cell("Truck ID column exactly as printed, or null when blank."),
          eta: cell("ETA column exactly as printed, or null when blank."),
          door: cell("Door column exactly as printed, or null when blank."),
          order_type: cell("Order Type column exactly as printed, e.g. Normal."),
          qty: cell("Qty column exactly as printed, commas included, e.g. 1,344."),
          pallets: cell("Pallets* column exactly as printed, e.g. 24.00."),
        },
      },
    },
  },
} as const;

const TYPES = ["image/png", "image/jpeg", "image/webp", "image/gif"] as const;

export async function readDailyOrdersScreenshot(base64: string, mediaType: string): Promise<{ rows: DailyOrderCells[] } | { error: string }> {
  if (!claudeConfigured()) return { error: "Claude isn't set up on this server." };
  if (!(TYPES as readonly string[]).includes(mediaType)) return { error: "Paste a PNG or JPG screenshot." };
  try {
    const response = await new Anthropic().messages.create({
      model: "claude-sonnet-5-5",
      max_tokens: 16000,
      output_config: { format: { type: "json_schema", schema: SCHEMA } },
      system: "You copy a screenshot of an orders grid from Harvest Best's warehouse system cell for cell. Copy every row exactly as printed, top to bottom, never skipping, merging or re-ordering rows, and never reformatting a cell. A highlighted (selected) row is still a row - copy it. The grid may be cut off on the right (for example no Pallets column) - return an empty string for any column that isn't visible. Inst is the number inside an orange circle. If a cell is blank return an empty string for it. Never guess.",
      messages: [
        {
          role: "user",
          content: [
            { type: "image", source: { type: "base64", media_type: mediaType as (typeof TYPES)[number], data: base64 } },
            { type: "text", text: "Copy every row of this orders grid, all columns." },
          ],
        },
      ],
    });
    const text = response.content.find((b) => b.type === "text");
    if (response.stop_reason === "refusal" || !text || text.type !== "text") return { error: "Claude couldn't read that screenshot." };
    const rows = (JSON.parse(text.text) as { rows: DailyOrderCells[] }).rows;
    if (rows.length === 0) return { error: "No rows found in that screenshot." };
    return { rows };
  } catch (err) {
    return { error: `Couldn't read the screenshot: ${err instanceof Error ? err.message : "try again"}` };
  }
}
