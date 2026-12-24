import type { Load } from "@/lib/types";

// What needs a person's eye on a load, and the little status dots on its one-line row. Pure functions of the load, so the
// Board can count and filter on them.

export type LoadFlag = { text: string; level: "bad" | "warn" };

export function loadFlags(load: Load, rejectionCount: number): LoadFlag[] {
  const flags: LoadFlag[] = [];
  if (load.status === "canceled") return flags;
  const open = load.status !== "complete";
  if (load.status === "pending_to_load" && !load.ready_to_load) flags.push({ text: "Not ready", level: "bad" });
  if (open && load.load_stops.some((s) => !s.appointment?.trim())) flags.push({ text: "Missing appointment", level: "bad" });
  if (open && load.broker_id && !load.rate_con_sent) flags.push({ text: "Rate con not sent", level: "bad" });
  if (load.status === "on_the_road" && !load.eta_note?.trim()) flags.push({ text: "No delivery ETA", level: "bad" });
  if (rejectionCount > 0) flags.push({ text: "Rejection", level: "bad" });
  if (load.claim_flag) flags.push({ text: "Claim", level: "bad" });
  if (load.pod_submitted_at) flags.push({ text: "POD to review", level: "warn" });
  if (load.status === "on_the_road" && load.pod_pending) flags.push({ text: "Pending POD", level: "warn" });
  if (load.status === "complete" && load.missing_pod && !load.pod_submitted_at) flags.push({ text: "No POD - upload", level: "warn" });
  if (load.status === "complete" && load.broker_id && load.rate_con_sent && !load.ratecon_signed_at) flags.push({ text: "Rate con not signed", level: "warn" });
  return flags;
}

export type DotState = "ok" | "bad" | "warn" | "off";
export type LoadDot = { state: DotState; label: string; detail: string };

export function loadDots(load: Load): LoadDot[] {
  if (load.status === "canceled") return [];
  const hasBroker = Boolean(load.broker_id);
  const sent: LoadDot = !hasBroker
    ? { state: "off", label: "Rate con sent", detail: "no carrier on this load" }
    : load.rate_con_sent
      ? { state: "ok", label: "Rate con sent", detail: "yes" }
      : { state: "bad", label: "Rate con sent", detail: "not sent yet" };
  const signed: LoadDot = !hasBroker
    ? { state: "off", label: "Carrier signed", detail: "no carrier on this load" }
    : load.ratecon_signed_at
      ? { state: "ok", label: "Carrier signed", detail: `signed${load.ratecon_signed_by ? ` by ${load.ratecon_signed_by}` : ""}` }
      : { state: "bad", label: "Carrier signed", detail: load.rate_con_sent ? "not signed yet" : "not signed (rate con not sent yet)" };
  const confirmedOk = Boolean(load.rate_confirmed_at) && Number(load.rate_confirmed_amount) === Number(load.rate);
  const confirmed: LoadDot =
    hasBroker && load.rate !== null
      ? { state: confirmedOk ? "ok" : "bad", label: "Rate confirmed", detail: confirmedOk ? "yes" : "not confirmed yet" }
      : { state: "off", label: "Rate confirmed", detail: "no carrier rate" };
  if (load.status === "pending_to_load") {
    const ready: LoadDot = load.ready_to_load ? { state: "ok", label: "Ready to load", detail: "yes" } : { state: "bad", label: "Ready to load", detail: "not ready" };
    return [ready, sent, signed, confirmed];
  }
  if (load.status === "on_the_road") {
    const pod: LoadDot = load.pod_submitted_at
      ? { state: "warn", label: "POD", detail: "uploaded by the carrier, to review" }
      : load.pod_pending
        ? { state: "bad", label: "POD", detail: "carrier says delivered, no POD yet" }
        : { state: "bad", label: "POD", detail: "no POD yet" };
    return [sent, signed, confirmed, pod];
  }
  const onFile: LoadDot = load.missing_pod ? { state: "warn", label: "POD", detail: "none on file - upload it" } : { state: "ok", label: "POD", detail: "on file" };
  return [sent, signed, confirmed, onFile];
}

export const DOT_LEGEND: Record<Load["status"], string> = {
  pending_to_load: "ready to load, rate con sent, carrier signed, rate confirmed",
  on_the_road: "rate con sent, carrier signed, rate confirmed, POD",
  complete: "rate con sent, carrier signed, rate confirmed, POD",
  canceled: "",
};
