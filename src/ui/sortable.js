/* ---------- drag to reorder: Settings → Statuses, Labels, Assigned by ----------
   Rows carry data-sort="<kind>" data-sort-id="<id>"; dragging the grip (data-drag-h) moves the
   row, and dropping saves the new order. Pointer events, so it works with mouse, pen and touch.
   The up/down buttons stay for keyboard users. */
import { D } from '../core/store.js';
import { mutate } from './toast.js';
import { render } from '../shell/render.js';

const LISTS = { status: () => D().statuses, label: () => D().labels, assigner: () => D().assigners };

function save(kind, ids) {
  const list = LISTS[kind]?.();
  if (!list) return;
  if (
    mutate(() =>
      ids.forEach((id, i) => {
        const x = list.find(y => y.id === id);
        if (x) x.order = i + 1;
      }),
    )
  )
    render();
}

document.addEventListener('pointerdown', e => {
  const h = e.target.closest?.('[data-drag-h]');
  if (!h || e.button !== 0) return;
  const row = h.closest('[data-sort]');
  if (!row) return;
  const kind = row.dataset.sort;
  const rows = [...row.parentElement.querySelectorAll(`:scope > [data-sort="${kind}"]`)];
  if (rows.length < 2) return;
  e.preventDefault();
  h.setPointerCapture?.(e.pointerId);
  const rects = rows.map(r => r.getBoundingClientRect());
  const from = rows.indexOf(row);
  const step = rects[from].height;
  const y0 = e.clientY;
  let to = from;
  row.classList.add('sorting');
  document.body.classList.add('is-sorting');

  const move = ev => {
    const top = rects[0].top - rects[from].top; // keep the row inside the list
    const bottom = rects[rects.length - 1].bottom - rects[from].bottom;
    const dy = Math.max(top, Math.min(bottom, ev.clientY - y0));
    row.style.transform = `translateY(${dy}px)`;
    const mid = rects[from].top + step / 2 + dy;
    to = rects.filter((r, i) => i !== from && r.top + r.height / 2 < mid).length;
    rows.forEach((r, i) => {
      if (r === row) return;
      const s = from < to && i > from && i <= to ? -step : from > to && i >= to && i < from ? step : 0;
      r.style.transform = s ? `translateY(${s}px)` : '';
    });
  };
  const end = ev => {
    h.removeEventListener('pointermove', move);
    h.removeEventListener('pointerup', end);
    h.removeEventListener('pointercancel', end);
    rows.forEach(r => (r.style.transform = ''));
    row.classList.remove('sorting');
    document.body.classList.remove('is-sorting');
    if (ev.type === 'pointerup' && to !== from) {
      const ids = rows.map(r => r.dataset.sortId);
      ids.splice(to, 0, ...ids.splice(from, 1));
      save(kind, ids);
    }
  };
  h.addEventListener('pointermove', move);
  h.addEventListener('pointerup', end);
  h.addEventListener('pointercancel', end);
});
