// Export a frame: preview without permissions, copy and download.
import { state, doc, cmd, notify, fail, pathOf } from './store.js';
import { el } from './dom.js';
import { playUrl } from './play.js';
import { embed, readFile } from './fonts.js';

/** Frame to export: the selected one, the one that holds the selection, or the only one there is. */
export function exportable() {
  const d = doc();
  if (!d) return null;
  const [first] = state.selection;
  if (first) return pathOf(first).reverse().find(id => d.tree.byId.get(id).type === 'frame') || null;
  if (state.scope) return state.scope;
  const roots = d.nodes.filter(n => !n.parent && n.type === 'frame');
  return roots.length === 1 ? roots[0].id : null;
}

export async function openExport() {
  const id = exportable();
  if (!id) return notify('Selecciona el marco que quieres exportar.');
  const node = doc().tree.byId.get(id), size = doc().resById.get(id);
  const r = await cmd({ cmd: 'export_html', target: state.view, id });
  if (!r.ok) return fail(r.error);
  const bare = r.html, tree = doc().tree, moves = (function any(k) { return !!tree.byId.get(k).motion || (tree.kids.get(k) ?? []).some(any); })(id);
  try {
    // What moves is exported as it is played, with the screens that it leads to.
    const page = moves && await fetch(playUrl(id));
    if (moves && !page.headers.get('content-type')?.startsWith('text/html')) throw new Error('not played');
    r.html = moves ? await page.text() : await embed(bare, readFile);
  } catch { notify('No se pudieron incluir las fuentes y las imágenes.'); }

  const frame = el('iframe', { sandbox: moves ? 'allow-scripts' : '', title: `Vista previa de ${node.name}` });
  frame.srcdoc = r.html;
  frame.width = Math.ceil(size?.w ?? 800); frame.height = Math.ceil(size?.h ?? 600);
  const code = el('pre', { tabindex: 0, 'aria-label': 'Código HTML' }, r.html.replace(/(base64,)[\w+/=]+/g, '$1…'));
  code.hidden = true;
  const tab = (label, on) => el('button', { type: 'button', 'aria-pressed': String(on), onclick() {
    const preview = this === tabs[0];
    frame.hidden = !preview; code.hidden = preview; frame.parentNode.classList.toggle('preview', preview);
    tabs.forEach(t => t.setAttribute('aria-pressed', String(t === this)));
  } }, label);
  const tabs = [tab('Vista previa', true), tab('Código', false)];
  const status = el('span', { class: 'dim', role: 'status' }, `${Math.max(1, Math.round(new Blob([r.html]).size / 1024))} KB`);

  const dialog = el('dialog', { class: 'export', 'aria-labelledby': 'export-title' },
    el('header', {}, el('h2', { id: 'export-title' }, node.name), size && el('span', { class: 'dim' }, `${Math.round(size.w)} × ${Math.round(size.h)}`), el('div', { class: 'segments' }, tabs)),
    el('div', { class: 'export-body preview' }, frame, code),
    el('footer', {}, status,
      el('button', { type: 'button', class: 'quiet', onclick: () => dialog.close() }, 'Cerrar'),
      el('button', { type: 'button', class: 'quiet', onclick: download }, 'Descargar HTML'),
      el('button', { type: 'button', class: 'accept', onclick: copy }, 'Copiar HTML')));
  dialog.addEventListener('close', () => dialog.remove());
  document.body.append(dialog);
  dialog.showModal();

  async function copy() {
    try { await navigator.clipboard.writeText(r.html); status.textContent = 'Copiado.'; }
    catch { status.textContent = 'El navegador no deja copiar. Usa la pestaña Código.'; }
  }
  function download() {
    const url = URL.createObjectURL(new Blob([r.html], { type: 'text/html' }));
    const name = node.name.normalize('NFD').replace(/[^\w-]+/g, '-').replace(/^-+|-+$/g, '').toLowerCase() || 'marco';
    el('a', { href: url, download: `${name}.html` }).click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    status.textContent = `Descargado como ${name}.html`;
  }
}
