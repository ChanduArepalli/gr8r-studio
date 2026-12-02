/* ---------- server-backed versions of the auth, workspace and upload actions ----------
   The original handlers in actions.js stay intact and are still used in local demo mode
   (VITE_API=off or no backend reachable). These wrappers take over when the API is enabled. */
import { S, D, task, save, logAct, hooks } from '../core/store.js';
import { $ } from '../core/utils.js';
import { render, go } from '../shell/render.js';
import { toast } from '../ui/toast.js';
import { A, enterApp, EMAIL_RE, startResend } from './actions.js';
import { api, API_ENABLED, Auth, Workspaces, ApiError, setWorkspace, uploadFile, hashParam, ADMIN_URL } from '../core/api.js';
import { boot, rememberInvite, shutdown } from '../core/boot.js';
import { reload, flush } from '../core/sync.js';

const local = {
  doLogin: A.doLogin,
  doSignup: A.doSignup,
  socialAuth: A.socialAuth,
  resend: A.resend,
  doForgot: A.doForgot,
  doReset: A.doReset,
  signOut: A.signOut,
  switchWs: A.switchWs,
  onbFinish: A.onbFinish,
};
const live = () => API_ENABLED && S.ui.mode !== 'local';

function busy(id, on) {
  const b = document.getElementById(id);
  if (b) {
    b.classList.toggle('is-loading', on);
    b.disabled = on;
  }
}
function fail(field, e, focus) {
  S.ui.errors = { [field]: e instanceof ApiError ? e.message : 'Something went wrong. Try again.' };
  render();
  if (focus) $(focus)?.focus();
}
const pwRule = pw => pw.length >= 10 && /[0-9\W]/.test(pw);

/* ---- sign in */
A.doLogin = async () => {
  if (!live()) return local.doLogin();
  const e = (S.ui.errors = {});
  const em = $('#l-email').value.trim(),
    pw = $('#l-pw').value;
  S.ui.af.email = em;
  if (!em) e.email = 'Enter your email address';
  else if (!EMAIL_RE.test(em)) e.email = 'Enter a valid email, like name@company.com';
  if (!pw) e.pw = 'Enter your password';
  if (Object.keys(e).length) {
    render();
    (e.email ? $('#l-email') : $('#l-pw'))?.focus();
    if (!e.email) $('#l-pw').value = pw;
    return;
  }
  busy('login-btn', true);
  try {
    const res = await Auth.login(em, pw);
    if (res?.mfaRequired) {
      busy('login-btn', false);
      const ok = await secondFactor(res.mfaToken);
      if (!ok) return;
    }
    const r = await boot();
    if (r === 'mfa-required') return requireMfaSetup();
    if (r === 'no-workspace') {
      S.ui.auth = 'onboarding';
      S.ui.onb = 1;
      render();
      return;
    }
    enterApp(`Signed in as ${em}`);
  } catch (err) {
    busy('login-btn', false);
    if (err.code === 'sso_required') {
      toast(err.message);
      Auth.ssoStart(em);
      return;
    }
    fail('pw', err, '#l-pw');
  }
};

