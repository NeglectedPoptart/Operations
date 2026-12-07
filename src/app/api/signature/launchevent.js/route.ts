import { addinBase, buildLaunchEventJs } from "@/lib/signature/addin";

export const dynamic = "force-dynamic";

export function GET() {
  return new Response(buildLaunchEventJs(addinBase()), {
    headers: { "Content-Type": "application/javascript; charset=utf-8", "Access-Control-Allow-Origin": "*", "Cache-Control": "public, max-age=300" },
  });
}
