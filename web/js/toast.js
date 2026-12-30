// The notice at the bottom, for both pages.
import { on } from './store.js';
import { el, icon } from './dom.js';

export function toasts(box) {
  let timer = 0;
  on('toast', ({ text, detail, bad, quiet, action, run }) => {
    clearTimeout(timer);
    box.classList.toggle('bad', !!bad);
    box.replaceChildren(...[
      el('span', {}, text), detail && el('small', {}, detail),
      action && el('button', { type: 'button', class: 'quiet', onclick: () => { box.hidden = true; run(); } }, action),
      el('button', { type: 'button', class: 'tool', 'aria-label': 'Cerrar el aviso', onclick: () => { box.hidden = true; } }, icon('close'))].filter(Boolean));
    box.hidden = false;
    timer = setTimeout(() => { box.hidden = true; }, bad ? 9000 : quiet ? 1800 : action ? 8000 : 5000);
  });
}
