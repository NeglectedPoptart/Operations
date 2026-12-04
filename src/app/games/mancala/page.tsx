import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { canPlayGames } from "@/lib/roles";
import MancalaClient from "./MancalaClient";

export const dynamic = "force-dynamic";

export default async function MancalaPage() {
  // Only the people on the games list (see GAMES_EMAILS in roles.ts) - the middleware already turns everyone else away.
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!canPlayGames(user?.email ?? null)) redirect("/");
  return <MancalaClient />;
}
