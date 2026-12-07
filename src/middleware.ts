import { type NextFetchEvent, type NextRequest } from "next/server";
import { updateSession } from "@/lib/supabase/middleware";

export async function middleware(request: NextRequest, event: NextFetchEvent) {
  // Security logging runs after the response is on its way (it must not slow a page down).
  return updateSession(request, (work) => event.waitUntil(work));
}

// api/agents/tick is called by the scheduler with no session (it checks
// its own secret), so it must skip the login redirect. api/carrier-rates is the
// "I've submitted my rates" page a carrier opens from the weekly rate email - it
// is protected by a signed token in the link instead. api/signature is the Outlook email-signature add-in (it can't
// carry a login; it only answers for company addresses). api/mail (open and click tracking, Resend's bounce webhook) and unsubscribe are opened by people receiving a campaign email, who have no login.
export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|manifest.json|icons/|logo-hbi-2025|api/agents/tick|api/carrier-rates|api/signature|api/mail|unsubscribe|promos/).*)"],
  runtime: "nodejs",
};
