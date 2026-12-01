/* ---------- toasts ---------- */
import { $ } from '../core/utils.js';
import { S, save } from '../core/store.js';
import { render } from '../shell/render.js';

/**
 * toast(message, { kind, description, action, onAction, ms, id }) → id
 *   kind: 'ok' (default) | 'err' | 'info' | 'warn' | 'loading' | 'plain'
 *   action + onAction: a button such as "Undo" or "Try again"
 *   id: pass the id of an earlier toast to update it in place (e.g. loading → ok)
 * Rendered by Sonner (ui/toaster.js), loaded on the first toast or right after start-up.
 */
let sonner = null;
let loading = null;
const queue = [];
let seq = 0;

function load() {
  if (sonner || loading) return loading;
  const host = $('#toasts');
  if (!host) return null;
  loading = import('./toaster.js')
    .then(m => {
      sonner = m.mount(host);
      queue.splice(0).forEach(([msg, opt]) => show(msg, opt));
    })
    .catch(e => {
      loading = null;
      console.error('toasts unavailable', e);
    });
  return loading;
}

function show(msg, opt) {
  const data = {
    id: opt.id,
    description: opt.description,
    duration: opt.kind === 'loading' ? Infinity : opt.ms || (opt.action ? 6000 : 4200),
    ...(opt.action ? { action: { label: opt.action, onClick: () => opt.onAction?.() } } : {}),
  };
  const fn = { err: sonner.error, info: sonner.info, warn: sonner.warning, loading: sonner.loading, plain: sonner }[opt.kind] ?? sonner.success;
  fn(String(msg), data);
}

export function toast(msg, opt = {}) {
  const o = { ...opt, id: opt.id ?? `t${++seq}` };
  if (sonner) show(msg, o);
  else {
    queue.push([msg, o]);
    load();
  }
  return o.id;
}
toast.dismiss = id => sonner?.dismiss(id);
/** Warm the toaster once the app is idle, so the first toast appears instantly. */
export function preloadToasts() {
  const go = () => load();
  if ('requestIdleCallback' in window) requestIdleCallback(go, { timeout: 3000 });
  else setTimeout(go, 1500);
}
/* guarded mutation: simulates offline failures for the "Failed to save" state */
export function mutate(fn, label) {
  if (S.ui.offline) {
    toast("Your changes couldn't be saved. You're offline.", { kind: 'err', action: 'Try again', onAction: () => mutate(fn, label) });
    return false;
  }
  fn();
  save();
  render();
  return true;
}
