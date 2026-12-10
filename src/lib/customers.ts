import type { SupabaseClient } from "@supabase/supabase-js";
import { customerKey } from "./agents/customerKey";

// Customers master list (Database > Customers, migration 214). Server-side helpers.

export function isHbwKey(key: string): boolean {
  return key.startsWith("harvestwestbest") || key.startsWith("harvestbestwest") || key === "hbw";
}

// Adds any customer names that are not in the Database yet (matched by name_key, so spelling and punctuation
// variants are not duplicated). Never throws - the table may not exist until migration 214 is run.
export async function ensureCustomers(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabase: SupabaseClient<any, any, any>,
  names: (string | null | undefined)[],
): Promise<void> {
  try {
    const wanted = new Map<string, string>();
    for (const n of names) {
      const name = (n ?? "").trim();
      const key = customerKey(name);
      if (key && !wanted.has(key)) wanted.set(key, name);
    }
    if (wanted.size === 0) return;
    const { data: have, error } = await supabase.from("customers").select("name_key").in("name_key", [...wanted.keys()]);
    if (error) return;
    const known = new Set((have ?? []).map((r) => r.name_key as string));
    const rows = [...wanted].filter(([k]) => !known.has(k)).map(([k, name]) => ({ name, name_key: k, is_hbw: isHbwKey(k) }));
    if (rows.length > 0) await supabase.from("customers").insert(rows);
  } catch {
    /* the load is saved either way */
  }
}

// Points every drop that carries one customer's name (matched by key) at a new spelling - used when a customer is
// renamed or merged, so the Customer ETA emails and the Logistics list keep matching.
export async function retargetStops(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabase: SupabaseClient<any, any, any>,
  oldKey: string,
  newName: string,
): Promise<number> {
  let changed = 0;
  for (const column of ["client_name", "deliver_to"] as const) {
    for (let from = 0; ; from += 1000) {
      const { data, error } = await supabase.from("load_stops").select(`id, ${column}`).not(column, "is", null).range(from, from + 999);
      if (error || !data || data.length === 0) break;
      const ids = (data as unknown as Record<string, string | null>[])
        .filter((r) => customerKey(r[column]) === oldKey && (r[column] ?? "") !== newName)
        .map((r) => r.id as string);
      if (ids.length > 0) {
        const { error: upError } = await supabase.from("load_stops").update({ [column]: newName }).in("id", ids);
        if (!upError) changed += ids.length;
      }
      if (data.length < 1000) break;
    }
  }
  return changed;
}
