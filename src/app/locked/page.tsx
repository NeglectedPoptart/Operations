import { getSecurityState } from "@/lib/security/lockdown";
import { createClient } from "@/lib/supabase/server";
import { redirect } from "next/navigation";

export const dynamic = "force-dynamic";

async function signOut() {
  "use server";
  const supabase = await createClient();
  await supabase.auth.signOut();
  redirect("/login");
}

export default async function LockedPage() {
  const state = await getSecurityState();
  return (
    <div className="mx-auto flex min-h-[60vh] max-w-md flex-col items-center justify-center gap-4 text-center">
      <div className="text-5xl">🔒</div>
      <h1 className="text-2xl font-bold">HOPS is temporarily unavailable</h1>
      <p className="text-sm text-black/70 dark:text-white/70">
        {state.message || "Access has been switched off for now. Please contact Harvest Best if you need to get in."}
      </p>
      <form action={signOut}>
        <button type="submit" className="rounded-md border border-black/20 px-4 py-2 text-sm font-medium hover:bg-black/5 dark:border-white/20 dark:hover:bg-white/10">
          Sign out
        </button>
      </form>
    </div>
  );
}
