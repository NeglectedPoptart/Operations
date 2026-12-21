"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { adminClient } from "@/lib/supabase/admin";
import { isSupremeUser } from "@/lib/roles";
import { CAT_EFFECT_KEYS, CAT_MAX_SECONDS, CAT_MIN_SECONDS, type CatEffect } from "@/lib/catEffects";

// A scare nobody saw within this long is dropped, so someone opening HOPS an hour later isn't ambushed.
const EXPIRES_MS = 15 * 60 * 1000;

export interface ClaimedScare {
  kind: "scare" | "cat";
  durationMs: number;
  effects: CatEffect[];
}

// Supreme only: queue a jump scare - or, with `cat`, the oo-ee-aa cat for the chosen seconds and effects - for one person.
export async function sendScare(targetUserId: string, cat?: { seconds: number; effects: string[] }): Promise<{ ok: true } | { error: string }> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user || !isSupremeUser(user.email ?? null)) return { error: "Not allowed." };
  if (!targetUserId) return { error: "Pick a person first." };

  const row: Record<string, unknown> = { target_user_id: targetUserId, created_by: user.id };
  if (cat) {
    const seconds = Math.min(CAT_MAX_SECONDS, Math.max(CAT_MIN_SECONDS, Math.round(Number(cat.seconds) || 0)));
    row.kind = "cat";
    row.duration_ms = seconds * 1000;
    row.effects = cat.effects.filter((e) => CAT_EFFECT_KEYS.includes(e));
  }
  const { error } = await adminClient().from("scares").insert(row);
  if (error) {
    if (cat && /kind|duration_ms|effects/.test(error.message)) return { error: "The cat isn't set up yet - run migration 235." };
    return { error: /scares/.test(error.message) ? "Scare isn't set up yet - run migration 170." : error.message };
  }
  revalidatePath("/supreme/scare");
  return { ok: true };
}

// Called by every signed-in screen every few seconds: is there a scare (or cat) waiting for me? Marks it delivered, so
// it only ever shows once (several queued ones collapse into the newest).
export async function claimScare(): Promise<ClaimedScare | null> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return null;

  const db = adminClient();
  const since = new Date(Date.now() - EXPIRES_MS).toISOString();
  const now = new Date().toISOString();
  const { data, error } = await db
    .from("scares")
    .update({ shown_at: now })
    .eq("target_user_id", user.id)
    .is("shown_at", null)
    .gte("created_at", since)
    .select("id, created_at, kind, duration_ms, effects");
  if (error) {
    // Before migration 235 the table has no kind / duration / effects columns: it's the plain scare.
    if (!/kind|duration_ms|effects/.test(error.message)) return null;
    const old = await db.from("scares").update({ shown_at: now }).eq("target_user_id", user.id).is("shown_at", null).gte("created_at", since).select("id");
    return (old.data ?? []).length > 0 ? { kind: "scare", durationMs: 0, effects: [] } : null;
  }
  const rows = (data ?? []) as { created_at: string; kind: string | null; duration_ms: number | null; effects: string[] | null }[];
  if (rows.length === 0) return null;
  const newest = [...rows].sort((a, b) => b.created_at.localeCompare(a.created_at))[0];
  if (newest.kind !== "cat") return { kind: "scare", durationMs: 0, effects: [] };
  return {
    kind: "cat",
    durationMs: Math.min(CAT_MAX_SECONDS, Math.max(CAT_MIN_SECONDS, Math.round((newest.duration_ms ?? 6000) / 1000))) * 1000,
    effects: (newest.effects ?? []).filter((e): e is CatEffect => CAT_EFFECT_KEYS.includes(e)),
  };
}
