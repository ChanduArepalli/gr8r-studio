/* ---------- Telegram notifications: state and settings section (actions in actions/telegram.js) ---------- */
import { S, D } from '../core/store.js';
import { esc } from '../core/utils.js';
import { ic } from '../core/icons.js';
import { render } from '../shell/render.js';
import { toast } from '../ui/toast.js';
import { http, API_ENABLED } from '../core/api.js';

/* status: undefined = not loaded, null = loading; pending = { url, until } while waiting for "Start" */
export const st = { status: undefined, pending: null, timer: 0 };
const live = () => API_ENABLED && S.ui.mode === 'server';

export function loadTelegram(force = false) {
  if (!live() || (st.status !== undefined && !force)) return;
  if (st.status === undefined) st.status = null;
  http
    .get('/api/me/telegram')
    .then(s => {
      const wasLinked = st.status?.linked;
      st.status = s;
      if (s.linked && st.pending) {
        stopWaiting();
        if (!wasLinked) toast('Telegram connected', { description: s.username ? `@${s.username}` : undefined });
      }
      render();
    })
    .catch(() => {
      st.status = { available: false, error: true };
      render();
    });
}

export function stopWaiting() {
  clearInterval(st.timer);
  st.timer = 0;
  st.pending = null;
}

/** Body of the settings section. `srow` and `tog` come from the settings page. */
export function telegramSection(H, srow, tog) {
  const lead = H('Get your notifications in Telegram, alongside email.');
  if (!live())
    return lead + `<div class="alert">${ic('info', 15)}<div>Telegram notifications need the server; this workspace is running on local demo data.</div></div>`;
  loadTelegram();
  const s = st.status;
  if (!s) return lead + `<div class="sblock" style="margin-top:0"><div class="faint">Loading…</div></div>`;
  if (!s.available)
    return (
      lead +
      `<div class="alert">${ic('info', 15)}<div><b>Telegram isn't set up yet.</b><div class="muted">A platform admin needs to add a Telegram bot in Admin → Platform → Integrations.</div></div></div>`
    );
  const np = D().notifPrefs || {};
  if (!s.linked) {
    const p = st.pending;
    return (
      lead +
      `<div class="sblock" style="margin-top:0">${srow(
        'Telegram',
        p
          ? `Waiting for you to press <b>Start</b> in Telegram with <b>@${esc(s.botUsername)}</b>…`
          : `Connect your Telegram account to <b>@${esc(s.botUsername)}</b>. Telegram opens; press <b>Start</b> and you're done.`,
        p
          ? `<div class="row" style="gap:6px"><a class="btn btn-secondary btn-sm" href="${esc(p.url)}" target="_blank" rel="noopener">${ic('send', 13)}Open Telegram</a><button class="btn btn-ghost btn-sm" data-a="tgCancel">Cancel</button></div>`
          : `<button class="btn btn-primary btn-sm" data-a="tgConnect">${ic('send', 13)}Connect Telegram</button>`,
      )}${p ? `<p class="hint" style="margin-top:8px">On a computer without Telegram? Open the link on your phone: <span style="user-select:all;word-break:break-all">${esc(p.url)}</span> (valid 15 minutes).</p>` : ''}</div>`
    );
  }
  const who = s.username ? '@' + s.username : s.firstName || 'your Telegram account';
  return (
    lead +
    (s.lastError
      ? `<div class="alert danger" style="margin-bottom:14px">${ic('circle-alert', 15)}<div><b>We couldn't reach you on Telegram.</b><div class="muted">${esc(s.lastError)}. Open <b>@${esc(s.botUsername)}</b> in Telegram and press Start (or unblock the bot).</div></div></div>`
      : '') +
    `<div class="sblock" style="margin-top:0">${srow('Connected', `Notifications go to <b>${esc(who)}</b> via @${esc(s.botUsername)}.`, `<button class="btn btn-secondary btn-sm" data-a="tgDisconnect">Disconnect</button>`)}</div>` +
    `<div class="sblock"><h2>Send me</h2>` +
    srow('Mentions', 'When someone @mentions you.', tog('tg_mention', np.tg_mention !== false, 'np')) +
    srow('Assignments', 'When a task is assigned to you.', tog('tg_assign', np.tg_assign !== false, 'np')) +
    srow('Comments', 'On tasks you created or are assigned.', tog('tg_comment', np.tg_comment !== false, 'np')) +
    srow('Due date reminders', 'One day before a task is due.', tog('tg_due', np.tg_due !== false, 'np')) +
    `</div>`
  );
}
