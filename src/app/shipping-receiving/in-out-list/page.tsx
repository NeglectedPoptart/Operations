import Link from "next/link";
import { redirect } from "next/navigation";
import { todayISO } from "@/lib/dates";
import { syncErpList } from "@/lib/erpInOut";
import { inboundsFor } from "@/lib/pendingInboundServer";
import { canOpenPage } from "@/lib/pageAccess";
import { REPACK_EMAILS_KEY, REPACK_WAREHOUSES } from "@/lib/repackRequests";
import { isSupremeUser } from "@/lib/roles";
import { createClient } from "@/lib/supabase/server";
import InboundListClient, { type InboundListRow } from "@/app/warehouse/in-out-list/InboundListClient";
import OrdersListClient, { type OrderListRow } from "@/app/warehouse/in-out-list/OrdersListClient";

export const dynamic = "force-dynamic";
export const metadata = { title: "Inbounds/Outbounds" };

// The Warehouse In/Out List, filled from ERP instead of screenshots. Nothing here talks to Logistics.
export default async function ErpInOutPage({ searchParams }: { searchParams: Promise<{ date?: string; tab?: string }> }) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user || !(await canOpenPage(supabase, user, "/shipping-receiving/in-out-list"))) redirect("/");
  const canSend = isSupremeUser(user.email ?? null);

  const { date, tab } = await searchParams;
  const orders = tab !== "inbounds";
  const listDate = date && /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : todayISO();
  const shell = (children: React.ReactNode) => (
    <div data-wide className="space-y-3">
      <style>{"main.popout-main:has([data-wide]) > div { max-width: none !important; }"}</style>
      <div className="flex gap-1 border-b border-black/15 dark:border-white/20">
        {[
          { id: "orders", label: "Orders" },
          { id: "inbounds", label: "Inbounds" },
        ].map((t) => (
          <Link key={t.id} href={`/shipping-receiving/in-out-list?tab=${t.id}&date=${listDate}`} className={`-mb-px border-b-2 px-4 py-2 text-sm font-semibold ${(t.id === "orders") === orders ? "border-green-600 text-green-700 dark:text-green-400" : "border-transparent text-black/50 hover:text-black dark:text-white/50 dark:hover:text-white"}`}>
            {t.label}
          </Link>
        ))}
      </div>
      {children}
    </div>
  );

  let savedDates: string[];
  try {
    savedDates = await syncErpList(supabase, orders ? "orders" : "inbounds", listDate);
  } catch (err) {
    const message = err instanceof Error ? err.message : "try again";
    return shell(<p className="text-red-600">Failed to load: {message}. If this says a table is missing, run migration 239 first.</p>);
  }

  const [rowsRes, emailsRes] = await Promise.all([
    supabase.from(orders ? "erp_order_rows" : "erp_inbound_rows").select("*").eq("list_date", listDate).eq("hidden", false).order("position", { ascending: true }),
    supabase.from("agent_state").select("value").eq("key", REPACK_EMAILS_KEY).maybeSingle(),
  ]);
  if (rowsRes.error) return shell(<p className="text-red-600">Failed to load: {rowsRes.error.message}</p>);
  const otEmails = (emailsRes.data?.value as string | null) || REPACK_WAREHOUSES[0].emails.join(", ");

  return shell(
    orders ? (
      <OrdersListClient inbounds={await inboundsFor(supabase, listDate, "erp")} book="erp" ready={{ orders: [], pos: [] }} canSend={canSend} listDate={listDate} initialRows={(rowsRes.data ?? []) as OrderListRow[]} savedDates={savedDates} otEmails={otEmails} />
    ) : (
      <InboundListClient book="erp" canSend={canSend} listDate={listDate} initialRows={(rowsRes.data ?? []) as InboundListRow[]} savedDates={savedDates} otEmails={otEmails} />
    ),
  );
}
