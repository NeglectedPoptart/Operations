"use server";

import { revalidatePath } from "next/cache";
import { isSupremeUser } from "@/lib/roles";
import { logSecurityEvent } from "@/lib/security/events";
import { clearSecurityStateCache, getSecurityState } from "@/lib/security/lockdown";
import { adminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

// The owner account only (middleware already locks /supreme; checked again because these can lock people out).
async function owner(): Promise<{ email: string }> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user || !isSupremeUser(user.email ?? null)) throw new Error("Not allowed.");
  return { email: user.email as string };
}

async function writeState(patch: Record<string, unknown>, who: string): Promise<{ ok: true } | { error: string }> {
  const { error } = await adminClient()
    .from("security_settings")
    .upsert({ id: 1, ...patch, changed_by: who, changed_at: new Date().toISOString() });
  clearSecurityStateCache();
  revalidatePath("/supreme/security");
  return error ? { error: /security_settings|relation/i.test(error.message) ? "Run migration 180 first." : error.message } : { ok: true };
}

// The two big switches. "external" blocks every Broker/Carrier login; "full" blocks everyone except the owner.
export async function setLockdown(input: { externalFrozen?: boolean; fullLockdown?: boolean; message?: string | null }): Promise<{ ok: true } | { error: string }> {
  const { email } = await owner();
  const patch: Record<string, unknown> = {};
  if (input.externalFrozen !== undefined) patch.external_frozen = input.externalFrozen;
  if (input.fullLockdown !== undefined) patch.full_lockdown = input.fullLockdown;
  if (input.message !== undefined) patch.message = input.message?.trim() || null;
  const r = await writeState(patch, email);
  if ("ok" in r) {
    await logSecurityEvent({
      kind: "lockdown",
      severity: "alert",
      email,
      detail: { message: `${input.fullLockdown !== undefined ? (input.fullLockdown ? "Full lockdown ON" : "Full lockdown OFF") : ""}${input.externalFrozen !== undefined ? (input.externalFrozen ? "Outside logins FROZEN" : "Outside logins unfrozen") : ""}` },
    });
  }
  return r;
}

// Switches one login off: banned in the sign-in system (can't sign in or refresh) AND blocked on the next page it
// loads, so an already-open session ends too.
export async function disableLogin(userId: string): Promise<{ ok: true } | { error: string }> {
  const { email } = await owner();
  const admin = adminClient();
  const state = await getSecurityState();
  const ids = [...new Set([...state.disabledUserIds, userId])];
  const r = await writeState({ disabled_user_ids: ids }, email);
  if ("error" in r) return r;
  await admin.auth.admin.updateUserById(userId, { ban_duration: "876000h" }).catch(() => {});
  const { data: target } = await admin.from("profiles").select("email").eq("id", userId).maybeSingle();
  await logSecurityEvent({ kind: "login_disabled", severity: "alert", userId, email: (target?.email as string | undefined) ?? null, detail: { message: `Login disabled by ${email}` } });
  return { ok: true };
}

export async function enableLogin(userId: string): Promise<{ ok: true } | { error: string }> {
  const { email } = await owner();
  const admin = adminClient();
  const state = await getSecurityState();
  const r = await writeState({ disabled_user_ids: state.disabledUserIds.filter((id) => id !== userId) }, email);
  if ("error" in r) return r;
  await admin.auth.admin.updateUserById(userId, { ban_duration: "none" }).catch(() => {});
  const { data: target } = await admin.from("profiles").select("email").eq("id", userId).maybeSingle();
  await logSecurityEvent({ kind: "login_disabled", severity: "info", userId, email: (target?.email as string | undefined) ?? null, detail: { message: `Login switched back on by ${email}` } });
  return { ok: true };
}
