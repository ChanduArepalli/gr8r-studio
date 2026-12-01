/* ---------- Sonner toaster (React island, loaded on demand) ----------
   Kept in its own module so React + Sonner are split into a separate chunk
   and never delay the first render. Only ui/toast.js imports this file. */
import { createElement as h } from 'react';
import { createRoot } from 'react-dom/client';
import { Toaster, toast as sonner } from 'sonner';
import { ic } from '../core/icons.js';

const icon = (name, cls) => h('span', { className: 'tico', dangerouslySetInnerHTML: { __html: ic(name, 16, cls) } });
const ICONS = {
  success: icon('circle-check', 'ok'),
  error: icon('circle-alert', 'bad'),
  info: icon('info'),
  warning: icon('triangle-alert', 'warn'),
  close: icon('x'),
};

/** light | dark | system, following the app's own theme setting (html[data-theme]). */
const currentTheme = () => document.documentElement.getAttribute('data-theme') || 'system';

export function mount(host) {
  const root = createRoot(host);
  const draw = () =>
    root.render(
      h(Toaster, {
        theme: currentTheme(),
        position: 'bottom-right',
        closeButton: true,
        visibleToasts: 4,
        gap: 8,
        duration: 4200,
        offset: 20,
        mobileOffset: { bottom: 76, left: 16, right: 16 },
        icons: ICONS,
        containerAriaLabel: 'Notifications',
        className: 'av-toaster',
        toastOptions: { className: 'av-toast' },
      }),
    );
  draw();
  new MutationObserver(draw).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  return sonner;
}
