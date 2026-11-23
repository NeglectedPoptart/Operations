import { NextResponse, type NextRequest } from "next/server";
import { serviceClient } from "@/lib/agents/run";
import { unsubscribeByToken } from "@/lib/mail/send";

// The unsubscribe page behind every campaign's footer link. GET only shows a confirm button (mail scanners
// open links, and shouldn't unsubscribe anyone); POST - the button, or a mail app's one-click unsubscribe
// (List-Unsubscribe-Post) - does it.
export const dynamic = "force-dynamic";

function page(title: string, body: string, form?: string) {
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title></head>
<body style="margin:0;background:#f2f1ec;font-family:Arial,Helvetica,sans-serif;color:#222;"><div style="max-width:460px;margin:60px auto;padding:0 16px;"><div style="background:#fff;border-radius:8px;padding:32px;text-align:center;border-top:4px solid #c9962b;">
<h1 style="font-family:Georgia,serif;font-size:24px;color:#1f3d17;margin:0 0 12px;">${title}</h1><p style="font-size:15px;line-height:1.5;margin:0 0 20px;">${body}</p>${form ?? ""}</div>
<p style="text-align:center;font-size:12px;color:#777;">Harvest Best Inc.</p></div></body></html>`;
  return new NextResponse(html, { headers: { "Content-Type": "text/html; charset=utf-8" } });
}

export async function GET(req: NextRequest, ctx: { params: Promise<{ token: string }> }) {
  const { token } = await ctx.params;
  const s = req.nextUrl.searchParams.get("s");
  const action = `/unsubscribe/${encodeURIComponent(token)}${s ? `?s=${encodeURIComponent(s)}` : ""}`;
  return page(
    "Unsubscribe",
    "Stop receiving Harvest Best price sheets and announcements at this address?",
    `<form method="post" action="${action}"><button type="submit" style="background:#2d5a1e;color:#fff;border:0;border-radius:4px;padding:12px 28px;font-size:15px;font-weight:bold;cursor:pointer;">Unsubscribe</button></form>`,
  );
}

export async function POST(req: NextRequest, ctx: { params: Promise<{ token: string }> }) {
  const { token } = await ctx.params;
  const result = await unsubscribeByToken(serviceClient(), token, req.nextUrl.searchParams.get("s")).catch(() => null);
  if (!result) return page("Link not recognized", "This unsubscribe link isn't valid. Reply to any of our emails and we'll take you off the list.");
  return page("You're unsubscribed", "You won't receive any more emails from Harvest Best at this address. If this was a mistake, just reply to one of our emails and we'll add you back.");
}
