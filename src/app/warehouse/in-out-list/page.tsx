import { redirect } from "next/navigation";
import { todayISO } from "@/lib/dates";
import { readyKeys } from "@/lib/readyOrders";
import { inboundsFor } from "@/lib/pendingInboundServer";
import { canOpenPage } from "@/lib/pageAccess";
import { REPACK_EMAILS_KEY, REPACK_WAREHOUSES } from "@/lib/repackRequests";
import { formatSendAt } from "@/lib/scheduleTime";
import { IHT_KEY, type IhtState } from "@/lib/ihtTransfer";
import { isSupremeUser } from "@/lib/roles";
import { createClient } from "@/lib/supabase/server";
import Link from "next/link";
import InboundListClient, { type InboundListRow } from "./InboundListClient";
import OrdersListClient, { type OrderListRow } from "./OrdersListClient";
import UploadBadge from "./UploadBadge";
import ListEmail from "./ListEmail";

export const dynamic = "force-dynamic";
// Reading a pasted screenshot (a server action on this page) takes Claude a while - give it a full minute.
export const maxDuration = 60;

export default async function InboundListPage({ searchParams }: { searchParams: Promise<{ date?: string; tab?: string }> }) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user || !(await canOpenPage(supabase, user, "/warehouse/in-out-list"))) redirect("/");
  const canSend = isSupremeUser(user.email ?? null);

  const { date, tab } = await searchParams;
  const orders = tab === "orders";
  const listDate = date && /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : todayISO();
  const shell = (children: React.ReactNode) => (
    <div data-wide className="space-y-3">
      {/* Lets this page use the whole work area (the menu is already left out of it) instead of the usual centred column. */}
      <style>{"main.popout-main:has([data-wide]) > div { max-width: none !important; }"}</style>
      <div className="flex gap-1 border-b border-black/15 dark:border-white/20">
        {[
          { id: "inbounds", label: "Inbounds", href: `/warehouse/in-out-list?date=${listDate}` },
          { id: "orders", label: "Orders", href: `/warehouse/in-out-list?tab=orders&date=${listDate}` },
        ].map((t) => (
          <Link key={t.id} href={t.href} className={`-mb-px border-b-2 px-4 py-2 text-sm font-semibold ${(t.id === "orders") === orders ? "border-green-600 text-green-700 dark:text-green-400" : "border-transparent text-black/50 hover:text-black dark:text-white/50 dark:hover:text-white"}`}>
            {t.label}
            <UploadBadge kind={t.id as "inbounds" | "orders"} />
          </Link>
        ))}
        {canSend && (
          <div className="ml-auto self-center pb-1">
            <ListEmail listDate={listDate} />
          </div>
        )}
      </div>
      {children}
    </div>
  );

  if (orders) {
    const [oRows, oDates, oEmails] = await Promise.all([
      supabase.from("daily_order_rows").select("*").eq("list_date", listDate).order("position", { ascending: true }),
      supabase.from("daily_order_rows").select("list_date").order("list_date", { ascending: false }).limit(2000),
      supabase.from("agent_state").select("value").eq("key", REPACK_EMAILS_KEY).maybeSingle(),
    ]);
    if (oRows.error) {
      return shell(<p className="text-red-600">Failed to load the Orders tab: {oRows.error.message}. If this says the table is missing, run migration 226 first.</p>);
    }
    const savedOrderDates = [...new Set(((oDates.data ?? []) as { list_date: string }[]).map((d) => d.list_date))];
    // Orders on a load marked Ready to load on the Logistics List show green.
    const { data: readyLoads } = await supabase.from("loads").select("load_stops(order_number, po_number)").eq("ready_to_load", true).neq("status", "canceled").order("created_at", { ascending: false }).limit(500);
    const ready = readyKeys((readyLoads ?? []).flatMap((l) => (l.load_stops ?? []) as { order_number: string | null; po_number: string | null }[]));
    const inbounds = await inboundsFor(supabase, listDate);
    return shell(<OrdersListClient inbounds={inbounds} ready={ready} canSend={canSend} listDate={listDate} initialRows={(oRows.data ?? []) as OrderListRow[]} savedDates={savedOrderDates} otEmails={(oEmails.data?.value as string | null) || REPACK_WAREHOUSES[0].emails.join(", ")} />);
  }

  const [rowsRes, datesRes, emailsRes] = await Promise.all([
    supabase.from("daily_inbound_rows").select("*").eq("list_date", listDate).order("position", { ascending: true }),
    supabase.from("daily_inbound_rows").select("list_date").order("list_date", { ascending: false }).limit(2000),
    // The same people the repack requests go to (the last list used).
    supabase.from("agent_state").select("value").eq("key", REPACK_EMAILS_KEY).maybeSingle(),
  ]);
  if (rowsRes.error) {
    return shell(<p className="text-red-600">Failed to load the In/Out List: {rowsRes.error.message}. If this says the table is missing, run migration 223 first.</p>);
  }
  const dates = [...new Set(((datesRes.data ?? []) as { list_date: string }[]).map((d) => d.list_date))];
  const otEmails = (emailsRes.data?.value as string | null) || REPACK_WAREHOUSES[0].emails.join(", ");
  // In-house transfers already approved, or waiting to be sent, by our PO.
  const transfers: Record<string, IhtState> = {};
  if (canSend) {
    const [sent, held] = await Promise.all([
      supabase.from("agent_state").select("key, value").like("key", `${IHT_KEY}%`),
      supabase.from("scheduled_emails").select("ref, send_at").eq("kind", "iht_approval").eq("status", "scheduled"),
    ]);
    for (const h of (held.data ?? []) as { ref: { transfer_po?: string; their_po?: string }; send_at: string }[]) {
      if (h.ref.transfer_po) transfers[h.ref.transfer_po.toUpperCase()] = { theirPo: h.ref.their_po ?? "", scheduledFor: formatSendAt(h.send_at) };
    }
    for (const s of (sent.data ?? []) as { key: string; value: IhtState }[]) transfers[s.key.slice(IHT_KEY.length)] = s.value;
  }
  return shell(<InboundListClient transfers={transfers} canSend={canSend} listDate={listDate} initialRows={(rowsRes.data ?? []) as InboundListRow[]} savedDates={dates} otEmails={otEmails} />);
}
