import type { Lane } from "./types";

// The order lanes are shown in: grouped by Source (from) with Pharr always first, then the other sources A-Z;
// inside a source, the manual drag order (position), then destination.
export function compareLanes(a: Pick<Lane, "from_hub" | "destination" | "position">, b: Pick<Lane, "from_hub" | "destination" | "position">): number {
  const rank = (hub: string) => (hub.trim().toLowerCase().startsWith("pharr") ? 0 : 1);
  const r = rank(a.from_hub) - rank(b.from_hub);
  if (r !== 0) return r;
  const hub = a.from_hub.trim().toLowerCase().localeCompare(b.from_hub.trim().toLowerCase());
  if (hub !== 0) return hub;
  const pos = (a.position ?? 0) - (b.position ?? 0);
  if (pos !== 0) return pos;
  return a.destination.localeCompare(b.destination);
}
