/* ---------- API client (Next.js backend) ----------
   Same-origin by default (nginx proxies /api in Docker; Vite proxies it in dev).
   Set VITE_API_URL to talk to an API on another origin, or VITE_API=off to run fully offline. */

export const API_BASE = (import.meta.env.VITE_API_URL || '').replace(/\/$/, '');
export const API_ENABLED = import.meta.env.VITE_API !== 'off';

const WS_KEY = 'gr8r.ws';
export const api = {
  workspaceId: (() => {
    try {
      return localStorage.getItem(WS_KEY) || null;
    } catch {
      return null;
    }
  })(),
  /** true once the backend answered; false means the app runs on local seed data */
  online: false,
};

export function setWorkspace(id) {
  api.workspaceId = id || null;
  try {
    if (id) localStorage.setItem(WS_KEY, id);
    else localStorage.removeItem(WS_KEY);
  } catch {
    /* storage blocked */
  }
}

export class ApiError extends Error {
  constructor(status, code, message, details) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

async function request(method, path, body, { raw = false, signal } = {}) {
  const headers = {};
  if (api.workspaceId) headers['x-workspace-id'] = api.workspaceId;
  let payload;
  if (body instanceof FormData) payload = body;
  else if (body !== undefined) {
    headers['content-type'] = 'application/json';
    payload = JSON.stringify(body);
  }
  let res;
  try {
    res = await fetch(API_BASE + path, { method, headers, body: payload, credentials: 'include', signal });
  } catch (e) {
    if (e?.name === 'AbortError') throw e;
    throw new ApiError(0, 'network', "Can't reach the server. Check your connection.");
  }
  if (raw) return res;
  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }
  if (!res.ok) {
    const err = data?.error || {};
    const msg = err.code === 'validation_failed' && err.details?.[0] ? err.details[0].message : err.message;
    throw new ApiError(res.status, err.code || 'http_' + res.status, msg || `Request failed (${res.status})`, err.details);
  }
  return data;
}

export const http = {
  get: (p, o) => request('GET', p, undefined, o),
  post: (p, b, o) => request('POST', p, b ?? {}, o),
  patch: (p, b, o) => request('PATCH', p, b, o),
  del: (p, o) => request('DELETE', p, undefined, o),
};

/* ---------- endpoints used by the SPA ---------- */
export const Auth = {
  me: () => http.get('/api/auth/me'),
  login: (email, password) => http.post('/api/auth/login', { email, password }),
  register: (name, email, password) => http.post('/api/auth/register', { name, email, password }),
  logout: () => http.post('/api/auth/logout'),
  verify: token => http.post('/api/auth/verify', { token }),
  resendVerify: () => http.post('/api/auth/verify/resend'),
  forgot: email => http.post('/api/auth/forgot', { email }),
  reset: (token, password) => http.post('/api/auth/reset', { token, password }),
  acceptInvite: (token, password, name) => http.post('/api/auth/accept-invite', { token, password, name }),
  changePassword: (current, next) => http.post('/api/auth/password', { current, next }),
  signOutOthers: () => http.del('/api/auth/sessions'),
  verifyMfa: (mfaToken, code) =>
    http.post('/api/auth/2fa/verify', /^\d{6}$/.test(code.replace(/\s/g, '')) ? { mfaToken, code } : { mfaToken, recoveryCode: code }),
  ssoLookup: email => http.get('/api/auth/sso/lookup?email=' + encodeURIComponent(email)),
  ssoStart: (email, returnTo = '/#home') =>
    location.assign(`${API_BASE}/api/auth/sso/start?email=${encodeURIComponent(email)}&returnTo=${encodeURIComponent(returnTo)}`),
};

export const ADMIN_URL = (tab = '') => `${API_BASE}/admin${tab ? '?tab=' + tab : ''}`;

export const Workspaces = {
  list: () => http.get('/api/workspaces'),
  create: (name, url, c) => http.post('/api/workspaces', { name, url, c }),
};

export const State = {
  load: () => http.get('/api/state'),
  sync: ops => http.post('/api/state/sync', { ops }),
};

/** Uploads one file with progress. Resolves with the stored file record. */
export function uploadFile(file, { id, project, task, onProgress } = {}) {
  return new Promise((resolve, reject) => {
    const fd = new FormData();
    fd.append('file', file);
    if (id) fd.append('id', id);
    if (project) fd.append('project', project);
    if (task) fd.append('task', task);
    fd.append('log', '0');
    const xhr = new XMLHttpRequest();
    xhr.open('POST', API_BASE + '/api/files');
    xhr.withCredentials = true;
    if (api.workspaceId) xhr.setRequestHeader('x-workspace-id', api.workspaceId);
    xhr.upload.onprogress = e => e.lengthComputable && onProgress?.(Math.round((e.loaded / e.total) * 100));
    xhr.onload = () => {
      let data = null;
      try {
        data = JSON.parse(xhr.responseText);
      } catch {
        /* ignore */
      }
      if (xhr.status >= 200 && xhr.status < 300) resolve(data.files[0]);
      else reject(new ApiError(xhr.status, data?.error?.code || 'upload_failed', data?.error?.message || 'Upload failed'));
    };
    xhr.onerror = () => reject(new ApiError(0, 'network', "Upload failed — can't reach the server."));
    xhr.send(fd);
  });
}

export const fileUrl = f => (f?.url ? API_BASE + f.url : null);

/** Reads `#route?token=...` style params the API puts in emailed links. */
export function hashParam(name) {
  const q = (location.hash.split('?')[1] || '').split('&').map(kv => kv.split('='));
  const hit = q.find(([k]) => k === name);
  return hit ? decodeURIComponent(hit[1] || '') : null;
}
