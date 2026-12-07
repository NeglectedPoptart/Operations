import { createClient } from "@/lib/supabase/server";
import type { Lane } from "@/lib/types";
import LanesClient from "./LanesClient";

export const dynamic = "force-dynamic";

export default async function LanesPage() {
  const supabase = await createClient();
  const { data, error } = await supabase.from("lanes").select("*");
  if (error) return <p className="text-red-600">Failed to load lanes: {error.message}</p>;
  return <LanesClient initialLanes={(data ?? []) as Lane[]} />;
}