/* ---- second factor: a small dialog asking for the authenticator (or recovery) code */
function askCode(error) {
  return new Promise(resolve => {
    document.getElementById('gr8r-mfa')?.remove();
    const wrap = document.createElement('div');
    wrap.id = 'gr8r-mfa';
    wrap.setAttribute('role', 'dialog');
    wrap.setAttribute('aria-modal', 'true');
    wrap.setAttribute('aria-labelledby', 'gr8r-mfa-h');
    wrap.style.cssText = 'position:fixed;inset:0;z-index:9999;display:grid;place-items:center;background:rgba(0,0,0,.35)';
    wrap.innerHTML = `<form style="background:var(--bg,#fff);color:var(--fg,#1d1c1a);padding:24px;border-radius:12px;width:min(360px,92vw);box-shadow:0 12px 40px rgba(0,0,0,.25);font:inherit">
      <h2 id="gr8r-mfa-h" style="margin:0 0 6px;font-size:17px">Two-factor authentication</h2>
      <p style="margin:0 0 14px;opacity:.75;font-size:13px">Enter the 6-digit code from your authenticator app, or a recovery code.</p>
      <input name="code" autocomplete="one-time-code" inputmode="numeric" autofocus required maxlength="12"
        style="width:100%;padding:10px 12px;font-size:18px;letter-spacing:.2em;border:1px solid rgba(128,128,128,.4);border-radius:8px;background:transparent;color:inherit">
      <p data-err style="color:#c0392b;font-size:13px;margin:8px 0 0;min-height:1em">${error ? error.replace(/</g, '&lt;') : ''}</p>
      <div style="display:flex;gap:8px;justify-content:flex-end;margin-top:12px">
        <button type="button" data-cancel class="btn">Cancel</button><button class="btn btn-primary">Verify</button></div></form>`;
    document.body.appendChild(wrap);
    const close = v => {
      wrap.remove();
      resolve(v);
    };
    wrap.querySelector('[data-cancel]').onclick = () => close(null);
    wrap.addEventListener('keydown', e => e.key === 'Escape' && close(null));
    wrap.querySelector('form').onsubmit = e => {
      e.preventDefault();
      close(new FormData(e.target).get('code').trim());
    };
    setTimeout(() => wrap.querySelector('input').focus(), 0);
  });
}
async function secondFactor(mfaToken) {
  let error = '';
  for (let i = 0; i < 5; i++) {
    const code = await askCode(error);
    if (!code) return false;
    try {
      const r = await Auth.verifyMfa(mfaToken, code);
      if (r.recoveryCodesLeft !== undefined && r.recoveryCodesLeft <= 3)
        setTimeout(() => toast(`Only ${r.recoveryCodesLeft} recovery codes left — generate new ones in Security settings`), 1500);
      return true;
    } catch (err) {
      if (err.code === 'mfa_expired') {
        toast(err.message, { kind: 'err' });
        return false;
      }
      error = err.message;
    }
  }
  return false;
}
function requireMfaSetup() {
  toast('This workspace requires two-factor authentication — set it up to continue');
  setTimeout(() => location.assign(ADMIN_URL('security')), 1200);
}
A.openAdmin = el => location.assign(ADMIN_URL(el?.dataset?.tab || ''));

/* "Continue with Google/Microsoft/SSO" buttons → the SSO connection for the email's domain */
A.socialAuth = async el => {
  if (!live()) return local.socialAuth(el);
  const em = ($('#l-email') || $('#s-email'))?.value.trim() || S.ui.af?.email || '';
  if (!EMAIL_RE.test(em)) {
    S.ui.errors = { email: 'Enter your work email, then choose single sign-on' };
    render();
    ($('#l-email') || $('#s-email'))?.focus();
    return;
  }
  try {
    const r = await Auth.ssoLookup(em);
    if (!r.sso) {
      toast(`Single sign-on isn't set up for ${em.split('@')[1]} — sign in with your password`, { kind: 'err' });
      return;
    }
    el.classList.add('is-loading');
    Auth.ssoStart(em);
  } catch (err) {
    toast(err.message, { kind: 'err' });
  }
};

/* ---- sign up -> verify -> onboarding */
A.doSignup = async () => {
  if (!live()) return local.doSignup();
  const e = (S.ui.errors = {});
  const nm = $('#s-name').value.trim(),
    em = $('#s-email').value.trim(),
    pw = $('#s-pw').value;
  S.ui.af.name = nm;
  S.ui.af.email = em;
  if (!nm) e.name = 'Enter your name';
  if (!EMAIL_RE.test(em)) e.email = 'Enter a valid work email';
  if (!pwRule(pw)) e.pw = 'Use at least 10 characters, including a number or symbol';
  if (Object.keys(e).length) {
    render();
    $('#s-email').value = em;
    return;
  }
  busy('signup-btn', true);
  try {
    await Auth.register(nm, em, pw);
    S.prefs.name = nm;
    S.ui.auth = 'verify';
    startResend();
    render();
  } catch (err) {
    busy('signup-btn', false);
    fail(err.code === 'conflict' ? 'email' : 'pw', err);
  }
};

