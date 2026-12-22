import { isSupremeUser } from "@/lib/roles";
import { createClient } from "@/lib/supabase/server";

// The signed-in person, if they are an Admin (or the Supreme account); null for everyone else.
export async function adminUser() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return null;
  if (isSupremeUser(user.email ?? null)) return { supabase, user };
  const { data: profile } = await supabase.from("profiles").select("role").eq("id", user.id).maybeSingle();
  return profile?.role === "admin" ? { supabase, user } : null;
}
