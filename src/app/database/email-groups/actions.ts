"use server";

import { revalidatePath } from "next/cache";
import { adminUser } from "@/lib/adminOnly";
import { parseEmails, type EmailGroup } from "@/lib/emailGroups";

const ONLY_ADMIN = "Only an Admin can change email groups.";

function refresh() {
  revalidatePath("/database/email-groups");
  revalidatePath("/database");
  revalidatePath("/qc/old-age");
}

// Adds a group, or saves changes to one when an id is given.
export async function saveEmailGroup(id: string | null, name: string, emailsText: string): Promise<{ ok: true; group: EmailGroup } | { error: string }> {
  const admin = await adminUser();
  if (!admin) return { error: ONLY_ADMIN };
  const nm = name.trim();
  if (!nm) return { error: "Give the group a name." };
  const { emails, bad } = parseEmails(emailsText);
  if (bad.length) return { error: `Not an email address: ${bad.join(", ")}` };
  if (!emails.length) return { error: "Add at least one email address." };
  const table = admin.supabase.from("email_groups");
  const query = id ? table.update({ name: nm, emails }).eq("id", id) : table.insert({ name: nm, emails });
  const { data, error } = await query.select("id, name, emails").single();
  if (error) return { error: error.code === "23505" ? `There is already a group called "${nm}".` : error.message };
  refresh();
  return { ok: true, group: data as EmailGroup };
}

export async function deleteEmailGroup(id: string): Promise<{ ok: true } | { error: string }> {
  const admin = await adminUser();
  if (!admin) return { error: ONLY_ADMIN };
  const { error } = await admin.supabase.from("email_groups").delete().eq("id", id);
  if (error) return { error: error.message };
  refresh();
  return { ok: true };
}
