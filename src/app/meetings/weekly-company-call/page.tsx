import { addDays, currentWeekStart, prevWeekStart, todayISO } from "@/lib/dates";
import { computeLaneWeekStats } from "@/lib/laneStats";
import { compareLanes } from "@/lib/laneSort";
import { loadAllQcInspections } from "@/lib/qcInspectionRows";
import { loadRepacks } from "@/lib/repacksLoad";
import { createClient } from "@/lib/supabase/server";
import type { Broker, BrokerRateEntry, Lane } from "@/lib/types";
import WeeklyCompanyCallClient, { type LaneRateRow } from "./WeeklyCompanyCallClient";

export const dynamic = "force-dynamic";

export default async function WeeklyCompanyCallPage() {
  const supabase = await createClient();
  const currWeek = currentWeekStart();
  const prevWeek = prevWeekStart(currWeek);

  // Repacks (migration 157) - fetched on their own: if that is not set up yet, the rest of the page still works.
  const repacksLoaded = await loadRepacks(supabase, addDays(todayISO(), -60));

  const [inspectionsRes, lanesRes, brokersRes, entriesRes, salesOrdersReportRes] = await Promise.all([
    loadAllQcInspections(supabase),
    supabase.from("lanes").select("*").order("position").order("from_hub").order("destination"),
    supabase.from("brokers").select("*").order("name"),
    supabase.from("broker_rate_entries").select("*").in("week_start_date", [currWeek, prevWeek]),
    supabase.from("weekly_sales_orders_report").select("*").eq("report_key", "current").maybeSingle(),
  ]);

  const error = (inspectionsRes.error ? { message: inspectionsRes.error } : null) ?? lanesRes.error ?? brokersRes.error ?? entriesRes.error ?? salesOrdersReportRes.error;
  if (error) {
    return <p className="text-red-600">Failed to load data: {error.message}</p>;
  }

  const reportRow = salesOrdersReportRes.data;
  let salesOrdersUpdatedByEmail: string | null = null;
  if (reportRow?.updated_by) {
    const { data: profile } = await supabase.from("profiles").select("email").eq("id", reportRow.updated_by).maybeSingle();
    salesOrdersUpdatedByEmail = (profile?.email as string | null) ?? null;
  }

  const lanes = (lanesRes.data ?? []) as Lane[];
  const otrBrokers = ((brokersRes.data ?? []) as Broker[]).filter((b) => b.category === "otr");
  const allEntries = (entriesRes.data ?? []) as BrokerRateEntry[];
  const currentStats = computeLaneWeekStats(
    lanes,
    otrBrokers,
    allEntries.filter((e) => e.week_start_date === currWeek),
  );
  const prevStats = computeLaneWeekStats(
    lanes,
    otrBrokers,
    allEntries.filter((e) => e.week_start_date === prevWeek),
  );

  // Same order as the Freight Rates / Broker Rate Entry lists: Pharr first, then by region and distance.
  const laneRates: LaneRateRow[] = [...lanes].sort(compareLanes).map((lane) => ({
    id: lane.id,
    fromHub: lane.from_hub,
    destination: lane.destination,
    toTruck: currentStats.get(lane.id)?.lo?.rate ?? null,
    lastWeekToTruck: prevStats.get(lane.id)?.lo?.rate ?? null,
  }));

  return (
    <WeeklyCompanyCallClient
      qcInspections={inspectionsRes.data}
      laneRates={laneRates}
      repacks={"repacks" in repacksLoaded ? repacksLoaded.repacks : []}
      repacksError={"error" in repacksLoaded ? repacksLoaded.error : null}
      initialSalesOrdersReport={{
        rawText: (reportRow?.raw_text as string | null) ?? null,
        updatedByEmail: salesOrdersUpdatedByEmail,
        updatedAt: (reportRow?.updated_at as string | null) ?? null,
      }}
    />
  );
}
