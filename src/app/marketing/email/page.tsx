import { createClient } from "@/lib/supabase/server";
import { canOpenPage } from "@/lib/pageAccess";
import { appBaseUrl } from "@/lib/carrierRates/token";
import { mailSetup } from "@/lib/mail/send";
import CampaignsClient, { type CampaignListRow, type CampaignStats } from "./CampaignsClient";
import EmailTabs from "./EmailTabs";

export const dynamic = "force-dynamic";

export default async function EmailCampaignsPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!(await canOpenPage(supabase, user, "/marketing/email"))) {
    return <p className="text-sm text-black/60 dark:text-white/60">You do not have access to Email Campaigns.</p>;
  }

  const [campaignsRes, statsRes, subscribedRes] = await Promise.all([
    supabase.from("mail_campaigns").select("id, name, subject, status, scheduled_at, sent_at, total_count, created_at, created_by").order("created_at", { ascending: false }).limit(100),
    supabase.from("mail_campaign_stats").select("*"),
    supabase.from("mail_contacts").select("id", { count: "exact", head: true }).eq("status", "subscribed"),
  ]);
  const firstError = [campaignsRes, statsRes, subscribedRes].find((r) => r.error)?.error;
  if (firstError) {
    return <p className="text-red-600">Failed to load Email Campaigns: {firstError.message}. If this is the first time, run migration 175 in Supabase.</p>;
  }

  const stats: Record<string, CampaignStats> = {};
  for (const s of statsRes.data ?? []) stats[s.campaign_id as string] = s as CampaignStats;

  return (
    <div>
      <EmailTabs active="campaigns" />
      <CampaignsClient
        campaigns={(campaignsRes.data ?? []) as CampaignListRow[]}
        stats={stats}
        subscribed={subscribedRes.count ?? 0}
        setup={mailSetup()}
        webhookUrl={`${appBaseUrl()}/api/mail/webhook`}
      />
    </div>
  );
}
