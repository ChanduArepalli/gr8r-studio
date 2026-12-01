import { sql } from "@/lib/db";
import { route } from "@/lib/http";
import { branding } from "@/lib/platform";

export const dynamic = "force-dynamic";

/** Web app manifest for "Install as app": name, colour and icon follow the branding (no authentication). */
export const GET = route(async () => {
  const b = await branding();
  const icon = await sql()<{ mimeType: string; sha256: string }[]>`SELECT mime_type, sha256 FROM platform_assets WHERE name = 'icon'`
    .then((r) => r[0])
    .catch(() => undefined);
  const name = b.productName || "Avengers Portal";
  const color = /^#[0-9a-f]{6}$/i.test(b.primaryColor ?? "") ? b.primaryColor : "#4F46E5";
  const icons = [
    // uploaded icon, or the monogram generated from the product name and colour
    icon
      ? { src: `/api/branding/asset/icon?v=${icon.sha256.slice(0, 12)}`, sizes: icon.mimeType === "image/svg+xml" ? "any" : "512x512", type: icon.mimeType, purpose: "any" }
      : { src: `/api/branding/asset/icon?v=${encodeURIComponent(name + color)}`, sizes: "any", type: "image/svg+xml", purpose: "any" },
    { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
    { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
    { src: "/icons/maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
  ];
  const manifest = {
    id: "/",
    name,
    short_name: name.length > 15 ? name.split(/\s+/)[0] : name,
    description: b.tagline,
    start_url: "/",
    scope: "/",
    display: "standalone",
    background_color: "#ffffff",
    theme_color: color,
    icons,
    shortcuts: [
      { name: "My Tasks", url: "/#mytasks", icons: [{ src: "/icons/icon-192.png", sizes: "192x192" }] },
      { name: "Inbox", url: "/#inbox", icons: [{ src: "/icons/icon-192.png", sizes: "192x192" }] },
    ],
  };
  return new Response(JSON.stringify(manifest), {
    headers: { "content-type": "application/manifest+json; charset=utf-8", "cache-control": "public, max-age=300" },
  });
});
