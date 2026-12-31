import { createClient } from "@/lib/supabase/server";
import { todayISO } from "@/lib/dates";
import type { LoadCharge } from "@/lib/loadCharges";
import type { LoadRejection } from "@/lib/loadRejections";
import { loadSubmissions } from "@/lib/brokerPortal/staffReview";
import type { Broker, DestinationCity, Hub, Load } from "@/lib/types";
import BoardClient from "./BoardClient";

export const dynamic = "force-dynamic";

export default async function BoardPage() {
  const supabase = await createClient();

  const [
    {
      data: { user },
    },
    { data: loads, error: loadsError },
    { data: brokers, error: brokersError },
    { data: hubs, error: hubsError },
    { data: destinationCities, error: destinationCitiesError },
    { data: linkedArrivals, error: linkedArrivalsError },
  ] = await Promise.all([
    supabase.auth.getUser(),
    supabase
      .from("loads")
      .select("*, brokers(id, name), load_stops(*), load_pickups(*)")
      .order("loading_date", { ascending: true })
      .order("position", { foreignTable: "load_stops", ascending: true })
      .order("position", { foreignTable: "load_pickups", ascending: true }),
    supabase.from("brokers").select("*").order("name", { ascending: true }),
    supabase.from("hubs").select("*").order("name", { ascending: true }),
    supabase.from("destination_cities").select("*").order("city", { ascending: true }),
    supabase.from("mx_arrivals").select("linked_load_id, mx_growers(name)").not("linked_load_id", "is", null),
  ]);

  if (loadsError || brokersError || hubsError || destinationCitiesError || linkedArrivalsError) {
    return (
      <p className="text-red-600">
        Failed to load board:{" "}
        {loadsError?.message ?? brokersError?.message ?? hubsError?.message ?? destinationCitiesError?.message ??
          linkedArrivalsError?.message}
      </p>
    );
  }

  // A load can (rarely) carry more than one inbound lot - grouped here so
  // the card can show every grower paired to it, not just the first. A
  // plain object rather than a Map, since this crosses the server/client
  // component boundary as a prop.
  const selectedLotsByLoadId: Record<string, string[]> = {};
  for (const a of (linkedArrivals ?? []) as unknown as { linked_load_id: string; mx_growers: { name: string } | null }[]) {
    const growerName = a.mx_growers?.name;
    if (!growerName) continue;
    (selectedLotsByLoadId[a.linked_load_id] ??= []).push(growerName);
  }

  // Delivered loads with no POD on file get flagged for upload (same rule as the carrier scorecards: each delivered
  // drop needs one, or a whole-load one). If the documents can't be read, nothing is flagged.
  const podStops = new Map<string, (string | null)[]>();
  let podsRead = true;
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase.from("load_documents").select("load_id, stop_id, review_status").eq("kind", "pod").is("archived_at", null).order("id").range(from, from + 999);
    if (error) {
      podsRead = false;
      break;
    }
    for (const d of data ?? []) {
      if (d.review_status === "rejected") continue;
      podStops.set(d.load_id as string, [...(podStops.get(d.load_id as string) ?? []), (d.stop_id as string | null) ?? null]);
    }
    if ((data ?? []).length < 1000) break;
  }

  // Extra freight charges (migration 155). Fetched on its own so the board still loads if it is not set up yet.
  const { data: chargeRows } = await supabase.from("load_charges").select("*").order("created_at", { ascending: true });
  const chargesByLoadId: Record<string, LoadCharge[]> = {};
  for (const c of (chargeRows ?? []) as LoadCharge[]) (chargesByLoadId[c.load_id] ??= []).push(c);

  // Rejections (migration 181) and whether each redelivery has its Delivery BOL. Fetched on their own so the List still
  // loads if migration 181 hasn't been run.
  const rejectionsByLoadId: Record<string, LoadRejection[]> = {};
  const { data: rejectionRows } = await supabase.from("load_rejections").select("*").order("created_at", { ascending: true });
  const rejections = (rejectionRows ?? []) as LoadRejection[];
  if (rejections.length > 0) {
    const stopIds = rejections.map((r) => r.redelivery_stop_id).filter(Boolean) as string[];
    const { data: bolRows } = stopIds.length > 0 ? await supabase.from("load_documents").select("stop_id").eq("kind", "delivery_bol").in("stop_id", stopIds) : { data: [] };
    const withBol = new Set(((bolRows ?? []) as { stop_id: string }[]).map((d) => d.stop_id));
    for (const r of rejections) (rejectionsByLoadId[r.load_id] ??= []).push({ ...r, has_bol: r.redelivery_stop_id ? withBol.has(r.redelivery_stop_id) : false });
  }

  // What carriers sent (PODs, charge requests - migration 163); never stops the List from loading.
  const submissions = await loadSubmissions(supabase);

  // The last ETA email sent to the customer for each load (Customer ETA agent). Fetched on its own so the
  // List still loads if the agent isn't set up; the newest sent email per load wins.
  const customerUpdateByLoadId: Record<string, { sentAt: string; body: string }> = {};
  const { data: etaAgent } = await supabase.from("agents").select("id").eq("key", "customer_eta").maybeSingle();
  if (etaAgent) {
    const { data: sentRows } = await supabase
      .from("agent_threads")
      .select("record_ids, sent_at, body")
      .eq("agent_id", etaAgent.id)
      .in("status", ["sent", "replied", "no_reply"])
      .not("sent_at", "is", null)
      .order("sent_at", { ascending: false })
      .limit(600);
    for (const t of (sentRows ?? []) as { record_ids: string[]; sent_at: string; body: string }[]) {
      for (const id of t.record_ids ?? []) if (!(id in customerUpdateByLoadId)) customerUpdateByLoadId[id] = { sentAt: t.sent_at, body: t.body };
    }
  }

  const hubOptions = ((hubs ?? []) as Hub[]).map((h) => h.name);
  const cityOptions = ((destinationCities ?? []) as DestinationCity[]).map((c) => `${c.city}, ${c.state}`);
  const allLoads = (loads ?? []) as unknown as Load[];
  if (podsRead) {
    for (const load of allLoads) {
      if (load.status !== "complete" && load.status !== "on_the_road") continue;
      const pods = podStops.get(load.id) ?? [];
      const delivered = (load.load_stops ?? []).filter((s) => s.delivered_at);
      load.missing_pod_stop_ids = delivered.filter((s) => !pods.some((p) => p === null || p === s.id)).map((s) => s.id);
      if (load.status !== "complete") continue;
      load.missing_pod = delivered.length === 0 ? pods.length === 0 : load.missing_pod_stop_ids.length > 0;
    }
  }

  // First time today this user has opened the List page: surface anything
  // still Pending to Load from before today (a load with no date set isn't
  // "before today" - that's a different, already-visible problem) so it
  // doesn't quietly sit unnoticed. null means "already seen today" - not
  // "nothing to show" - so the popup still renders once with an empty state
  // rather than silently never appearing again.
  let initialOverdueLoads: Load[] | null = null;
  if (user) {
    const { data: profile } = await supabase
      .from("profiles")
      .select("last_pending_orders_seen_date")
      .eq("id", user.id)
      .single();
    const lastSeen = profile?.last_pending_orders_seen_date as string | null;
    if (lastSeen !== todayISO()) {
      const today = todayISO();
      initialOverdueLoads = allLoads.filter(
        (l) => l.status === "pending_to_load" && l.loading_date !== null && l.loading_date < today,
      );
    }
  }

  return (
    <BoardClient
      loads={allLoads}
      brokers={(brokers ?? []) as Broker[]}
      hubOptions={hubOptions}
      cityOptions={cityOptions}
      initialOverdueLoads={initialOverdueLoads}
      chargesByLoadId={chargesByLoadId}
      rejectionsByLoadId={rejectionsByLoadId}
      selectedLotsByLoadId={selectedLotsByLoadId}
      submissions={submissions}
      customerUpdateByLoadId={customerUpdateByLoadId}
    />
  );
}
