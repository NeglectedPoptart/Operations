"use server";

import { revalidatePath } from "next/cache";
import { graphConfigured, graphJson, sendEmail } from "@/lib/agents/graph";
import { canEditLayouts, type Role } from "@/lib/roles";
import { allowedSignatureDomain } from "@/lib/signature/addin";
import { normalizeConfig, renderSignature, type SignatureConfig } from "@/lib/signature/render";
import { createClient } from "@/lib/supabase/server";

export interface SignatureTemplate {
  id: string;
  name: string;
  config: SignatureConfig;
  is_default: boolean;
}

export interface SignaturePersonRow {
  email: string;
  name: string;
  title: string;
  department: string;
  phone: string;
  mobile: string;
  photo_url: string;
  template_id: string | null;
  active: boolean;
  source: "manual" | "microsoft" | "hops";
  last_served_at: string | null;
  served_count: number;
}

const SETUP = "Signatures aren't set up yet - run migration 204 in Supabase.";

// Designing signatures changes every outgoing email, so it's the admin (and the Supreme account) only.
async function admin() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { ok: false as const, error: "Not signed in." };
  const { data: profile } = await supabase.from("profiles").select("role").eq("id", user.id).maybeSingle();
  if (!canEditLayouts((profile?.role ?? null) as Role | null, user.email ?? null)) return { ok: false as const, error: "Only an admin can change email signatures." };
  return { ok: true as const, supabase, user };
}

const fail = (message: string) => (/signature_(templates|people)/.test(message) ? SETUP : message);

function refresh() {
  revalidatePath("/marketing/signatures");
}

export async function saveTemplate(id: string | null, name: string, config: SignatureConfig): Promise<{ ok: true; template: SignatureTemplate } | { error: string }> {
  const a = await admin();
  if (!a.ok) return { error: a.error };
  const clean = name.trim();
  if (!clean) return { error: "Give the design a name." };
  const cfg = normalizeConfig(config);
  const stamp = { name: clean, config: cfg, updated_by: a.user.email ?? null, updated_at: new Date().toISOString() };
  if (id) {
    const { data, error } = await a.supabase.from("signature_templates").update(stamp).eq("id", id).select("*").single();
    if (error) return { error: fail(error.message) };
    refresh();
    return { ok: true, template: { id: data.id, name: data.name, config: normalizeConfig(data.config), is_default: data.is_default } };
  }
  const { count } = await a.supabase.from("signature_templates").select("id", { count: "exact", head: true });
  const { data, error } = await a.supabase.from("signature_templates").insert({ ...stamp, is_default: (count ?? 0) === 0 }).select("*").single();
  if (error) return { error: fail(error.message) };
  refresh();
  return { ok: true, template: { id: data.id, name: data.name, config: normalizeConfig(data.config), is_default: data.is_default } };
}

export async function setDefaultTemplate(id: string): Promise<{ ok: true } | { error: string }> {
  const a = await admin();
  if (!a.ok) return { error: a.error };
  const { error: clearError } = await a.supabase.from("signature_templates").update({ is_default: false }).eq("is_default", true);
  if (clearError) return { error: fail(clearError.message) };
  const { error } = await a.supabase.from("signature_templates").update({ is_default: true }).eq("id", id);
  if (error) return { error: fail(error.message) };
  refresh();
  return { ok: true };
}

export async function deleteTemplate(id: string): Promise<{ ok: true } | { error: string }> {
  const a = await admin();
  if (!a.ok) return { error: a.error };
  const { data: row } = await a.supabase.from("signature_templates").select("is_default").eq("id", id).maybeSingle();
  if (row?.is_default) return { error: "That's the default design. Make another one the default first." };
  const { error } = await a.supabase.from("signature_templates").delete().eq("id", id);
  if (error) return { error: fail(error.message) };
  refresh();
  return { ok: true };
}

export async function savePerson(input: {
  email: string;
  name: string;
  title: string;
  department: string;
  phone: string;
  mobile: string;
  photo_url: string;
  template_id: string | null;
  active: boolean;
}): Promise<{ ok: true; person: SignaturePersonRow } | { error: string }> {
  const a = await admin();
  if (!a.ok) return { error: a.error };
  const email = input.email.trim().toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return { error: `"${input.email}" isn't an email address.` };
  if (!allowedSignatureDomain(email)) return { error: "Signatures are only for company addresses." };
  const { data, error } = await a.supabase
    .from("signature_people")
    .upsert(
      {
        email,
        name: input.name.trim(),
        title: input.title.trim(),
        department: input.department.trim(),
        phone: input.phone.trim(),
        mobile: input.mobile.trim(),
        photo_url: input.photo_url.trim(),
        template_id: input.template_id || null,
        active: input.active,
        source: "manual",
        updated_at: new Date().toISOString(),
      },
      { onConflict: "email" },
    )
    .select("*")
    .single();
  if (error) return { error: fail(error.message) };
  refresh();
  return { ok: true, person: data as SignaturePersonRow };
}

export async function deletePerson(email: string): Promise<{ ok: true } | { error: string }> {
  const a = await admin();
  if (!a.ok) return { error: a.error };
  const { error } = await a.supabase.from("signature_people").delete().eq("email", email);
  if (error) return { error: fail(error.message) };
  refresh();
  return { ok: true };
}

interface DirectoryUser {
  displayName?: string | null;
  mail?: string | null;
  userPrincipalName?: string | null;
  jobTitle?: string | null;
  department?: string | null;
  mobilePhone?: string | null;
  businessPhones?: string[] | null;
  accountEnabled?: boolean | null;
}

