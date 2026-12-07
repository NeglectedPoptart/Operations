import { NextResponse } from "next/server";
import { adminClient } from "@/lib/supabase/admin";
import { fallbackPerson, normalizeConfig, renderSignature, type SignaturePerson } from "@/lib/signature/render";
import { allowedSignatureDomain } from "@/lib/signature/addin";

// The Outlook add-in calls this when someone starts a message: it sends who the message is from and gets back the HTML
// of their signature. No login (the add-in can't carry one), so it only answers for company addresses and only returns
// what is already printed under every email they send. Nothing here can change anything except the "last served" stamp.

export const dynamic = "force-dynamic";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
  "Cache-Control": "no-store",
};

// A photo from Employee Files when the person has none of their own here: matched by their login email, else by name.
async function employeePhoto(db: ReturnType<typeof adminClient>, email: string, name: string): Promise<string> {
  try {
    const { data: profile } = await db.from("profiles").select("id").ilike("email", email.replace(/[%_]/g, "")).maybeSingle();
    if (profile?.id) {
      const { data } = await db.from("employees").select("photo_url").eq("linked_user_id", profile.id).maybeSingle();
      if (data?.photo_url) return data.photo_url as string;
    }
    const clean = name.trim().replace(/[%_]/g, "");
    if (clean) {
      const { data } = await db.from("employees").select("photo_url").ilike("name", clean).not("photo_url", "is", null).limit(1).maybeSingle();
      if (data?.photo_url) return data.photo_url as string;
    }
  } catch {
    // no employee photos set up yet
  }
  return "";
}

export function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: cors });
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  const email = (url.searchParams.get("email") ?? "").trim().toLowerCase();
  const displayName = (url.searchParams.get("name") ?? "").slice(0, 120);
  const compose = url.searchParams.get("compose") === "reply" || url.searchParams.get("compose") === "forward" ? "reply" : "new";

  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || !allowedSignatureDomain(email)) {
    return NextResponse.json({ html: "", reason: "not a company address" }, { status: 200, headers: cors });
  }

  try {
    const db = adminClient();
    const { data: row } = await db.from("signature_people").select("*").eq("email", email).maybeSingle();
    if (row && row.active === false) return NextResponse.json({ html: "", reason: "signature turned off for this person" }, { headers: cors });

    let templateRow: { config: unknown } | null = null;
    if (row?.template_id) {
      const { data } = await db.from("signature_templates").select("config").eq("id", row.template_id).maybeSingle();
      templateRow = data;
    }
    if (!templateRow) {
      const { data } = await db.from("signature_templates").select("config").eq("is_default", true).maybeSingle();
      templateRow = data;
    }
    if (!templateRow) return NextResponse.json({ html: "", reason: "no signature design yet" }, { headers: cors });

    const config = normalizeConfig(templateRow.config);
    const person: SignaturePerson = row
      ? { name: row.name || displayName, title: row.title ?? "", department: row.department ?? "", email, phone: row.phone ?? "", mobile: row.mobile ?? "", photoUrl: row.photo_url ?? "" }
      : fallbackPerson(email, displayName);

    if (config.showPhoto && !person.photoUrl) person.photoUrl = await employeePhoto(db, email, person.name);

    let html = "";
    if (compose === "reply") {
      if (config.replyMode === "full") html = renderSignature(config, person, "full");
      else if (config.replyMode === "compact") html = renderSignature(config, person, "compact");
    } else {
      html = renderSignature(config, person, "full");
    }

    // Best effort - a stamp that can't be written must never stop the signature.
    if (row) {
      await db
        .from("signature_people")
        .update({ last_served_at: new Date().toISOString(), served_count: (row.served_count ?? 0) + 1 })
        .eq("email", email);
    }
    return NextResponse.json({ html }, { headers: cors });
  } catch (err) {
    return NextResponse.json({ html: "", reason: err instanceof Error ? err.message : "error" }, { status: 200, headers: cors });
  }
}
