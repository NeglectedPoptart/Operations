import { adminUser } from "@/lib/adminOnly";
import type { EmailGroup } from "@/lib/emailGroups";
import EmailGroupsClient from "./EmailGroupsClient";

export const dynamic = "force-dynamic";

export default async function EmailGroupsPage() {
  const admin = await adminUser();
  if (!admin) return <p>Only an Admin can open Email Groups.</p>;
  const { data, error } = await admin.supabase.from("email_groups").select("id, name, emails").order("name", { ascending: true });
  if (error) return <p className="text-red-600">Failed to load email groups: {error.message} (run supabase/migration_237_email_groups.sql in Supabase first).</p>;
  return <EmailGroupsClient initialGroups={(data ?? []) as EmailGroup[]} />;
}
