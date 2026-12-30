// The trailer floor of a shared truck: two rows of pallet spots. Spot 0 and 1 are in the nose, then on back to the doors.
export interface LoadSpot {
  spot: number;
  orderId: string | null; // null = the order open on screen
  product: string;
}
export interface LoadPlan {
  spots: number; // floor positions on the trailer
  load: LoadSpot[];
}
// One product of one order, and how many pallets of it there are.
export interface LoadItem {
  orderId: string | null;
  product: string;
  pallets: number;
  drop: number;
}

export const SPOT_CHOICES = [26, 28, 30];
export const itemKey = (x: { orderId: string | null; product: string }) => `${x.orderId ?? "self"}|${x.product}`;

// Only the pallets that still exist: an order taken off, or cases lowered, frees its spots.
export function validLoad(plan: LoadPlan, items: LoadItem[]): LoadSpot[] {
  const left = new Map<string, number>();
  for (const i of items) left.set(itemKey(i), (left.get(itemKey(i)) ?? 0) + i.pallets);
  return [...plan.load]
    .sort((a, b) => a.spot - b.spot)
    .filter((s) => {
      const n = left.get(itemKey(s)) ?? 0;
      if (s.spot >= plan.spots || n <= 0) return false;
      left.set(itemKey(s), n - 1);
      return true;
    });
}

// The last drop goes in the nose, the first drop by the doors.
export function autoLoad(spots: number, items: LoadItem[]): LoadSpot[] {
  return [...items]
    .sort((a, b) => b.drop - a.drop)
    .flatMap((i) => Array.from({ length: i.pallets }, () => ({ orderId: i.orderId, product: i.product })))
    .slice(0, spots)
    .map((x, spot) => ({ spot, ...x }));
}