A.resend = async el => {
  if (!live()) return local.resend(el);
  try {
    if (el.dataset.v === 'verify') await Auth.resendVerify();
    else await Auth.forgot(S.ui.af.email);
    local.resend(el);
  } catch (err) {
    toast(err.message, { kind: 'err' });
  }
};

/* ---- password reset (also used to set a password when accepting an invite) */
A.doForgot = async () => {
  if (!live()) return local.doForgot();
  const em = $('#f-email').value.trim();
  S.ui.af.email = em;
  S.ui.errors = {};
  if (!EMAIL_RE.test(em)) {
    S.ui.errors.email = 'Enter the email you use to sign in';
    render();
    return;
  }
  busy('forgot-btn', true);
  try {
    await Auth.forgot(em);
    S.ui.auth = 'forgot-sent';
    render();
  } catch (err) {
    busy('forgot-btn', false);
    fail('email', err);
  }
};

A.doReset = async () => {
  if (!live()) return local.doReset();
  const a = $('#r-pw').value,
    b = $('#r-pw2').value;
  const e = (S.ui.errors = {});
  if (!pwRule(a)) e.pw = 'Use at least 10 characters, including a number or symbol';
  if (a !== b) e.pw2 = "Passwords don't match";
  const invite = S.ui.inviteToken;
  const token = invite || S.ui.resetToken;
  if (!token) e.pw = 'Open the link from your email to set a new password';
  if (Object.keys(e).length) {
    render();
    return;
  }
  busy('reset-btn', true);
  try {
    if (invite) {
      await Auth.acceptInvite(invite, a);
      S.ui.inviteToken = null;
      history.replaceState(null, '', location.pathname);
      if ((await boot()) === 'mfa-required') return requireMfaSetup();
      enterApp('Welcome to the workspace');
      return;
    }
    await Auth.reset(token, a);
    S.ui.resetToken = null;
    history.replaceState(null, '', location.pathname + '#login');
    S.ui.auth = 'reset-done';
    S.ui.pwNew = '';
    render();
  } catch (err) {
    busy('reset-btn', false);
    fail('pw', err);
  }
};

/* ---- sign out */
A.signOut = async () => {
  if (!live()) return local.signOut();
  try {
    await flush();
    await Auth.logout();
  } catch {
    /* signing out locally anyway */
  }
  shutdown();
  local.signOut();
};

/* ---- workspaces */
A.switchWs = async el => {
  if (!live()) return local.switchWs(el);
  const w = D().workspaces.find(x => x.id === el.dataset.v);
  if (!w) return;
  S.ui.pop = null;
  await flush();
  setWorkspace(w.id);
  try {
    await reload(true);
    go('home');
    toast(`Switched to ${w.name}`);
  } catch (err) {
    toast(err.message, { kind: 'err' });
  }
};

A.onbFinish = async () => {
  if (!live()) return local.onbFinish();
  const o = S.ui.onbData;
  const name = o.ws.trim() || 'My workspace';
  const url =
    (o.url || name)
      .toLowerCase()
      .replace(/[^a-z0-9-]+/g, '-')
      .replace(/^-|-$/g, '') || 'workspace';
  try {
    await flush();
    const ws = await Workspaces.create(name, url);
    setWorkspace(ws.id);
    const r = await boot();
    if (r === 'mfa-required') return requireMfaSetup();
    if (r !== 'ready') throw new ApiError(500, 'boot', 'Could not open the new workspace');
  } catch (err) {
    S.ui.onb = 1;
    S.ui.errors = { ws: err.code === 'conflict' ? 'That workspace URL is taken — try another' : err.message };
    render();
    return;
  }
  // The original handler creates the first project and queues invites; sync sends them to the server.
  o.ws = '';
  local.onbFinish();
  save();
};

