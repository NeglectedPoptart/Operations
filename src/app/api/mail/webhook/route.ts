import { NextResponse, type NextRequest } from "next/server";
import { serviceClient } from "@/lib/agents/run";
import { validResendSignature } from "@/lib/mail/send";

// Resend tells us what happened to each message after we handed it over: delivered, bounced, or marked as spam.
// Bounces and spam complaints turn the contact off so they are never mailed again. Signature-checked.
export const dynamic = "force-dynamic";

interface ResendEvent {
  type?: string;
  data?: { email_id?: string; to?: string[] | string; bounce?: { type?: string } };
}

export async function POST(req: NextRequest) {
  const raw = await req.text();
  const ok = validResendSignature(raw, {
    id: req.headers.get("svix-id"),
    timestamp: req.headers.get("svix-timestamp"),
    signature: req.headers.get("svix-signature"),
  });
  if (!ok) return NextResponse.json({ error: "bad signature" }, { status: 401 });

  let event: ResendEvent;
  try {
    event = JSON.parse(raw) as ResendEvent;
  } catch {
    return NextResponse.json({ error: "bad body" }, { status: 400 });
  }
  const type = event.type ?? "";
  const emailId = event.data?.email_id;
  if (!emailId) return NextResponse.json({ ok: true });

  const db = serviceClient();
  const { data: send } = await db.from("mail_sends").select("id, contact_id, campaign_id, status").eq("provider_id", emailId).maybeSingle();
  if (!send) return NextResponse.json({ ok: true });

  const now = new Date().toISOString();
  if (type === "email.delivered") {
    if (send.status === "sent") await db.from("mail_sends").update({ status: "delivered" }).eq("id", send.id);
  } else if (type === "email.bounced") {
    // Only a hard bounce (the address doesn't exist) takes the contact off the list; a full mailbox can recover.
    const hard = !event.data?.bounce?.type || /permanent|hard/i.test(event.data.bounce.type);
    await db.from("mail_sends").update({ status: "bounced", error: event.data?.bounce?.type ?? "bounced" }).eq("id", send.id);
    if (hard && send.contact_id) await db.from("mail_contacts").update({ status: "bounced", status_at: now, updated_at: now }).eq("id", send.contact_id).eq("status", "subscribed");
    await db.from("mail_events").insert({ send_id: send.id, campaign_id: send.campaign_id, kind: "bounce" });
  } else if (type === "email.complained") {
    await db.from("mail_sends").update({ status: "complained" }).eq("id", send.id);
    if (send.contact_id) await db.from("mail_contacts").update({ status: "complained", status_at: now, updated_at: now }).eq("id", send.contact_id);
    await db.from("mail_events").insert({ send_id: send.id, campaign_id: send.campaign_id, kind: "complaint" });
  }
  return NextResponse.json({ ok: true });
}
