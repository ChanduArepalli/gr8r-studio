import { sql } from "@/lib/db";
import { json, route } from "@/lib/http";
import { branding, platform } from "@/lib/platform";

export const dynamic = "force-dynamic";

/** Public branding for the SPA, the admin console and sign-in pages (no authentication). */
export const GET = route(async () => {
  const b = await branding();
  const p = await platform();
  const assets = await sql()<{ name: string; sha256: string }[]>`SELECT name, sha256 FROM platform_assets`.catch(() => []);
  const v = (n: string) => assets.find((a) => a.name === n)?.sha256.slice(0, 12) ?? `d${p.versions.branding}`;
  return json(
    {
      ...b,
      appUrl: (process.env.APP_URL ?? "").replace(/\/$/, ""),
      logoUrl: `/api/branding/asset/logo?v=${v("logo")}`,
      logoDarkUrl: `/api/branding/asset/logo_dark?v=${v(assets.some((a) => a.name === "logo_dark") ? "logo_dark" : "logo")}`,
      iconUrl: `/api/branding/asset/icon?v=${v("icon")}`,
      faviconUrl: `/api/branding/asset/favicon?v=${v("favicon")}`,
      customLogo: assets.some((a) => a.name === "logo"),
      maintenanceBanner: p.settings.general.maintenanceBanner,
    },
    { headers: { "cache-control": "public, max-age=30" } },
  );
});
