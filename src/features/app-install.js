/* ---------- Settings → Desktop app ---------- */
import { ic } from '../core/icons.js';
import { esc } from '../core/utils.js';
import { BRAND } from '../core/brand.js';
import { installState } from '../core/pwa.js';

const steps = list => `<ol style="margin:8px 0 0 18px;padding:0;line-height:1.9">${list.map(s => `<li>${s}</li>`).join('')}</ol>`;
const kbd = s => `<b>${s}</b>`;

export function appSection(H) {
  const name = esc(BRAND.productName);
  const st = installState();
  const body = {
    installed: `<div class="alert">${ic('circle-check', 15)}<div>You're using the installed app. To remove it, open the app's menu (${kbd('⋮')} or the title bar) and choose ${kbd('Uninstall')}, or remove it like any other app.</div></div>`,
    available: `<div class="srow"><div><div class="t">Install ${name}</div><div class="d">Adds ${name} to your Dock, Start menu or app launcher. It opens in its own window, without browser tabs or the address bar.</div></div><div class="row"><button class="btn btn-primary" data-a="installApp">${ic('monitor-down', 15)} Install app</button></div></div>`,
    ios: `<div class="t" style="font-weight:500">On iPhone or iPad (Safari)</div>${steps([`Tap ${kbd('Share')} in the toolbar.`, `Choose ${kbd('Add to Home Screen')}.`, `Tap ${kbd('Add')}.`])}`,
    safari: `<div class="t" style="font-weight:500">On a Mac (Safari 17 or later)</div>${steps([`In the menu bar, choose ${kbd('File → Add to Dock…')}.`, `Click ${kbd('Add')}. ${name} then opens from the Dock in its own window.`])}`,
    firefox: `<div class="alert">${ic('info', 15)}<div>Firefox can't install web apps. Open this page in Chrome, Edge or Safari to install ${name}.</div></div>`,
    unavailable: `<div class="alert">${ic('info', 15)}<div>Your browser isn't offering to install right now. It may already be installed — check your apps — or look for the install icon at the right of the address bar. In Chrome or Edge you can also use the browser menu → ${kbd('Cast, save, and share → Install page as app')} (Chrome) or ${kbd('Apps → Install this site as an app')} (Edge).</div></div>`,
  }[st];
  return (
    H(`Use ${name} as an app on your computer or phone, with its own window and icon.`) +
    `<div class="sblock">${body}</div>
    <div class="sblock" style="margin-top:22px"><h2>Good to know</h2>
      <ul style="margin:6px 0 0 18px;padding:0;line-height:1.9" class="faint">
        <li>The app uses the same account and data as the website; you stay signed in.</li>
        <li>Your data always comes live from the server and isn't stored for offline use.</li>
        <li>Updates arrive automatically the next time you open it.</li>
      </ul>
    </div>`
  );
}
