import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { canOpenPage } from "@/lib/pageAccess";
import { mailSetup } from "@/lib/mail/send";
import { appBaseUrl } from "@/lib/carrierRates/token";
import { builtInPromos, type Promo } from "@/lib/mail/promos";
import EditorClient, { type EditorCampaign, type EditorReport } from "./EditorClient";

export const dynamic = "force-dynamic";

export default async function CampaignEditorPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!(await canOpenPage(supabase, user, "/marketing/email"))) {
    return <p className="text-sm text-black/60 dark:text-white/60">You do not have access to Email Campaigns.</p>;
  }

  const { data: campaign, error } = await supabase.from("mail_campaigns").select("*").eq("id", id).maybeSingle();
  if (error) return <p className="text-red-600">Failed to load the campaign: {error.message}</p>;
  if (!campaign) {
    return (
      <p className="text-sm">
        That campaign wasn&apos;t found. <Link href="/marketing/email" className="text-green-800 underline">Back to campaigns</Link>
      </p>
    );
  }

  const went = campaign.status === "sent" || campaign.status === "sending";
  const [tagsRes, subscribedRes, statsRes, clicksRes, failedRes] = await Promise.all([
    supabase.from("mail_contacts").select("tags").eq("status", "subscribed"),
    supabase.from("mail_contacts").select("id", { count: "exact", head: true }).eq("status", "subscribed"),
    went ? supabase.from("mail_campaign_stats").select("*").eq("campaign_id", id).maybeSingle() : Promise.resolve({ data: null }),
    went ? supabase.from("mail_events").select("url").eq("campaign_id", id).eq("kind", "click").limit(5000) : Promise.resolve({ data: [] as { url: string }[] }),
    went ? supabase.from("mail_sends").select("email, error").eq("campaign_id", id).eq("status", "failed").limit(50) : Promise.resolve({ data: [] as { email: string; error: string | null }[] }),
  ]);

  // The promo banner library: the ones that ship with the app plus any uploaded. Read on its own so the editor still opens
  // before migration 195 is run (then only the built-in ones show, and uploading says what to run).
  const promosRes = await supabase.from("mail_promos").select("id, name, image_url").order("created_at", { ascending: false });
  const promos: Promo[] = [
    ...builtInPromos(appBaseUrl()),
    ...((promosRes.data ?? []) as { id: string; name: string; image_url: string }[]).map((p) => ({ id: p.id, name: p.name, url: p.image_url, builtIn: false })),
  ];

  const tagCounts: Record<string, number> = {};
  for (const row of tagsRes.data ?? []) for (const t of (row.tags as string[]) ?? []) tagCounts[t] = (tagCounts[t] ?? 0) + 1;

  const linkCounts = new Map<string, number>();
  for (const c of (clicksRes.data ?? []) as { url: string }[]) linkCounts.set(c.url, (linkCounts.get(c.url) ?? 0) + 1);
  const topLinks = [...linkCounts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10);

  const report: EditorReport | null = went
    ? {
        stats: (statsRes.data as EditorReport["stats"] | null) ?? { sent: 0, failed: 0, bounced: 0, opened: 0, clicked: 0, unsubscribed: 0 },
        topLinks,
        failed: (failedRes.data ?? []) as { email: string; error: string | null }[],
      }
    : null;

  return (
    <div>
      <Link href="/marketing/email" className="text-sm font-medium text-green-800 hover:underline dark:text-green-400">
        ← All campaigns
      </Link>
      <EditorClient
        campaign={campaign as EditorCampaign}
        tagCounts={tagCounts}
        subscribed={subscribedRes.count ?? 0}
        sendingReady={mailSetup().apiKey}
        defaultTestEmail={user?.email ?? ""}
        report={report}
        promos={promos}
        promosReady={!promosRes.error}
      />
    </div>
  );
}
