import { createClient } from "@/lib/supabase/server";
import type { MxGrower, SrInbound, SrInboundLine, SrItem, SrVendor } from "@/lib/types";
import InboundsClient, { type LocalLink, type MxLink } from "./InboundsClient";

export const dynamic = "force-dynamic";

export default async function InboundsPage() {
  const supabase = await createClient();

  const [items, vendors, growers, inbounds, lines, localInbounds, mxArrivals] = await Promise.all([
    supabase.from("sr_items").select("*").eq("active", true).order("name", { ascending: true }),
    supabase.from("sr_vendors").select("*").order("name", { ascending: true }),
    supabase.from("mx_growers").select("id, name").order("name", { ascending: true }),
    supabase.from("sr_inbounds").select("*").order("created_at", { ascending: false }).limit(300),
    supabase.from("sr_inbound_lines").select("*").order("position", { ascending: true }),
    supabase.from("local_inbounds").select("id, po, vendor, eta, entry_date, status").neq("status", "arrived").order("entry_date", { ascending: false }).limit(60),
    supabase.from("mx_arrivals").select("id, week_start_date, grower_id, boxes_approx, manifesto, arrived").eq("arrived", false).order("week_start_date", { ascending: false }).limit(80),
  ]);

  const missing = inbounds.error && /sr_inbounds/.test(inbounds.error.message);
  const error = items.error ?? vendors.error ?? growers.error ?? (missing ? null : (inbounds.error ?? lines.error));
  if (error) return <p className="text-red-600">Failed to load Inbounds: {error.message}</p>;

  const growerName = new Map((growers.data ?? []).map((g) => [g.id as string, g.name as string]));
  const mxLinks: MxLink[] = (mxArrivals.data ?? []).map((a) => ({
    id: a.id as string,
    growerId: (a.grower_id as string | null) ?? null,
    label: [a.grower_id ? growerName.get(a.grower_id as string) : null, a.manifesto, a.boxes_approx ? `${a.boxes_approx} boxes` : null, `week of ${a.week_start_date}`].filter(Boolean).join(" - "),
  }));
  const localLinks: LocalLink[] = (localInbounds.data ?? []).map((l) => ({
    id: l.id as string,
    label: [l.vendor, l.po ? `PO ${l.po}` : null, l.eta ? `ETA ${l.eta}` : null, l.entry_date].filter(Boolean).join(" - "),
  }));

  return (
    <InboundsClient
      setupMissing={Boolean(missing)}
      items={(items.data ?? []) as SrItem[]}
      vendors={(vendors.data ?? []) as SrVendor[]}
      growers={(growers.data ?? []) as Pick<MxGrower, "id" | "name">[]}
      inbounds={(inbounds.data ?? []) as SrInbound[]}
      lines={(lines.data ?? []) as SrInboundLine[]}
      localLinks={localLinks}
      mxLinks={mxLinks}
    />
  );
}