/* ---- real file uploads (hooked from handleFiles in actions.js) */
hooks.upload = (files, ctx) => {
  if (!api.online) return false;
  S.ui.uploads = S.ui.uploads || [];
  [...files].forEach(file => {
    const up = { id: 'u' + Math.random().toString(36).slice(2, 8), name: file.name, size: '', project: ctx.project, task: ctx.task, pct: 0 };
    S.ui.uploads.push(up);
    uploadFile(file, {
      id: 'f' + Math.random().toString(36).slice(2, 10),
      project: ctx.project,
      task: ctx.task,
      onProgress: p => {
        up.pct = p;
        const bar = document.getElementById('upbar-' + up.id),
          pc = document.getElementById('upct-' + up.id);
        if (bar) bar.style.setProperty('--p', p / 100);
        if (pc) pc.textContent = p + '%';
      },
    })
      .then(f => {
        S.ui.uploads = S.ui.uploads.filter(x => x !== up);
        const rec = { id: f.id, name: f.name, type: f.type, size: f.size, by: D().me, at: f.at, url: f.url };
        D().files.unshift({ ...rec, project: f.project, task: f.task || null });
        if (f.task) {
          const t = task(f.task);
          if (t) {
            t.attachments.push(rec);
            logAct('added a file to', t, f.name);
          }
        }
        save();
        render();
        toast(`Uploaded ${f.name}`);
      })
      .catch(err => {
        S.ui.uploads = S.ui.uploads.filter(x => x !== up);
        render();
        toast(err.message, { kind: 'err' });
      });
  });
  render();
  return true;
};

/* ---- links from emails: #verify?token=, #reset?token=, #accept-invite?token= */
export async function handleEmailLinks() {
  const route = location.hash.slice(1).split('?')[0];
  const ssoError = hashParam('sso_error');
  if (ssoError) {
    setTimeout(() => toast(ssoError, { kind: 'err' }), 300);
    history.replaceState(null, '', location.pathname + '#login');
  }
  const token = hashParam('token');
  if (!token || !live()) return;
  if (route === 'verify') {
    try {
      await Auth.verify(token);
      toast('Email verified');
    } catch (err) {
      toast(err.message, { kind: 'err' });
    }
    history.replaceState(null, '', location.pathname);
  } else if (route === 'reset') {
    S.ui.resetToken = token;
    S.ui.auth = 'reset';
  } else if (route === 'accept-invite') {
    // Try straight away: this works when the person is already signed in as the invited account.
    try {
      const r = await Auth.acceptInvite(token);
      if (r.workspaces?.[0]) setWorkspace(r.workspaces[0]);
      history.replaceState(null, '', location.pathname);
      setTimeout(() => toast('You’ve joined the workspace'), 900);
    } catch (err) {
      if (err.code === 'password_required') {
        // new account: choose a password (the existing set-password form)
        S.ui.inviteToken = token;
        S.ui.auth = 'reset';
      } else if (err.code === 'sign_in_required') {
        // existing account: sign in first; boot() accepts the invite right after
        rememberInvite(token);
        history.replaceState(null, '', location.pathname + '#login');
        setTimeout(() => toast(err.message, { kind: 'info', ms: 9000 }), 600);
      } else {
        history.replaceState(null, '', location.pathname + '#login');
        setTimeout(() => toast(err.message, { kind: 'err' }), 600);
      }
    }
  }
}

export const openSecurity = () => {
  toast('Two-factor authentication is managed in Security settings');
  setTimeout(() => location.assign(ADMIN_URL('security')), 900);
};
export { requireMfaSetup };
