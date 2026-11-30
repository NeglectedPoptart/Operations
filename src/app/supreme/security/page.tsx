import { redirect } from "next/navigation";
import { isSupremeUser } from "@/lib/roles";
import { getSecurityState } from "@/lib/security/lockdown";
import { adminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import SecurityClient, { type CarrierLogin, type SecurityEventRow } from "./SecurityClient";

export const dynamic = "force-dynamic";

function stillBanned(until: string | null | undefined): boolean {
  return Boolean(until && new Date(until).getTime() > Date.now());
}

export default async function SecurityPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user || !isSupremeUser(user.email ?? null)) redirect("/");

  const admin = adminClient();
  const state = await getSecurityState();

  const eventsRes = await admin.from("security_events").select("*").order("created_at", { ascending: false }).limit(300);
  const setUp = !eventsRes.error;
  const events = (eventsRes.data ?? []) as SecurityEventRow[];

  // Every outside (Broker/Carrier) login: which carrier, whether it's on, and when/where it last signed in.
  const { data: profiles } = await admin.from("profiles").select("id, email, broker_id").eq("role", "broker_carrier").order("email");
  const brokerIds = [...new Set((profiles ?? []).map((p) => p.broker_id as string | null).filter(Boolean) as string[])];
  const { data: brokers } = brokerIds.length > 0 ? await admin.from("brokers").select("id, name").in("id", brokerIds) : { data: [] };
  const brokerName = new Map((brokers ?? []).map((b) => [b.id as string, b.name as string]));

  const logins: CarrierLogin[] = await Promise.all(
    (profiles ?? []).map(async (p) => {
      const last = events.find((e) => e.kind === "login" && e.user_id === p.id) ?? null;
      let banned = false;
      try {
        const { data } = await admin.auth.admin.getUserById(p.id as string);
        const until = (data?.user as { banned_until?: string | null } | null)?.banned_until;
        banned = stillBanned(until);
      } catch {
        // unknown - the switch below still works off our own list
      }
      return {
        id: p.id as string,
        email: (p.email as string | null) ?? "(no email)",
        carrier: p.broker_id ? (brokerName.get(p.broker_id as string) ?? "Carrier") : "(not linked to a carrier)",
        disabled: state.disabledUserIds.includes(p.id as string) || banned,
        lastLoginAt: last?.created_at ?? null,
        lastIp: last?.ip ?? null,
        lastCountry: last?.country ?? null,
      };
    }),
  );

  return <SecurityClient state={state} logins={logins} events={events} setUp={setUp} />;
}