// Pulls name, title, department and phones from the Microsoft 365 directory. People you've typed in yourself keep what
// you typed (only their blanks get filled); everyone else is refreshed. Needs the User.Read.All application permission.
export async function syncFromMicrosoft(): Promise<{ ok: true; added: number; updated: number } | { error: string }> {
  const a = await admin();
  if (!a.ok) return { error: a.error };
  if (!graphConfigured()) return { error: "The Microsoft 365 connection isn't set up on this server." };
  let users: DirectoryUser[] = [];
  try {
    let path: string | null = "/users?$select=displayName,mail,userPrincipalName,jobTitle,department,mobilePhone,businessPhones,accountEnabled&$top=200";
    for (let page = 0; path && page < 20; page++) {
      const json: { value: DirectoryUser[]; "@odata.nextLink"?: string } = await graphJson(path);
      users = users.concat(json.value ?? []);
      path = json["@odata.nextLink"] ? json["@odata.nextLink"].replace("https://graph.microsoft.com/v1.0", "") : null;
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (/\b403\b|Authorization_RequestDenied|Insufficient privileges/i.test(msg)) {
      return { error: "Microsoft said no. In Entra ID, open the HOPS app registration > API permissions > add Microsoft Graph > Application permission User.Read.All, then Grant admin consent, and try again." };
    }
    return { error: msg };
  }

  const { data: existing, error: existingError } = await a.supabase.from("signature_people").select("*");
  if (existingError) return { error: fail(existingError.message) };
  const byEmail = new Map((existing ?? []).map((p) => [p.email as string, p as SignaturePersonRow]));
  let added = 0;
  let updated = 0;
  const rows: Record<string, unknown>[] = [];
  for (const u of users) {
    const email = (u.mail || u.userPrincipalName || "").trim().toLowerCase();
    if (!email || !allowedSignatureDomain(email) || u.accountEnabled === false) continue;
    const incoming = {
      name: (u.displayName ?? "").trim(),
      title: (u.jobTitle ?? "").trim(),
      department: (u.department ?? "").trim(),
      phone: (u.businessPhones?.[0] ?? "").trim(),
      mobile: (u.mobilePhone ?? "").trim(),
    };
    const have = byEmail.get(email);
    if (!have) {
      added++;
      rows.push({ email, ...incoming, source: "microsoft", updated_at: new Date().toISOString() });
    } else {
      const merged = have.source === "manual" ? Object.fromEntries(Object.entries(incoming).map(([k, v]) => [k, (have as unknown as Record<string, string>)[k] || v])) : incoming;
      const changed = Object.entries(merged).some(([k, v]) => (have as unknown as Record<string, string>)[k] !== v);
      if (changed) {
        updated++;
        rows.push({ email, ...merged, updated_at: new Date().toISOString() });
      }
    }
  }
  if (rows.length > 0) {
    const { error } = await a.supabase.from("signature_people").upsert(rows, { onConflict: "email" });
    if (error) return { error: fail(error.message) };
  }
  refresh();
  return { ok: true, added, updated };
}

// Adds everyone who has a HOPS login with a company address and isn't on the list yet.
export async function importHopsUsers(): Promise<{ ok: true; added: number } | { error: string }> {
  const a = await admin();
  if (!a.ok) return { error: a.error };
  const [{ data: profiles, error }, { data: existing }] = await Promise.all([
    a.supabase.from("profiles").select("email, display_name"),
    a.supabase.from("signature_people").select("email"),
  ]);
  if (error) return { error: fail(error.message) };
  const have = new Set((existing ?? []).map((p) => p.email as string));
  const rows = (profiles ?? [])
    .map((p) => ({ email: ((p.email as string | null) ?? "").trim().toLowerCase(), name: ((p.display_name as string | null) ?? "").trim() }))
    .filter((p) => p.email && allowedSignatureDomain(p.email) && !have.has(p.email))
    .map((p) => ({
      email: p.email,
      name: p.name || p.email.split("@")[0].replace(/[._-]+/g, " ").replace(/\b\w/g, (m) => m.toUpperCase()),
      source: "hops",
      updated_at: new Date().toISOString(),
    }));
  if (rows.length > 0) {
    const { error: insertError } = await a.supabase.from("signature_people").insert(rows);
    if (insertError) return { error: fail(insertError.message) };
  }
  refresh();
  return { ok: true, added: rows.length };
}

// Emails the signed-in admin a sample message with the design as a chosen person would get it, so it can be checked in
// real Outlook and on a phone.
export async function sendSignatureTest(config: SignatureConfig, person: { name: string; title: string; department: string; email: string; phone: string; mobile: string }): Promise<{ ok: true; to: string } | { error: string }> {
  const a = await admin();
  if (!a.ok) return { error: a.error };
  const to = a.user.email;
  if (!to) return { error: "Your login has no email address." };
  if (!graphConfigured()) return { error: "Email isn't set up on this server." };
  const cfg = normalizeConfig(config);
  const html = `<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;color:#111"><p>This is a test of an email signature design. Open it in Outlook (and on your phone) to see how it looks.</p><p>Full signature (new messages):</p>${renderSignature(cfg, person, "full")}<br><p style="margin-top:24px">One-line version (replies and forwards when set to compact):</p>${renderSignature(cfg, person, "compact")}</div>`;
  try {
    await sendEmail({ to: [to], subject: "Signature test - HOPS", body: "", html });
  } catch (err) {
    return { error: `Couldn't send: ${err instanceof Error ? err.message : "try again"}` };
  }
  return { ok: true, to };
}
