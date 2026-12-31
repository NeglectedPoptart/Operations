// Approved in-house transfers from the In/Out list, one per PO of ours. Kept apart from the list's lines, which are
// replaced every time a new screenshot is pasted.
import { REPACK_WAREHOUSES } from "@/lib/repackRequests";

export const IHT_KEY = "iht:";
export const ihtKey = (po: string) => `${IHT_KEY}${po.trim().toUpperCase()}`;
// Envision (same list as repack requests) plus invoicing - the same people the Local Inbounds button emails.
export const IHT_TO = [...new Set([...REPACK_WAREHOUSES[0].emails, "invoice@harvestbestinc.com"])];

export interface IhtState { at?: string; by?: string; theirPo: string; scheduledFor?: string }
