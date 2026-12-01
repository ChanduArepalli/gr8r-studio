/* ---------- branding ----------
   Company name, product name, logos, colour and copyright are controlled by the platform
   super admin (Admin console → Platform → Branding) and served by GET /api/branding.
   These defaults are used before the API answers and in offline demo mode. */
import { API_BASE, API_ENABLED } from './api.js';

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

export const BRAND = {
  companyName: 'Avengers',
  productName: 'Avengers Portal',
  tagline: 'A calm, structured project management workspace.',
  copyright: `© ${new Date().getFullYear()} Avengers. All rights reserved.`,
  primaryColor: '#4F46E5',
  supportEmail: '',
  websiteUrl: '',
  termsUrl: '',
  privacyUrl: '',
  logoUrl: null, // null → generated wordmark below
  logoDarkUrl: null,
  iconUrl: null,
  faviconUrl: null,
  customLogo: false,
  maintenanceBanner: '',
  loaded: false,
};

/** Host shown in workspace URLs, e.g. "portal.avengers.com/". */
export const appHost = () => location.host + '/';

/* generated artwork, matching the server's defaults */
const initial = () => esc((BRAND.productName.trim()[0] || 'A').toUpperCase());
function markSvg(px) {
  return `<svg width="${px}" height="${px}" viewBox="0 0 64 64" role="img" aria-label="${esc(BRAND.productName)}"><rect width="64" height="64" rx="14" fill="${esc(BRAND.primaryColor)}"/><text x="32" y="44" text-anchor="middle" font-family="inherit" font-size="36" font-weight="700" fill="#fff">${initial()}</text></svg>`;
}

/** Product logo (wordmark). Uploaded image when set, otherwise monogram + product name in the theme's text colour. */
export function brandLogo(h = 22) {
  if (BRAND.customLogo && BRAND.logoUrl) {
    const dark = BRAND.logoDarkUrl
      ? `<img class="logo logo-dark" src="${esc(API_BASE + BRAND.logoDarkUrl)}" alt="" height="${h}" style="height:${h}px;display:none">`
      : '';
    return `<img class="logo logo-light" src="${esc(API_BASE + BRAND.logoUrl)}" alt="${esc(BRAND.productName)}" height="${h}" style="height:${h}px;width:auto">${dark}`;
  }
  return `<span class="logo" role="img" aria-label="${esc(BRAND.productName)}" style="display:inline-flex;align-items:center;gap:${Math.round(h / 3)}px;height:${h}px">${markSvg(h)}<span style="font-weight:650;font-size:${Math.round(h * 0.72)}px;letter-spacing:-.01em;white-space:nowrap">${esc(BRAND.productName)}</span></span>`;
}

/** Square brand mark (app icon). */
export function brandMark(px = 22) {
  if (BRAND.iconUrl && BRAND.loaded)
    return `<img src="${esc(API_BASE + BRAND.iconUrl)}" alt="${esc(BRAND.productName)}" width="${px}" height="${px}" style="border-radius:${Math.round(px / 4)}px">`;
  return markSvg(px);
}

/** Footer line: copyright + optional legal links. */
export function brandFooter() {
  const links = [
    BRAND.termsUrl && `<a href="${esc(BRAND.termsUrl)}" target="_blank" rel="noopener" class="faint">Terms</a>`,
    BRAND.privacyUrl && `<a href="${esc(BRAND.privacyUrl)}" target="_blank" rel="noopener" class="faint">Privacy</a>`,
    BRAND.supportEmail && `<a href="mailto:${esc(BRAND.supportEmail)}" class="faint">${esc(BRAND.supportEmail)}</a>`,
  ].filter(Boolean);
  return `<span class="faint">${esc(BRAND.copyright)}${links.length ? ' · ' + links.join(' · ') : ''}</span>`;
}

function applyChrome() {
  document.title = BRAND.productName;
  const meta = document.querySelector('meta[name="description"]');
  if (meta) meta.setAttribute('content', `${BRAND.productName} — ${BRAND.tagline}`);
  if (BRAND.faviconUrl) {
    let link = document.querySelector('link[rel="icon"]');
    if (!link) {
      link = document.createElement('link');
      link.rel = 'icon';
      document.head.appendChild(link);
    }
    link.removeAttribute('type');
    link.href = API_BASE + BRAND.faviconUrl;
  }
  document.documentElement.style.setProperty('--brand', BRAND.primaryColor);
  // installed-app name, colour and icon follow the branding (same-origin API only: a manifest's
  // start_url must be on the app's own origin)
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', BRAND.primaryColor);
  document.querySelector('meta[name="apple-mobile-web-app-title"]')?.setAttribute('content', BRAND.productName);
  if (API_ENABLED && !API_BASE && BRAND.loaded) {
    const m = document.querySelector('link[rel="manifest"]');
    if (m && m.getAttribute('href') !== '/api/branding/manifest') m.setAttribute('href', '/api/branding/manifest');
  }
  let bar = document.getElementById('brand-banner');
  if (BRAND.maintenanceBanner) {
    if (!bar) {
      bar = document.createElement('div');
      bar.id = 'brand-banner';
      bar.setAttribute('role', 'status');
      bar.style.cssText = `position:fixed;top:0;left:0;right:0;z-index:9998;padding:6px 12px;text-align:center;font-size:13px;color:#fff;background:${BRAND.primaryColor}`;
      document.body.prepend(bar);
    }
    bar.textContent = BRAND.maintenanceBanner;
  } else bar?.remove();
}

/** Loads branding from the API (never blocks start-up for more than ~1.5 s). */
export async function loadBranding() {
  applyChrome();
  if (!API_ENABLED) return BRAND;
  try {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), 1500);
    const res = await fetch(API_BASE + '/api/branding', { credentials: 'include', signal: ctl.signal });
    clearTimeout(t);
    if (res.ok) Object.assign(BRAND, await res.json(), { loaded: true });
  } catch {
    /* offline: keep defaults */
  }
  applyChrome();
  return BRAND;
}
