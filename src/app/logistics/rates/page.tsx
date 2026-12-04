import { createClient } from "@/lib/supabase/server";
import { currentWeekStart, prevWeekStart, weekEnd } from "@/lib/dates";
import { computeBookedStatsByLane } from "@/lib/rateAverages";
import { hasLogisticsOversight, type Role } from "@/lib/roles";
import type { Broker, BrokerRateEntry, Lane, RateSubmission } from "@/lib/types";
import RatesTabs from "./RatesTabs";
import RouteAveragesTable from "./RouteAveragesTable";
import BrokerTrackerClient from "./BrokerTrackerClient";
import LocalFreightClient, { type LocalFreightCost } from "./LocalFreightClient";
import BrokerOrdersPopout, { type BrokerOrderLoad } from "../BrokerOrdersPopout";

export const dynamic = "force-dynamic";
// Requesting rates emails every chosen carrier from a server action.
export const maxDuration = 60;

export default async function RatesPage() {
  const supabase = await createClient();

  const currWeek = currentWeekStart();
  const prevWeek = prevWeekStart(currWeek);
  const currWeekEnd = weekEnd(currWeek);

  const [
    { data: userData },
    lanesRes,
    brokersRes,
    entriesRes,
    submissionsRes,
    loadsRes,
    openLoadsRes,
  ] = await Promise.all([
    supabase.auth.getUser(),
    supabase.from("lanes").select("*").order("from_hub").order("destination"),
    supabase.from("brokers").select("*").order("name"),
    supabase.from("broker_rate_entries").select("*").in("week_start_date", [currWeek, prevWeek]),
    supabase.from("rate_submissions").select("*").in("week_start_date", [currWeek, prevWeek]),
    supabase
      .from("loads")
      .select("source, rate, loading_date, load_stops(destination_city, destination_state, position)")
      .gte("loading_date", currWeek)
      .lte("loading_date", currWeekEnd)
      .not("rate", "is", null),
    // Orders brokers have right now (Pending to Load + On the Road) for the pop-out.
    supabase
      .from("loads")
      .select("id, status, loading_date, rate, broker_id, brokers(name), load_stops(order_number, client_name, position)")
      .in("status", ["pending_to_load", "on_the_road"])
      .not("broker_id", "is", null),
  ]);

  // Logistics Oversight (Sales/Buyer-Sales/Executive) gets Rate Summary
  // only - the middleware already restricts them to this page and two
  // others, this is the page-level half of that same restriction (see
  // roles.ts).
  const { data: myProfile } = userData.user
    ? await supabase.from("profiles").select("role").eq("id", userData.user.id).single()
    : { data: null };
  const summaryOnly = hasLogisticsOversight((myProfile?.role as Role | undefined) ?? null);

  const error = lanesRes.error ?? brokersRes.error ?? entriesRes.error ?? submissionsRes.error ?? loadsRes.error;
  if (error) {
    return <p className="text-red-600">Failed to load rates data: {error.message}</p>;
  }

  const lanes = (lanesRes.data ?? []) as Lane[];
  const brokers = (brokersRes.data ?? []) as Broker[];
  const allEntries = (entriesRes.data ?? []) as BrokerRateEntry[];
  const currentEntries = allEntries.filter((e) => e.week_start_date === currWeek);
  const prevEntries = allEntries.filter((e) => e.week_start_date === prevWeek);

  const submissions = (submissionsRes.data ?? []) as RateSubmission[];
  const currentSubmission = submissions.find((s) => s.week_start_date === currWeek) ?? null;
  const prevSubmission = submissions.find((s) => s.week_start_date === prevWeek) ?? null;

  // Local/LTL brokers/carriers don't belong in long-haul lane pricing at all -
  // Route Averages gets the OTR-only subset so their rate history (if any)
  // can't skew an average; BrokerTrackerClient gets the full list since it
  // also needs to show/manage non-OTR brokers in its own Manage panel.
  const otrBrokers = brokers.filter((b) => b.category === "otr");

  // Local freight prices. Read on its own (not in the query above) so the page still opens before migration 194 is run.
  const localCostsRes = await supabase.from("local_freight_costs").select("broker_id, truck_type, price, no_truck, updated_by, updated_at");

  const bookedStats = computeBookedStatsByLane(
    (loadsRes.data ?? []) as unknown as {
      source: string | null;
      rate: number | null;
      loading_date: string | null;
      load_stops: { destination_city: string | null; destination_state: string | null; position: number }[];
    }[],
    lanes,
    currWeek,
    currWeekEnd,
  );

  return (
    <RatesTabs
      summaryOnly={summaryOnly}
      headerExtra={summaryOnly ? undefined : <BrokerOrdersPopout loads={(openLoadsRes.data ?? []) as unknown as BrokerOrderLoad[]} />}
      routeAverages={
        <RouteAveragesTable
          lanes={lanes}
          brokers={otrBrokers}
          currentEntries={currentEntries}
          prevEntries={prevEntries}
          bookedStats={bookedStats}
          currentWeekStart={currWeek}
          prevWeekStart={prevWeek}
        />
      }
      localFreight={
        summaryOnly ? undefined : (
          <LocalFreightClient
            carriers={brokers.filter((b) => b.category === "local" && b.active).map((b) => ({ id: b.id, name: b.name }))}
            costs={(localCostsRes.data ?? []) as LocalFreightCost[]}
            setupMissing={Boolean(localCostsRes.error)}
          />
        )
      }
      brokerTracker={
        summaryOnly ? undefined : (
          <BrokerTrackerClient
            lanes={lanes}
            brokers={brokers}
            initialWeekStart={currWeek}
            initialEntries={currentEntries}
            initialPrevEntries={prevEntries}
            initialSubmission={currentSubmission}
            initialPrevSubmission={prevSubmission}
            currentUserEmail={userData.user?.email ?? "unknown"}
          />
        )
      }
    />
  );
}
