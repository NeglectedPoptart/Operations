import { NextResponse, type NextRequest } from "next/server";
import { serviceClient } from "@/lib/agents/run";

// Open tracking: the 1x1 picture at the bottom of each campaign email. Public - the send id is the only key.
export const dynamic = "force-dynamic";

const GIF = Buffer.from("R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7", "base64");

export async function GET(_req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  if (/^[0-9a-f-]{36}$/i.test(id)) {
    try {
      const db = serviceClient();
      const { data: send } = await db.from("mail_sends").select("id, campaign_id, open_count").eq("id", id).maybeSingle();
      if (send) {
        await db
          .from("mail_sends")
          .update({ open_count: (send.open_count as number) + 1, ...(send.open_count === 0 ? { first_opened_at: new Date().toISOString() } : {}) })
          .eq("id", id);
        if (send.open_count === 0) await db.from("mail_events").insert({ send_id: id, campaign_id: send.campaign_id, kind: "open" });
      }
    } catch (e) {
      console.error("mail open tracking failed", e);
    }
  }
  return new NextResponse(GIF, { headers: { "Content-Type": "image/gif", "Cache-Control": "no-store, max-age=0" } });
}
