/* ---------- boot: decide between the live backend and local demo mode ---------- */
import { S } from './store.js';
import { api, API_ENABLED, Auth, State, ApiError, setWorkspace } from './api.js';
import { applyState, startPolling, stopSync } from './sync.js';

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
