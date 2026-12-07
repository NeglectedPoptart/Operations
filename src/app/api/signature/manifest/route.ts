import { addinBase, buildManifest } from "@/lib/signature/addin";

export const dynamic = "force-dynamic";

// The file an admin uploads once in the Microsoft 365 admin center (Settings > Integrated apps > Upload custom apps).
export function GET() {
  return new Response(buildManifest(addinBase()), {
    headers: { "Content-Type": "application/xml; charset=utf-8", "Content-Disposition": 'attachment; filename="hbi-signature-manifest.xml"', "Cache-Control": "no-store" },
  });
}
