/* ---------- boot: decide between the live backend and local demo mode ---------- */
import { S } from './store.js';
import { api, API_ENABLED, Auth, State, ApiError, setWorkspace } from './api.js';
import { applyState, startPolling, stopSync } from './sync.js';
import { toast } from '../ui/toast.js';

/* An invite for an existing account is accepted after that person signs in (see handleEmailLinks).
   The token waits in sessionStorage (this tab only) until then. */
const INVITE_KEY = 'gr8r_pending_invite';
export function rememberInvite(token) {
  try {
    sessionStorage.setItem(INVITE_KEY, token);
  } catch {
    /* storage blocked: the person can open the link again after signing in */
  }
}
async function acceptPendingInvite() {
  let token = null;
  try {
    token = sessionStorage.getItem(INVITE_KEY);
  } catch {
    return false;
  }
  if (!token) return false;
  try {
    const r = await Auth.acceptInvite(token);
    sessionStorage.removeItem(INVITE_KEY);
    if (r.workspaces?.[0]) setWorkspace(r.workspaces[0]);
    setTimeout(() => toast('You’ve joined the workspace'), 900);
    return true;
  } catch (e) {
    // signed in as a different account: keep the invite for when they switch; otherwise drop it
    if (e.code !== 'sign_in_required') sessionStorage.removeItem(INVITE_KEY);
    setTimeout(() => toast(e.message, { kind: e.code === 'sign_in_required' ? 'info' : 'err', ms: 9000 }), 900);
    return false;
  }
}

/**
 * Returns one of:
 *  'local'        — no backend configured/reachable: run on seed data + localStorage (original behaviour)
 *  'signed-out'   — backend is up, no valid session
 *  'no-workspace' — signed in but not a member of any workspace yet (continue onboarding)
 *  'mfa-required' — the workspace requires 2FA and the user hasn't set it up
 *  'ready'        — S.data now holds the server state
 */
export async function boot() {
  if (!API_ENABLED) return 'local';
  let me;
  try {
    me = await Auth.me();
  } catch (e) {
    if (e instanceof ApiError && e.status === 401) {
      api.online = false;
      return 'signed-out';
    }
    console.warn('[gr8r] backend unreachable — running in local demo mode', e);
    return 'local';
  }
  if (await acceptPendingInvite()) me = await Auth.me();
  S.me = me.user;
  const ws = me.workspaces || [];
  if (!ws.length) {
    api.online = false;
    return 'no-workspace';
  }
  const hint = document.cookie.match(/(?:^|; )gr8r_ws_hint=([^;]+)/)?.[1];
  if (hint && ws.some(w => w.id === hint)) {
    setWorkspace(hint);
    document.cookie = 'gr8r_ws_hint=; Max-Age=0; path=/';
  }
  if (!ws.some(w => w.id === api.workspaceId)) setWorkspace(ws[0].id);
  let state;
  try {
    state = await State.load();
  } catch (e) {
    if (e instanceof ApiError && e.code === 'mfa_enrollment_required') return 'mfa-required';
    throw e;
  }
  setWorkspace(state.workspaceId);
  applyState(state, true);
  api.online = true;
  startPolling();
  return 'ready';
}

export function shutdown() {
  stopSync();
  api.online = false;
  S.me = null;
}
