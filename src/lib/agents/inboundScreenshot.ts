import Anthropic from "@anthropic-ai/sdk";
import { claudeConfigured } from "./parseReply";

// Reads a screenshot of the iSolve inbound grid (Whse / Type / Document / Truck-Ref / Sender / Name / From / Shipped /
// Rec Date / Status / ETA / Qty) into rows for Local Inbounds.

export interface ScreenshotInbound {
  whse: string | null;
  type: string | null;
  document: string | null;
  truck_ref: string | null;
  name: string | null;
  from: string | null;
  rec_date: string | null;
  eta: string | null;
  qty: number | null;
}

const nullable = (type: "string" | "number", description: string) => ({ anyOf: [{ type }, { type: "null" }], description });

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
        required: ["whse", "type", "document", "truck_ref", "name", "from", "rec_date", "eta", "qty"],
        properties: {
          whse: nullable("string", "Whse column, e.g. 01."),
          type: nullable("string", "Type column, e.g. PO or Lot."),
          document: nullable("string", "Document column exactly as printed, e.g. 16125 or G094.FCON-55."),
          truck_ref: nullable("string", "Truck / Ref column exactly as printed, or null if blank."),
          name: nullable("string", "Name column (the vendor) as printed."),
          from: nullable("string", "From column (city, state) as printed."),
          rec_date: nullable("string", "Rec Date column as printed, M/D/YYYY."),
          eta: nullable("string", "ETA column as printed, or null if blank."),
          qty: nullable("number", "Qty column as a number, without commas."),
        },
      },
    },
  },
} as const;

const TYPES = ["image/png", "image/jpeg", "image/webp", "image/gif"] as const;

export async function readInboundScreenshot(base64: string, mediaType: string): Promise<{ rows: ScreenshotInbound[] } | { error: string }> {
  if (!claudeConfigured()) return { error: "Claude isn't set up on this server." };
  if (!(TYPES as readonly string[]).includes(mediaType)) return { error: "Attach a PNG or JPG screenshot." };
  try {
    const response = await new Anthropic().messages.create({
      model: "claude-sonnet-5-5",
      max_tokens: 4000,
      output_config: { format: { type: "json_schema", schema: SCHEMA } },
      system: "You read a screenshot of an inbound grid from Harvest Best's warehouse system. Copy every row exactly as printed, top to bottom, never skipping or merging rows. Never guess: if a cell is blank or unreadable return null for it.",
      messages: [
        {
          role: "user",
          content: [
            { type: "image", source: { type: "base64", media_type: mediaType as (typeof TYPES)[number], data: base64 } },
            { type: "text", text: "Read every row of this inbound grid." },
          ],
        },
      ],
    });
    const text = response.content.find((b) => b.type === "text");
    if (response.stop_reason === "refusal" || !text || text.type !== "text") return { error: "Claude couldn't read that screenshot." };
    const rows = (JSON.parse(text.text) as { rows: ScreenshotInbound[] }).rows;
    if (rows.length === 0) return { error: "No rows found in that screenshot." };
    return { rows };
  } catch (err) {
    return { error: `Couldn't read the screenshot: ${err instanceof Error ? err.message : "try again"}` };
  }
}
