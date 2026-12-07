import { addinBase, buildCommandsHtml } from "@/lib/signature/addin";

export const dynamic = "force-dynamic";

export function GET() {
  return new Response(buildCommandsHtml(addinBase()), {
    headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "public, max-age=300" },
  });
}
