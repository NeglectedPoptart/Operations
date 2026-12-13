import type { SupabaseClient } from "@supabase/supabase-js";
import { stopClient } from "@/lib/stopClient";
import type { PortalCharge, PortalDoc, PortalLoad, PortalPod } from "./types";

interface DocRow {
  id: string;
  load_id: string;
  kind: string;
  file_name: string;
  storage_path: string;
  review_status: "pending" | "approved" | "rejected" | null;
  review_note: string | null;
  charge_request_id: string | null;
  // Set when the load was moved to a different carrier: the old carrier's paperwork is kept for staff only.
  archived_at?: string | null;
  created_at: string;
}

// One carrier company's loads for the Broker Pending List: everything not yet complete, plus what
// completed in the last 30 days (so a POD that was just approved, or a late charge, is still there).
// Reads through the service-role client, always filtered to this company.
export async function loadPortalLoads(admin: SupabaseClient, brokerId: string): Promise<PortalLoad[]> {
  const since = new Date(Date.now() - 30 * 86_400_000).toISOString();
  const { data: loads, error } = await admin
    .from("loads")
    .select("*, load_stops(*), load_pickups(*)")
    .eq("broker_id", brokerId)
    .neq("status", "canceled")
    .or(`status.neq.complete,updated_at.gte.${since}`)
    .order("loading_date", { ascending: true })
    .limit(300);
  if (error) throw new Error(error.message);
  const rows = (loads ?? []) as Record<string, unknown>[];
  const ids = rows.map((l) => l.id as string);
  if (ids.length === 0) return [];

  // Each of these comes from the portal migration - a missing table just means nothing to show yet.
  const [docsRes, chargesRes] = await Promise.all([
    admin.from("load_documents").select("*").in("load_id", ids).order("created_at", { ascending: true }),
    admin.from("broker_charge_requests").select("*").in("load_id", ids).order("submitted_at", { ascending: true }),
  ]);
  // Archived paperwork (a carrier this load was taken away from) is never shown - not to the new carrier, not to anyone on this list.
  const docs = ((docsRes.error ? [] : docsRes.data ?? []) as DocRow[]).filter((d) => !d.archived_at);
  const charges = ((chargesRes.error ? [] : chargesRes.data ?? []) as Record<string, unknown>[]).filter((c) => !c.archived_at);

  // Rate confirmations, their signed copies, PODs and charge receipts, each with a short-lived link.
  const visible = docs.filter((d) => ["ratecon", "ratecon_signed", "delivery_bol", "pod", "charge_support"].includes(d.kind));
  const urlByPath = new Map<string, string>();
  if (visible.length > 0) {
    const { data: signed } = await admin.storage.from("load-documents").createSignedUrls(
      visible.map((d) => d.storage_path),
      3600,
    );
    for (const s of signed ?? []) if (s.path && s.signedUrl) urlByPath.set(s.path, s.signedUrl);
  }
  // Rate confirmations and their signed copies also get a "save to your device" link, named after the
  // file, so a carrier can keep copies for their accounting.
  const downloadByPath = new Map<string, string>();
  await Promise.all(
    visible
      .filter((d) => d.kind === "ratecon" || d.kind === "ratecon_signed" || d.kind === "delivery_bol")
      .map(async (d) => {
        const { data } = await admin.storage.from("load-documents").createSignedUrl(d.storage_path, 3600, { download: d.file_name });
        if (data?.signedUrl) downloadByPath.set(d.storage_path, data.signedUrl);
      }),
  );
  const asDoc = (d: DocRow): PortalDoc => ({
    id: d.id,
    name: d.file_name,
    url: urlByPath.get(d.storage_path) ?? null,
    downloadUrl: downloadByPath.get(d.storage_path) ?? null,
    createdAt: d.created_at,
  });

  return rows.map((l) => {
    const id = l.id as string;
    const mine = docs.filter((d) => d.load_id === id);
    const stops = [...((l.load_stops as Record<string, unknown>[]) ?? [])].sort((a, b) => (a.position as number) - (b.position as number));
    const pickups = [...((l.load_pickups as Record<string, unknown>[]) ?? [])].sort((a, b) => (a.position as number) - (b.position as number));
    const chargeRows: PortalCharge[] = charges
      .filter((c) => c.load_id === id)
      .map((c) => ({
        id: c.id as string,
        kind: c.kind as string,
        amount: Number(c.amount),
        note: (c.note as string | null) ?? null,
        status: c.status as PortalCharge["status"],
        submittedAt: c.submitted_at as string,
        reviewNote: (c.review_note as string | null) ?? null,
        files: mine.filter((d) => d.kind === "charge_support" && d.charge_request_id === c.id).map(asDoc),
      }));
    return {
      id,
      status: l.status as PortalLoad["status"],
      loadingDate: (l.loading_date as string | null) ?? null,
      source: (l.source as string | null) ?? null,
      notes: ((l.notes as string | null) ?? "").trim() || null,
      ready: Boolean(l.ready_to_load),
      rate: l.rate === null || l.rate === undefined ? null : Number(l.rate),
      rateConSent: Boolean(l.rate_con_sent),
      pickups: pickups.map((p) => ({ puNumber: (p.pu_number as string | null) ?? null, vendor: (p.vendor as string | null) ?? null, location: (p.location as string | null) ?? null })),
      stops: stops.map((s) => ({
        id: s.id as string,
        onSiteAt: (s.on_site_at as string | null) ?? null,
        onSiteBy: (s.on_site_by as string | null) ?? null,
        delivered: Boolean(s.delivered_at),
        orderNumber: (s.order_number as string | null) ?? null,
        poNumber: (s.po_number as string | null) ?? null,
        client: stopClient(s as { client_name?: string | null; deliver_to?: string | null }) || null,
        destination: [s.destination_city, s.destination_state].filter(Boolean).join(", "),
        deliveryDate: (s.delivery_date as string | null) ?? null,
        deliveryTime: (s.delivery_time as string | null) ?? null,
        appointment: (s.appointment as string | null) ?? null,
      })),
      etaNote: (l.eta_note as string | null) ?? null,
      etaUpdatedAt: (l.eta_updated_at as string | null) ?? null,
      etaUpdatedBy: (l.eta_updated_by as string | null) ?? null,
      readyEta: (l.ready_eta as string | null) ?? null,
      pickupEta: (l.pickup_eta as string | null) ?? null,
      pickupEtaUpdatedAt: (l.pickup_eta_updated_at as string | null) ?? null,
      pickupEtaUpdatedBy: (l.pickup_eta_updated_by as string | null) ?? null,
      signedAt: (l.ratecon_signed_at as string | null) ?? null,
      signedBy: (l.ratecon_signed_by as string | null) ?? null,
      rateConfirmedAt: (l.rate_confirmed_at as string | null) ?? null,
      rateConfirmedBy: (l.rate_confirmed_by as string | null) ?? null,
      rateConfirmedAmount: l.rate_confirmed_amount === null || l.rate_confirmed_amount === undefined ? null : Number(l.rate_confirmed_amount),
      podSubmittedAt: (l.pod_submitted_at as string | null) ?? null,
      podRejectedNote: (l.pod_rejected_note as string | null) ?? null,
      // The original rate con, except ones that already have a signed copy shown below it.
      rateCons: mine.filter((d) => d.kind === "ratecon").map(asDoc),
      signedCopies: mine.filter((d) => d.kind === "ratecon_signed").map(asDoc),
      deliveryBols: mine.filter((d) => d.kind === "delivery_bol").map(asDoc),
      pods: mine
        .filter((d) => d.kind === "pod")
        .map((d): PortalPod => ({ ...asDoc(d), status: d.review_status, note: d.review_note })),
      charges: chargeRows,
    };
  });
}
