import { NextResponse, type NextRequest } from "next/server";
import { serviceClient } from "@/lib/agents/run";
import { validUrlSignature } from "@/lib/mail/send";

// Click tracking: links in a campaign point here, we note the click and send the reader on to the real address.
// The address is signed, so this can't be used to bounce people to a link we didn't put in an email.
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const url = req.nextUrl.searchParams.get("u") ?? "";
  if (!/^https?:\/\//i.test(url) || !validUrlSignature(url, req.nextUrl.searchParams.get("s"))) {
    return new NextResponse("This link isn't valid.", { status: 400 });
  }
  if (/^[0-9a-f-]{36}$/i.test(id)) {
    try {
      const db = serviceClient();
      const { data: send } = await db.from("mail_sends").select("id, campaign_id, click_count").eq("id", id).maybeSingle();
      if (send) {
        await db
          .from("mail_sends")
          .update({ click_count: (send.click_count as number) + 1, ...(send.click_count === 0 ? { first_clicked_at: new Date().toISOString() } : {}) })
          .eq("id", id);
        await db.from("mail_events").insert({ send_id: id, campaign_id: send.campaign_id, kind: "click", url: url.slice(0, 500) });
      }
    } catch (e) {
      console.error("mail click tracking failed", e);
    }
  }
  return NextResponse.redirect(url, 302);
}
