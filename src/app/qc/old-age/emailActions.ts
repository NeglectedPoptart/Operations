"use server";

import { adminUser } from "@/lib/adminOnly";
import { escapeHtml } from "@/lib/fobPricing";
import { sendOrSchedule } from "@/lib/scheduledEmail";
import { formatDate, todayISO } from "@/lib/dates";

export type OldAgeEmailWhat = "all" | "cash";

// Emails the Old Age picture (drawn in the browser, the same one "as Image" copies) to an email group. Admins only.
export async function emailOldAge(formData: FormData): Promise<{ ok: true; message: string } | { error: string }> {
  const admin = await adminUser();
  if (!admin) return { error: "Only an Admin can email Old Age." };
  const { supabase, user } = admin;

  const image = formData.get("image");
  if (!(image instanceof Blob) || image.size === 0) return { error: "The picture didn't come through - try again." };
  const what: OldAgeEmailWhat = formData.get("what") === "cash" ? "cash" : "all";
  const groupId = String(formData.get("groupId") ?? "");
  const { data: group, error } = await supabase.from("email_groups").select("name, emails").eq("id", groupId).maybeSingle();
  if (error || !group) return { error: error?.message ?? "Pick a group to send to." };
  const to = (group.emails ?? []) as string[];
  if (!to.length) return { error: `"${group.name}" has no email addresses.` };

  const title = what === "cash" ? "Cash List" : "Old Age Report";
  const subject = `${title} - ${formatDate(todayISO())}`;
  const note = String(formData.get("note") ?? "").trim();
  const width = Number(formData.get("width")) || 0;
  const name = what === "cash" ? "cash-list.png" : "old-age-report.png";
  const html = `<div style="font-family:Calibri,Arial,sans-serif;font-size:14px;color:#000000;">
    ${note ? `<p>${escapeHtml(note).replace(/\n/g, "<br>")}</p>` : ""}
    <img src="cid:oldage" alt="${title}"${width ? ` width="${Math.round(width)}"` : ""} style="max-width:100%;height:auto;">
  </div>`;

  try {
    const sent = await sendOrSchedule(
      supabase,
      {
        to,
        replyTo: user.email ? [user.email] : undefined,
        subject,
        body: note || title,
        html,
        attachments: [{ name, contentType: "image/png", data: new Uint8Array(await image.arrayBuffer()), contentId: "oldage" }],
      },
      { sendAtLocal: String(formData.get("sendAt") ?? "") || null, kind: "old_age", ref: { what, group: group.name }, createdBy: user.email ?? null },
    );
    return { ok: true, message: sent.scheduled ? `Scheduled for ${sent.when} to ${group.name}.` : `Sent to ${group.name}.` };
  } catch (e) {
    return { error: e instanceof Error ? e.message : "The email didn't send." };
  }
}
