import { canEditLayouts, type Role } from "@/lib/roles";
import { addinBase } from "@/lib/signature/addin";
import { normalizeConfig } from "@/lib/signature/render";
import { createClient } from "@/lib/supabase/server";
import type { SignaturePersonRow, SignatureTemplate } from "./actions";
import SignaturesClient from "./SignaturesClient";

export const dynamic = "force-dynamic";

export default async function SignaturesPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  const { data: profile } = user ? await supabase.from("profiles").select("role").eq("id", user.id).maybeSingle() : { data: null };
  if (!canEditLayouts((profile?.role ?? null) as Role | null, user?.email ?? null)) {
    return <p className="text-sm text-black/60 dark:text-white/60">Email signatures are managed by an admin.</p>;
  }

  const [templatesRes, peopleRes] = await Promise.all([
    supabase.from("signature_templates").select("*").order("created_at", { ascending: true }),
    supabase.from("signature_people").select("*").order("name", { ascending: true }),
  ]);
  const error = templatesRes.error ?? peopleRes.error;
  if (error) {
    return <p className="text-red-600">Failed to load signatures: {error.message}. If this is the first time, run migration 204 in Supabase.</p>;
  }

  const templates: SignatureTemplate[] = (templatesRes.data ?? []).map((t) => ({ id: t.id as string, name: t.name as string, config: normalizeConfig(t.config), is_default: Boolean(t.is_default) }));
  return <SignaturesClient initialTemplates={templates} initialPeople={(peopleRes.data ?? []) as SignaturePersonRow[]} base={addinBase()} />;
}
