/* ---------- server sync ----------
   The UI keeps mutating S.data exactly as before. After every save() we diff S.data against the
   last state the server confirmed and send only the changed records to POST /api/state/sync.
   If the server rejects anything (permissions, validation), we reload /api/state so the UI always
   converges on what is actually stored. A light poll picks up teammates' changes. */
import { S, hooks, DEFAULT_PREFS, normalizeTree } from './store.js';
import { api, API_BASE, State, ApiError } from './api.js';

const COLLS = [
  'labels',
  'statuses',
  'assigners',
  'teams',
  'members',
  'projects',
  'tasks',
  'files',
  'comments',
  'events',
  'savedViews',
  'activity',
  'notifs',
  'sessions',
];
const SCALARS = {
  ws: d => d.ws && { name: d.ws.name, url: d.ws.url, c: d.ws.c, brand: !!d.ws.brand },
  plan: d => d.plan,
  projOrder: d => d.projOrder,
  recentSearches: d => d.recentSearches,
  notifPrefs: d => d.notifPrefs,
};
/* volatile or server-derived fields that must not trigger writes */
const IGNORE = { members: ['last'], projects: ['last', 'stats'], tasks: ['updated'] };
/* collections where the client may only do some operations */
const ONLY_NEW = new Set(['activity']); // append-only
const ONLY_DEL = new Set(['sessions']); // revoke

let ui = { render: () => {}, toast: () => {} };
let snap = null; // { colls: {name: Map(id -> json)}, scalars: {name: json}, prefs: json }
let timer = null;
let inflight = null;
let dirty = false;
let failures = 0;
let lastStateJson = '';

export function configureSync(deps) {
  ui = { ...ui, ...deps };
}

const strip = (c, o) => {
  const ig = IGNORE[c];
  if (!ig) return JSON.stringify(o);
  const x = { ...o };
  ig.forEach(k => delete x[k]);
  return JSON.stringify(x);
};
const prefsJson = () => JSON.stringify(S.prefs);

function takeSnapshot() {
  const d = S.data;
  const colls = {};
  for (const c of COLLS) colls[c] = new Map((d[c] || []).map(o => [o.id, strip(c, o)]));
  const scalars = {};
  for (const [k, f] of Object.entries(SCALARS)) scalars[k] = JSON.stringify(f(d) ?? null);
  return { colls, scalars, prefs: prefsJson(), tfa: !!d.tfa };
}

function computeOps() {
  const d = S.data;
  const ops = [];
  // Two-factor auth is never toggled by a data write: it needs enrollment with an authenticator app.
  if (snap.tfa !== undefined && !!d.tfa !== snap.tfa) {
    d.tfa = snap.tfa;
    setTimeout(() => ui.openSecurity?.(), 0);
  }
  const next = takeSnapshot();
  for (const c of COLLS) {
    const before = snap.colls[c];
    const now = next.colls[c];
    if (!ONLY_DEL.has(c))
      for (const o of d[c] || []) {
        const j = now.get(o.id);
        if (before.get(o.id) === j) continue;
        if (ONLY_NEW.has(c) && before.has(o.id)) continue;
        ops.push({ op: 'put', c, id: o.id, v: c === 'notifs' ? { id: o.id, read: !!o.read } : o });
      }
    if (!ONLY_NEW.has(c)) for (const id of before.keys()) if (!now.has(id)) ops.push({ op: 'del', c, id });
  }
  for (const k of Object.keys(SCALARS))
    if (next.scalars[k] !== snap.scalars[k] && next.scalars[k] !== 'null') ops.push({ op: 'set', c: k, v: JSON.parse(next.scalars[k]) });
  if (next.prefs !== snap.prefs) ops.push({ op: 'set', c: 'prefs', v: S.prefs });
  return { ops, next };
}

export function hasPendingChanges() {
  return !!(snap && (inflight || timer || computeOps().ops.length));
}

/** Called after every save(). Debounced so rapid edits (typing, drag) go out as one batch. */
function schedule() {
  if (!api.online || !snap) return;
  clearTimeout(timer);
  timer = setTimeout(flush, 400);
}

