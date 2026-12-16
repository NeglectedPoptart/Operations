import { redirect } from "next/navigation";
import { todayISO } from "@/lib/dates";
import { REPACK_EMAILS_KEY, REPACK_WAREHOUSES } from "@/lib/repackRequests";
import { isSupremeUser } from "@/lib/roles";
import { createClient } from "@/lib/supabase/server";
import InboundListClient, { type InboundListRow } from "./InboundListClient";

export const dynamic = "force-dynamic";

export default async function InboundListPage({ searchParams }: { searchParams: Promise<{ date?: string }> }) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user || !isSupremeUser(user.email ?? null)) redirect("/");

  const { date } = await searchParams;
  const listDate = date && /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : todayISO();
  const [rowsRes, datesRes, emailsRes] = await Promise.all([
    supabase.from("daily_inbound_rows").select("*").eq("list_date", listDate).order("position", { ascending: true }),
    supabase.from("daily_inbound_rows").select("list_date").order("list_date", { ascending: false }).limit(2000),
    // The same people the repack requests go to (the last list used).
    supabase.from("agent_state").select("value").eq("key", REPACK_EMAILS_KEY).maybeSingle(),
  ]);
  if (rowsRes.error) {
    return <p className="text-red-600">Failed to load the Inbound List: {rowsRes.error.message}. If this says the table is missing, run migration 223 first.</p>;
  }
  const dates = [...new Set(((datesRes.data ?? []) as { list_date: string }[]).map((d) => d.list_date))];
  const otEmails = (emailsRes.data?.value as string | null) || REPACK_WAREHOUSES[0].emails.join(", ");
  return <InboundListClient listDate={listDate} initialRows={(rowsRes.data ?? []) as InboundListRow[]} savedDates={dates} otEmails={otEmails} />;
}
