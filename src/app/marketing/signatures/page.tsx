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

  // Photos kept on Employee Files, matched to people by their login email (else by name) - used when someone has none here.
  const [empRes, profRes] = await Promise.all([
    supabase.from("employees").select("name, photo_url, linked_user_id").not("photo_url", "is", null),
    supabase.from("profiles").select("id, email"),
  ]);
  const emailById = new Map((profRes.data ?? []).map((p) => [p.id as string, ((p.email as string | null) ?? "").toLowerCase()]));
  const employeePhotos: Record<string, string> = {};
  for (const e of empRes.error ? [] : (empRes.data ?? [])) {
    const url = e.photo_url as string;
    const email = e.linked_user_id ? emailById.get(e.linked_user_id as string) : "";
    if (email) employeePhotos[email] = url;
    employeePhotos[`name:${((e.name as string) ?? "").trim().toLowerCase()}`] = url;
  }

  const templates: SignatureTemplate[] = (templatesRes.data ?? []).map((t) => ({ id: t.id as string, name: t.name as string, config: normalizeConfig(t.config), is_default: Boolean(t.is_default) }));
  return <SignaturesClient initialTemplates={templates} initialPeople={(peopleRes.data ?? []) as SignaturePersonRow[]} employeePhotos={employeePhotos} base={addinBase()} />;
}