export async function flush() {
  timer = null;
  if (!api.online || !snap) return;
  if (inflight) {
    dirty = true;
    return inflight;
  }
  const { ops, next } = computeOps();
  if (!ops.length) return;
  inflight = (async () => {
    try {
      const res = await State.sync(ops);
      snap = next;
      failures = 0;
      if (S.ui.syncError) {
        S.ui.syncError = null;
        ui.toast('Back online — changes saved', { kind: 'ok' });
      }
      if (res.invites?.length) ui.invites ? ui.invites(res.invites) : res.invites.forEach(i => ui.toast(`Invitation sent to ${i.email}`));
      if (res.rejected?.length) {
        const r = res.rejected[0];
        ui.toast(r.code === 'forbidden' || r.code === 'not_found' ? r.message : `Couldn't save: ${r.message}`, { kind: 'err' });
        await reload(true);
      }
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) {
        handleSignedOut();
        return;
      }
      failures++;
      if (!S.ui.syncError) {
        S.ui.syncError = e.message;
        ui.toast(e.status === 0 ? 'Offline — your changes will sync when you reconnect' : `Sync failed: ${e.message}`, { kind: 'err' });
      }
      clearTimeout(timer);
      timer = setTimeout(flush, Math.min(30_000, 1000 * 2 ** failures));
    } finally {
      inflight = null;
      if (dirty) {
        dirty = false;
        schedule();
      }
    }
  })();
  return inflight;
}

/** Replaces S.data with the server state. Returns false if the response was identical. */
export function applyState(state, force = false) {
  const json = JSON.stringify(state.data);
  const changed = force || json !== lastStateJson;
  lastStateJson = json;
  if (state.workspaceId) api.workspaceId = state.workspaceId;
  S.role = state.role;
  if (changed) S.data = normalizeTree(state.data);
  if (state.prefs) Object.assign(S.prefs, DEFAULT_PREFS, state.prefs);
  snap = takeSnapshot();
  return changed;
}

export async function reload(force = false) {
  const st = await State.load();
  if (applyState(st, force)) ui.render();
}

function handleSignedOut() {
  stopRealtime();
  api.online = false;
  snap = null;
  S.ui.auth = 'login';
  ui.toast('Your session ended — please sign in again', { kind: 'err' });
  ui.render();
}

export function stopSync() {
  stopRealtime();
  clearTimeout(timer);
  timer = null;
  snap = null;
  lastStateJson = '';
}

/* ---------- real-time: Server-Sent Events, with polling as the fallback ---------- */
let es = null;
let stale = false;
const busy = () => S.ui.modals?.length || S.ui.editCell || S.ui.composer || document.activeElement?.matches?.('input,textarea,[contenteditable]');

export function startRealtime() {
  stopRealtime();
  if (typeof EventSource === 'undefined' || !api.online) return;
  const url = `${API_BASE}/api/realtime${api.workspaceId ? `?workspace=${encodeURIComponent(api.workspaceId)}` : ''}`;
  es = new EventSource(url, { withCredentials: true });
  es.addEventListener('change', e => {
    let sig;
    try {
      sig = JSON.parse(e.data);
    } catch {
      return;
    }
    const mySession = (S.data.sessions || []).find(x => x.cur)?.id;
    if (sig.sid && sig.sid === mySession) return; // our own write echoing back
    stale = true;
    refreshIfIdle();
  });
  es.addEventListener('end', () => stopRealtime());
  es.onerror = () => {
    /* EventSource reconnects on its own; polling covers the gap */
  };
}
export function stopRealtime() {
  es?.close();
  es = null;
}
function refreshIfIdle() {
  if (!stale || !api.online || S.ui.auth || hasPendingChanges() || busy()) return;
  stale = false;
  reload().catch(() => (stale = true));
}

/* pick up teammates' changes: on focus and periodically while visible, unless we have unsent edits */
let pollT;
let idleT;
export function startPolling() {
  clearInterval(pollT);
  clearInterval(idleT);
  startRealtime();
  idleT = setInterval(refreshIfIdle, 2000); // applies deferred real-time refreshes once the user is idle
  const tick = () => {
    if (!api.online || document.hidden || S.ui.auth || hasPendingChanges()) return;
    if (busy()) return;
    reload().catch(() => {});
  };
  pollT = setInterval(() => (es && es.readyState === 1 ? null : tick()), 30_000);
  window.addEventListener('focus', tick);
  window.addEventListener('beforeunload', e => {
    if (api.online && hasPendingChanges()) {
      flush();
      e.preventDefault();
    }
  });
}

hooks.afterSave = schedule;
