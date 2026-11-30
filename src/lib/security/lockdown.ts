import { adminClient } from "@/lib/supabase/admin";

// The emergency switches (table security_settings, migration 180). Read on every page request by middleware, so
// the answer is kept for a few seconds per server instance. If the table isn't there yet (migration not run) or
// can't be read, nothing is locked - a database hiccup must never lock the whole company out.

export interface SecurityState {
  externalFrozen: boolean;
  fullLockdown: boolean;
  disabledUserIds: string[];
  message: string | null;
  changedBy: string | null;
  changedAt: string | null;
}

const OPEN: SecurityState = { externalFrozen: false, fullLockdown: false, disabledUserIds: [], message: null, changedBy: null, changedAt: null };
const TTL_MS = 5000;
let cached: { at: number; value: SecurityState } | null = null;

export function clearSecurityStateCache() {
  cached = null;
}

export async function getSecurityState(): Promise<SecurityState> {
  if (cached && Date.now() - cached.at < TTL_MS) return cached.value;
  let value = OPEN;
  try {
    const { data } = await adminClient().from("security_settings").select("*").eq("id", 1).maybeSingle();
    if (data) {
      value = {
        externalFrozen: Boolean(data.external_frozen),
        fullLockdown: Boolean(data.full_lockdown),
        disabledUserIds: (data.disabled_user_ids as string[] | null) ?? [],
        message: (data.message as string | null) ?? null,
        changedBy: (data.changed_by as string | null) ?? null,
        changedAt: (data.changed_at as string | null) ?? null,
      };
    }
  } catch {
    value = cached?.value ?? OPEN;
  }
  cached = { at: Date.now(), value };
  return value;
}

// True when this signed-in person must be turned away right now. The owner account is never blocked.
export function isBlockedNow(state: SecurityState, user: { id: string; isOwner: boolean; role: string | null }): boolean {
  if (user.isOwner) return false;
  if (state.fullLockdown) return true;
  if (state.disabledUserIds.includes(user.id)) return true;
  if (user.role === "broker_carrier" && state.externalFrozen) return true;
  return false;
}
