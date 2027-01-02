import { NextResponse, type NextRequest } from "next/server";
import { saveInboundScreenshot, saveOrdersScreenshot } from "@/app/warehouse/in-out-list/actions";

// The In/Out List's pasted screenshots. A plain request rather than a server action, because the browser runs server
// actions one at a time: this way Inbounds and Orders are read at the same time, and switching tabs doesn't stop either.
// Who may upload is checked inside the save functions.
export const maxDuration = 60;

export async function POST(request: NextRequest) {
  // JSON only, so another website can't post here from a plain form.
  if (!request.headers.get("content-type")?.startsWith("application/json")) return NextResponse.json({ error: "Bad request." }, { status: 400 });
  const { kind, listDate, base64, mediaType } = (await request.json()) as Record<string, string>;
  if (kind !== "inbounds" && kind !== "orders") return NextResponse.json({ error: "Bad request." }, { status: 400 });
  const save = kind === "orders" ? saveOrdersScreenshot : saveInboundScreenshot;
  return NextResponse.json(await save(String(listDate), String(base64), String(mediaType)));
}
