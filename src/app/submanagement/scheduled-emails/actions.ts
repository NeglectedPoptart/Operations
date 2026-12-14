"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { dispatchScheduledEmails } from "@/lib/scheduledEmail";

// Take a held email back before it goes out. Anything that was set up alongside it is put back too.
export async function cancelScheduledEmail(id: string): Promise<{ ok: true } | { error: string }> {
  const supabase = await createClient();
  const { data: row } = await supabase.from("scheduled_emails").select("id, status, kind, ref, attachments").eq("id", id).maybeSingle();
  if (!row) return { error: "That email wasn't found." };
  if (row.status !== "scheduled") return { error: row.status === "sending" || row.status === "sent" ? "It has already gone out." : "It can't be canceled now." };
  const { error } = await supabase.from("scheduled_emails").update({ status: "canceled" }).eq("id", id).eq("status", "scheduled");
  if (error) return { error: error.message };
  const atts = (row.attachments as { path: string }[] | null) ?? [];
  if (atts.length) await supabase.storage.from("load-documents").remove(atts.map((a) => a.path)).catch(() => {});
  const repackId = row.kind === "repack_request" ? (row.ref as { repack_id?: string } | null)?.repack_id : null;
  if (repackId) {
    const { data: rr } = await supabase.from("repack_requests").select("timeline").eq("id", repackId).maybeSingle();
    const timeline = [...(((rr?.timeline as unknown[] | null) ?? []) as object[]), { at: new Date().toISOString(), kind: "cancelled", by: "HOPS", text: "The scheduled email was canceled before it went out" }];
    await supabase.from("repack_requests").update({ status: "cancelled", timeline }).eq("id", repackId).eq("status", "requested");
  }
  revalidatePath("/submanagement/scheduled-emails");
  revalidatePath("/warehouse/repacks");
  revalidatePath("/buyers/local-inbounds");
  return { ok: true };
}

// Send a held email right now instead of waiting for its time.
export async function sendScheduledEmailNow(id: string): Promise<{ ok: true } | { error: string }> {
  const supabase = await createClient();
  const r = await dispatchScheduledEmails(supabase, id);
  revalidatePath("/submanagement/scheduled-emails");
  revalidatePath("/warehouse/repacks");
  revalidatePath("/buyers/local-inbounds");
  if (r.failed > 0) return { error: "It couldn't be sent - the reason is shown on the list." };
  if (r.sent === 0) return { error: "It has already gone out or was canceled." };
  return { ok: true };
}
