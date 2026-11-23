import { createClient } from "@/lib/supabase/server";
import { canOpenPage } from "@/lib/pageAccess";
import AudienceClient, { type Contact } from "./AudienceClient";
import EmailTabs from "../EmailTabs";

export const dynamic = "force-dynamic";

export default async function AudiencePage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!(await canOpenPage(supabase, user, "/marketing/email"))) {
    return <p className="text-sm text-black/60 dark:text-white/60">You do not have access to Email Campaigns.</p>;
  }

  const contacts: Contact[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase
      .from("mail_contacts")
      .select("id, email, first_name, last_name, company, tags, status, status_at, source, created_at")
      .order("created_at", { ascending: false })
      .range(from, from + 999);
    if (error) return <p className="text-red-600">Failed to load the audience: {error.message}. If this is the first time, run migration 175 in Supabase.</p>;
    contacts.push(...((data ?? []) as Contact[]));
    if (!data || data.length < 1000) break;
  }

  return (
    <div>
      <EmailTabs active="audience" />
      <AudienceClient contacts={contacts} />
    </div>
  );
}
