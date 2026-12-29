export function combinedCommodityName(commodityGroup: string, variety: string | null, size?: string | null): string {
  return [commodityGroup.trim(), (variety ?? "").trim(), (size ?? "").trim()].filter(Boolean).join(" ");
}
