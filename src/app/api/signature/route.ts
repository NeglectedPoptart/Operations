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
