// Playing a design: the page of server/src/play.mjs inside a dialog. It cannot reach the editor.
import { state, doc, notify, pathOf, project } from './store.js';
import { flushNudge } from './canvas.js';
import { el, icon, menu } from './dom.js';

/** Screens of the page: top-level frames that are not components. */
export const screensOf = d => d.nodes.filter(n => !n.parent && n.type === 'frame' && !n.component);

/** What to play: the screen of the selection, the open one, or the first one of the page. */
function chosen(d) {
  const roots = screensOf(d), [first] = state.selection, top = first && pathOf(first)[0], known = id => roots.some(n => n.id === id);
  if (known(top)) return top;
  if (state.scope && known(pathOf(state.scope)[0])) return pathOf(state.scope)[0];
  return [...roots].filter(n => n.visible).sort((a, b) => Math.round((a.y - b.y) / 400) || a.x - b.x)[0]?.id;
}

export const playUrl = screen => `/p/${project}/play?${new URLSearchParams({ screen, view: state.view })}`;

export async function openPlay() {
  await flushNudge();
  const d = doc(), start = d && chosen(d);
  if (!start) return notify('Dibuja una pantalla para poder reproducirla.');
  let screen = start;
  const frame = el('iframe', { title: 'Diseño en marcha' });
  const pick = el('button', { type: 'button', class: 'select', 'aria-haspopup': 'menu', 'aria-expanded': 'false', title: 'Pantalla por la que empieza', onclick: () =>
    menu(pick, screensOf(doc()).map(n => ({ label: n.name, checked: n.id === screen, run: () => load(n.id) }))) });
  const out = el('a', { class: 'tool', target: '_blank', rel: 'noopener', title: 'Abrir en otra pestaña', 'aria-label': 'Abrir en otra pestaña' }, icon('out'));
  function load(id) {
    screen = id;
    frame.src = out.href = playUrl(id);
    pick.textContent = doc().tree.byId.get(id)?.name ?? '';
  }
  const quiet = !d.nodes.some(n => n.motion);
  const dialog = el('dialog', { class: 'play', 'aria-label': 'Reproducir' },
    el('header', {}, pick, quiet && el('span', { class: 'dim' }, 'Nada se mueve todavía. Añade movimiento en las propiedades de una capa, o pídeselo al agente.'),
      el('span', { class: 'gap' }),
      el('button', { type: 'button', class: 'tool', title: 'Empezar de nuevo', 'aria-label': 'Empezar de nuevo', onclick: () => load(screen) }, icon('undo')), out,
      el('button', { type: 'button', class: 'tool', title: 'Cerrar (Esc)', 'aria-label': 'Cerrar', onclick: () => dialog.close() }, icon('close'))),
    frame);
  // The page asks to close with Esc, when it has nothing of its own to close.
  const heard = e => { if (e.source === frame.contentWindow && e.data?.bloodfg === 'close') dialog.close(); };
  addEventListener('message', heard);
  dialog.addEventListener('close', () => { removeEventListener('message', heard); dialog.remove(); });
  load(start);
  document.body.append(dialog);
  dialog.showModal();
  frame.addEventListener('load', () => frame.focus());
}
