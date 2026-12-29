"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { canOpenPage } from "@/lib/pageAccess";
import { sendOrSchedule } from "@/lib/scheduledEmail";
import { personName } from "@/lib/displayName";

async function staff() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  return { supabase, user, ok: await canOpenPage(supabase, user, "/shipping-receiving/documents") };
}

export async function saveShipping(orderId: string, shipping: Record<string, string>): Promise<{ ok: true } | { error: string }> {
  const { supabase, ok } = await staff();
  if (!ok) return { error: "You don't have access to this page." };
  const { error } = await supabase.from("sr_sales_orders").update({ shipping }).eq("id", orderId);
  if (error) return { error: error.message };
  revalidatePath("/shipping-receiving/documents");
  return { ok: true };
}

// Emails the PDFs made in the browser. Nothing goes out until Send is clicked.
export async function emailDocuments(input: {
  orderId: string;
  to: string;
  cc: string;
  subject: string;
  message: string;
  files: { name: string; base64: string }[];
  sendAtLocal: string | null;
}): Promise<{ ok: true; note: string } | { error: string }> {
  const { supabase, user, ok } = await staff();
  if (!ok || !user) return { error: "You don't have access to this page." };
  const split = (v: string) => v.split(/[,;\s]+/).map((x) => x.trim()).filter(Boolean);
  const to = split(input.to);
  const cc = split(input.cc);
  if (to.length === 0) return { error: "Enter who to send it to." };
  const bad = [...to, ...cc].find((a) => !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(a));
  if (bad) return { error: `"${bad}" isn't an email address.` };
  if (input.files.length === 0) return { error: "Pick at least one document." };
  try {
    const name = await personName(supabase, user);
    const res = await sendOrSchedule(
      supabase,
      {
        to,
        cc,
        replyTo: user.email ? [user.email] : [],
        subject: input.subject.trim() || "Harvest Best order documents",
        body: input.message.trim() || `Attached are the documents for your order.\n\nThank you,\n${name}\nHarvest Best Inc.`,
        attachments: input.files.map((f) => ({ name: f.name, contentType: "application/pdf", data: new Uint8Array(Buffer.from(f.base64, "base64")) })),
      },
      { sendAtLocal: input.sendAtLocal, kind: "order_document", ref: { orderId: input.orderId }, createdBy: name },
    );
    return { ok: true, note: res.scheduled ? `Scheduled for ${res.when}.` : "Email sent." };
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Couldn't send the email." };
  }
}
