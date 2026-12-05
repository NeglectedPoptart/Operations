import { createClient } from "@/lib/supabase/server";
import type { Broker } from "@/lib/types";
import CarriersClient from "./CarriersClient";

export const dynamic = "force-dynamic";

export default async function CarriersPage() {
  const supabase = await createClient();
  const [{ data: brokers, error }, { data: loads }, { data: pending }] = await Promise.all([
    supabase.from("brokers").select("*").order("name", { ascending: true }),
    supabase.from("loads").select("broker_id, status").in("status", ["pending_to_load", "on_the_road"]).not("broker_id", "is", null),
    supabase.from("invoice_statements").select("broker_id").eq("status", "pending"),
  ]);
  if (error) return <p className="text-red-600">Failed to load carriers: {error.message}</p>;

  const openLoads: Record<string, number> = {};
  for (const l of loads ?? []) openLoads[l.broker_id as string] = (openLoads[l.broker_id as string] ?? 0) + 1;
  const pendingInvoices: Record<string, number> = {};
  for (const p of pending ?? []) pendingInvoices[p.broker_id as string] = (pendingInvoices[p.broker_id as string] ?? 0) + 1;

  return <CarriersClient initialCarriers={(brokers ?? []) as Broker[]} openLoads={openLoads} pendingInvoices={pendingInvoices} />;
}
