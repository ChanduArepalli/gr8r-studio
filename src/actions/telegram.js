/* ---------- Telegram notifications: actions (state and UI in features/telegram.js) ---------- */
import { render } from '../shell/render.js';
import { toast } from '../ui/toast.js';
import { A } from './actions.js';
import { http } from '../core/api.js';
import { st, loadTelegram, stopWaiting } from '../features/telegram.js';

A.tgConnect = async () => {
  const w = window.open('', '_blank'); // open now, inside the click, so pop-up blockers allow it
  try {
    const r = await http.post('/api/me/telegram/link');
    st.pending = { url: r.url, until: Date.now() + r.expiresInMinutes * 60_000 };
    if (w) w.location.href = r.url;
    clearInterval(st.timer);
    st.timer = setInterval(() => {
      if (!st.pending || Date.now() > st.pending.until) {
        stopWaiting();
        render();
        return;
      }
      loadTelegram(true);
    }, 3000);
    render();
  } catch (e) {
    w?.close();
    toast(e.message || "Couldn't start the Telegram connection", { kind: 'err' });
  }
};
A.tgCancel = () => {
  stopWaiting();
  render();
};
A.tgDisconnect = async () => {
  try {
    await http.del('/api/me/telegram');
    st.status = { ...st.status, linked: false, username: null, lastError: null };
    toast('Telegram disconnected', { kind: 'info' });
    render();
  } catch (e) {
    toast(e.message || "Couldn't disconnect Telegram", { kind: 'err' });
  }
};
