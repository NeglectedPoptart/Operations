"use server";

import { redirect } from "next/navigation";
import { headers } from "next/headers";
import { logActivity } from "@/lib/auditLog";
import { logSecurityEvent, requestInfo } from "@/lib/security/events";
import { createClient } from "@/lib/supabase/server";

export async function signIn(_prevState: string | null, formData: FormData) {
  const email = String(formData.get("email") ?? "");
  const password = String(formData.get("password") ?? "");

  const supabase = await createClient();
  const { data, error } = await supabase.auth.signInWithPassword({ email, password });

  const info = requestInfo(await headers());
  if (error) {
    await logSecurityEvent({ kind: "login_failed", severity: "warn", email, detail: { reason: error.message }, ...info });
    return error.message;
  }
  await logSecurityEvent({ kind: "login", userId: data.user?.id ?? null, email: data.user?.email ?? email, ...info });

  if (data.user?.email) {
    await logActivity("login", "Logged in to HOPS", undefined, { email: data.user.email, userId: data.user.id });
  }

  // Back to the page they were trying to open (a link in an email), if it is a page on this site.
  const next = String(formData.get("next") ?? "");
  redirect(next.startsWith("/") && !next.startsWith("//") && !next.startsWith("/login") ? next : "/");
}
