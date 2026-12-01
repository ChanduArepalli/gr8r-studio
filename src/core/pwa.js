/* ---------- install as a desktop / home-screen app (PWA) ----------
   Chrome, Edge and other Chromium browsers fire `beforeinstallprompt`; we keep it and show an
   "Install app" button. Safari has no prompt, so we show the menu steps instead. */

let deferred = null;
let onChange = () => {};

const ua = () => navigator.userAgent || '';
const isIOS = () => /iPad|iPhone|iPod/.test(ua()) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const isSafari = () => /Safari\//.test(ua()) && !/Chrome|Chromium|CriOS|FxiOS|Edg\//.test(ua());
const isFirefox = () => /Firefox\//.test(ua());

/** True when running as the installed app (its own window). */
export const isInstalled = () =>
  matchMedia('(display-mode: standalone)').matches || matchMedia('(display-mode: window-controls-overlay)').matches || navigator.standalone === true;

/**
 * Where install stands in this browser:
 *  installed   — already running as the app
 *  available   — one-click install (Chromium)
 *  ios         — Share → Add to Home Screen
 *  safari      — macOS Safari: File → Add to Dock
 *  firefox     — Firefox desktop has no install; use Chrome, Edge or Safari
 *  unavailable — supported browser, but not offered right now (e.g. already installed, or not HTTPS)
 */
export function installState() {
  if (isInstalled()) return 'installed';
  if (deferred) return 'available';
  if (isIOS()) return 'ios';
  if (isSafari()) return 'safari';
  if (isFirefox()) return 'firefox';
  return 'unavailable';
}

/** Shows the browser's install dialog. Resolves to true if the user accepted. */
export async function installApp() {
  if (!deferred) return false;
  const e = deferred;
  deferred = null;
  e.prompt();
  const { outcome } = await e.userChoice.catch(() => ({ outcome: 'dismissed' }));
  onChange();
  return outcome === 'accepted';
}

/** Registers the service worker and listens for install events. `changed` re-renders the UI. */
export function initPwa(changed) {
  onChange = changed || onChange;
  addEventListener('beforeinstallprompt', e => {
    e.preventDefault();
    deferred = e;
    onChange();
  });
  addEventListener('appinstalled', () => {
    deferred = null;
    onChange();
  });
  matchMedia('(display-mode: standalone)').addEventListener?.('change', () => onChange());
  if (import.meta.env.PROD && 'serviceWorker' in navigator && isSecureContext) {
    addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(() => {}));
  }
}
