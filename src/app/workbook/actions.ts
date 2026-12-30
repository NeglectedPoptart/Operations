"use server";

import { adminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

// Who a workbook can be shared with: everyone on the team (never carriers).
export async function listTeam(): Promise<{ id: string; email: string }[]> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return [];
  const { data: me } = await supabase.from("profiles").select("role").eq("id", user.id).maybeSingle();
  if (!me || me.role === "broker_carrier") return [];
  const { data } = await adminClient().from("profiles").select("id, email").neq("role", "broker_carrier").order("email");
  return (data ?? []).filter((p): p is { id: string; email: string } => !!p.email && p.id !== user.id);
}
