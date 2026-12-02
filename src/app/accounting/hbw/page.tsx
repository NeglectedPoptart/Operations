import { createClient } from "@/lib/supabase/server";
import type { HbwLine, HbwRate } from "@/lib/hbw";
import HbwClient from "./HbwClient";

export const dynamic = "force-dynamic";

export default async function HbwPage() {
  const supabase = await createClient();
  const [{ data: lines, error: linesError }, { data: rates, error: ratesError }] = await Promise.all([
    supabase.from("hbw_lines").select("*").order("sale_date", { ascending: true, nullsFirst: false }).order("created_at", { ascending: true }),
    supabase.from("hbw_rates").select("*").order("position", { ascending: true }),
  ]);

  const error = linesError ?? ratesError;
  if (error) {
    const missing = /hbw_(lines|rates)/.test(error.message) && /(does not exist|schema cache)/i.test(error.message);
    return (
      <div className="rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900">
        {missing ? (
          <>The HBW tables aren&apos;t set up yet. Run <code>supabase/migration_187_hbw.sql</code> in the Supabase SQL editor, then reload.</>
        ) : (
          <>Failed to load HBW: {error.message}</>
        )}
      </div>
    );
  }

  const normalize = (l: Record<string, unknown>) => {
    const out: Record<string, unknown> = { ...l };
    for (const k of ["cases", "price", "customs", "qc", "admin", "in_out", "temp_recorder", "other_expenses", "unit_price", "product_cost", "freight_cost", "warehouse_cost", "additional_charges"]) {
      out[k] = l[k] === null || l[k] === undefined ? null : Number(l[k]);
    }
    return out as unknown as HbwLine;
  };

  return (
    <HbwClient
      initialLines={((lines ?? []) as Record<string, unknown>[]).map(normalize)}
      initialRates={((rates ?? []) as Record<string, unknown>[]).map((r) => ({
        ...r,
        customs: Number(r.customs),
        qc: Number(r.qc),
        admin: Number(r.admin),
        in_out: Number(r.in_out),
      })) as unknown as HbwRate[]}
    />
  );
}
