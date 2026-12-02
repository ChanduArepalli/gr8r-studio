/* ---------- invite links: copy and share another way (chat, in person) ----------
   Links are kept in memory only (never in localStorage): each one signs a person into the
   workspace as the invited account, so it is shown to the admin who created it and nowhere else. */
import { API_ENABLED, http } from '../core/api.js';
import { S, mem } from '../core/store.js';
import { configureSync, flush } from '../core/sync.js';
import { toast } from '../ui/toast.js';
import { render } from '../shell/render.js';
import { openModal } from '../overlays/modals.js';
import { A } from './actions.js';
import { inviteLinks } from '../core/invite-links.js';

const live = () => API_ENABLED && S.ui.mode !== 'local';
const showing = () => S.ui.modals.at(-1)?.type === 'inviteLinks';

async function writeClipboard(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

/** Sync tells us about invitations it created (one per new member). */
configureSync({
  invites: list =>
    list.forEach(i => {
      inviteLinks.set(i.email, { ...i, at: Date.now() });
      if (showing()) return render();
      if (i.emailed) toast(`Invitation emailed to ${i.email}`);
      else
        toast(`Invite link ready for ${i.email}`, {
          description: "Email isn't set up, so share the link yourself.",
          action: 'Copy link',
          onAction: () => writeClipboard(i.link).then(ok => (ok ? toast('Invite link copied') : A.showInviteLinks([i.email]))),
        });
    }),
});

/** Opens the dialog listing invite links for these emails (filled in as they arrive). */
A.showInviteLinks = emails => openModal({ type: 'inviteLinks', emails });

/** After "Invite": swap the invite form for the links dialog and save right away. */
A.afterInvite = emails => {
  if (!live() || !emails.length) return false;
  S.ui.modals.pop();
  A.showInviteLinks(emails);
  flush().then(render, render);
  return true;
};
A.selectAll = el => el.select();

A.copyInvite = async el => {
  const ok = await writeClipboard(el.dataset.link);
  if (ok) toast('Invite link copied');
  else {
    const input = el.closest('.inv-row')?.querySelector('input');
    input?.select();
    toast('Press Ctrl+C (⌘C on Mac) to copy the selected link');
  }
};

/** Members page / member menu: a fresh link for someone who hasn't joined (cancels the old one). */
async function freshLink(id, send) {
  const m = mem(id);
  S.ui.pop = null;
  render();
  if (!live()) return toast(send ? `Invite resent to ${m?.email}` : 'Invite links need the server — this is a local demo', send ? {} : { kind: 'info' });
  try {
    const r = await http.post(`/api/members/${encodeURIComponent(id)}/invite-link`, { send });
    inviteLinks.set(r.email, { link: r.link, email: r.email, emailed: r.emailed, at: Date.now() });
    if (send && r.emailed) return toast(`Invite emailed to ${r.email}`);
    if (send) toast("Email isn't set up — copy the link and share it yourself", { kind: 'info' });
    A.showInviteLinks([r.email]);
  } catch (e) {
    toast(e.message || "Couldn't create the link", { kind: 'err' });
  }
}
A.inviteLinkFor = el => freshLink(el.dataset.id, false);
A.resendInvite = el => freshLink(el.dataset.id, true);
