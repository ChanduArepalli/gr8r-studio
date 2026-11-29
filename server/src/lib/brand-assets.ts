/** Default brand artwork generated from the branding settings (used until a super admin uploads files). */
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

export function monogram(name: string, color: string, size = 64) {
  const ch = esc((name.trim()[0] ?? "A").toUpperCase());
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 64 64" role="img" aria-label="${esc(name)}">
<rect width="64" height="64" rx="14" fill="${color}"/>
<text x="32" y="44" text-anchor="middle" font-family="ui-sans-serif,system-ui,-apple-system,Segoe UI,Helvetica,Arial,sans-serif" font-size="36" font-weight="700" fill="#fff">${ch}</text></svg>`;
}

export function wordmark(name: string, color: string, textColor = "#1d1c1a") {
  const w = Math.round(48 + name.length * 13.5);
  const ch = esc((name.trim()[0] ?? "A").toUpperCase());
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="40" viewBox="0 0 ${w} 40" role="img" aria-label="${esc(name)}">
<rect width="40" height="40" rx="10" fill="${color}"/>
<text x="20" y="28" text-anchor="middle" font-family="ui-sans-serif,system-ui,-apple-system,Segoe UI,Helvetica,Arial,sans-serif" font-size="22" font-weight="700" fill="#fff">${ch}</text>
<text x="50" y="27" font-family="ui-sans-serif,system-ui,-apple-system,Segoe UI,Helvetica,Arial,sans-serif" font-size="20" font-weight="650" fill="${textColor}">${esc(name)}</text></svg>`;
}

export const ASSET_TYPES = ["image/png", "image/jpeg", "image/svg+xml", "image/webp", "image/x-icon", "image/vnd.microsoft.icon"] as const;

/** Rejects SVGs that could run script when opened directly. */
export function safeSvg(text: string) {
  return !/<script|on[a-z]+\s*=|javascript:|<foreignObject|<iframe|<embed|<object/i.test(text);
}
