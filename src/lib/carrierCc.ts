// These two are copied (Cc) on every email HOPS sends to a carrier - load updates, ETA / POD / statement / rate requests,
// the on-the-road notice - so they never need to be typed into a carrier's contact email.
export const CARRIER_ALWAYS_CC = ["tcamph@harvestbestinc.com", "ops@harvestbestinc.com"];

// The Cc list for an email going to `to`: the two above, minus anyone already on it.
export function carrierCc(to: string[]): string[] {
  const on = new Set(to.map((e) => e.trim().toLowerCase()));
  return CARRIER_ALWAYS_CC.filter((e) => !on.has(e));
}

// A typed contact-email list without those two (they're added automatically, so listing them would only double up).
export function withoutAlwaysCc(list: string[]): string[] {
  return list.filter((e) => !CARRIER_ALWAYS_CC.includes(e.trim().toLowerCase()));
}
