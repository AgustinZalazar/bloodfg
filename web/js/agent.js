// Agent panel: who works, what is asked, what it is doing, and what to do with its draft.
// Rule of the product: nothing here touches main except the "Aceptar" button.
import { state, on, emit, doc, selected, send, cmd, sync, setView, select, notify, fail, loadProviders } from './store.js';
import { el, icon, menu, plural } from './dom.js';
import { reveal, fit, viewRect } from './canvas.js';
import { union, contains } from './geometry.js';

const KEY = 'bloodfg.agent';
const $ = {};
let provider = null, model = '', context = true, busy = false, asking = null;
let follow = true; // the log sticks to the end unless the person scrolled up
let shownTalk = null, shownCount = 0;

/** Conversation of a draft. Lives in memory: the server does not keep transcripts. */
function talk(draft) {
  if (!state.talks.has(draft)) state.talks.set(draft, { draft, items: [], run: null, provider: null, conflict: null });
  return state.talks.get(draft);
}
const current = () => (state.view === 'main' ? null : talk(state.view));
const providers = () => (Array.isArray(state.providers) ? state.providers : []);
const chosen = () => providers().find(p => p.id === provider) || null;

export function initAgent(host) {
  try { ({ provider = null, model = '' } = JSON.parse(localStorage.getItem(KEY)) || {}); } catch { /* first time */ }
  $.who = el('button', { class: 'select', type: 'button', 'aria-haspopup': 'menu', 'aria-expanded': 'false', onclick: pickProvider });
  $.model = el('button', { class: 'select', type: 'button', 'aria-haspopup': 'menu', 'aria-expanded': 'false', onclick: pickModel });
  $.setup = el('div', { class: 'setup' });
  $.log = el('div', { class: 'log', role: 'log', 'aria-label': 'Actividad del agente', tabindex: 0 });
  $.now = el('p', { class: 'note now', style: 'padding: 0 16px 10px' });
  $.review = el('section', { class: 'review', 'aria-label': 'Revisión del borrador' });
  $.context = el('div', { class: 'context' });
  $.prompt = el('textarea', { rows: 3, 'aria-label': 'Petición para el agente', maxLength: 20000 });
  $.prompt.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); submit(); } });
  $.prompt.addEventListener('input', () => { buttons(); warm(); });
  $.prompt.addEventListener('focus', () => warm());
  $.where = el('span', { class: 'where' });
  $.go = el('button', { type: 'button', class: 'go', onclick: () => (current()?.run ? stop() : submit()) });
  host.append(
    el('header', { class: 'agent-head' }, el('h2', {}, 'Agente'), $.where),
    $.setup, $.log, $.now, $.review,
    el('div', { class: 'composer' }, $.context, $.prompt, el('div', { class: 'composer-foot' }, $.who, $.model, $.go)));

  $.log.addEventListener('wheel', () => requestAnimationFrame(track), { passive: true });
  $.log.addEventListener('keyup', track); $.log.addEventListener('pointerup', track);
  new ResizeObserver(() => { if (follow && current()) $.log.scrollTop = $.log.scrollHeight; }).observe($.log);
  on('providers', () => { chooseDefault(); head(); buttons(); thread(); });
  on('status', () => { head(); buttons(); review(); });
  on('view drafts', () => { forget(); asking = null; thread(); review(); contextLine(); buttons(); });
  on('diff', review);
  on('selection doc', contextLine);
  on('doc', () => { if (!current() && blank !== !doc()?.nodes.length) thread(); });
  on('agent-event', event);
  on('talks', replay);
  on('doc', keepInView);
  setInterval(now, 1000);
  head(); thread(); review(); contextLine(); buttons();
}
export const focusPrompt = () => $.prompt.focus();

// ---------- provider ----------
function chooseDefault() {
  if (!chosen()?.installed) provider = providers().find(p => p.installed)?.id ?? null;
  if (model && !chosen()?.models.includes(model)) model = '';
}
const remember = () => { try { localStorage.setItem(KEY, JSON.stringify({ provider, model })); } catch { /* private mode */ } };

function pickProvider() {
  menu($.who, [
    ...providers().map(p => ({
      label: p.name, hint: p.installed ? p.version || 'instalado' : 'no instalado', checked: p.id === provider, disabled: !p.installed,
      run() { provider = p.id; model = ''; remember(); head(); buttons(); },
    })),
    '-', { label: 'Volver a comprobar', run: loadProviders },
    { label: $.setup.hidden ? 'Cómo iniciar sesión' : 'Ocultar la ayuda', run() { $.setup.dataset.open = $.setup.hidden ? '1' : ''; head(); } },
  ]);
}
function pickModel() {
  menu($.model, ['', ...chosen().models].map(m => ({ label: m || 'Por defecto', checked: m === model, run() { model = m; remember(); head(); $.prompt.focus(); warm(); } })));
}

function head() {
  const p = chosen(), asking2 = state.providers === null && state.status !== 'offline';
  $.who.textContent = p ? p.name : asking2 ? 'Buscando…' : 'Ninguno';
  $.who.setAttribute('aria-label', `Agente: ${$.who.textContent}`);
  $.who.disabled = !Array.isArray(state.providers);
  $.model.hidden = !p?.models?.length;
  $.model.textContent = model || 'Por defecto';
  $.model.setAttribute('aria-label', `Modelo: ${$.model.textContent}`);

  const none = Array.isArray(state.providers) && !providers().some(x => x.installed);
  const broken = state.providers?.error && state.status === 'online';
  $.setup.hidden = !(none || broken || $.setup.dataset.open);
  if ($.setup.hidden) return;
  if (broken) {
    $.setup.replaceChildren(el('p', {}, 'No se pudo comprobar qué agentes hay instalados.'),
      el('button', { type: 'button', class: 'small', onclick: loadProviders }, 'Volver a comprobar'));
    return;
  }
  $.setup.replaceChildren(
    el('p', {}, none ? 'No hay ningún agente instalado. Instala uno e inicia sesión con tu suscripción:' : 'Cada agente usa la sesión que ya tienes iniciada en tu equipo:'),
    el('dl', {}, providers().map(x => [
      el('dt', {}, x.name, el('span', { class: x.installed ? 'yes' : 'no' }, x.installed ? `instalado ${x.version || ''}` : 'no instalado')),
      el('dd', {}, x.installed ? 'Para iniciar sesión: ' : 'Cuando lo instales, inicia sesión con: ', el('code', {}, x.loginHint))])),
    none && el('button', { type: 'button', class: 'small', onclick: loadProviders }, 'Volver a comprobar'));
}

// ---------- asking ----------
function contextLine() {
  const list = selected(), n = list.length;
  $.context.hidden = !n;
  if (n) {
    const names = list.slice(0, 2).map(x => x.name).join(', ') + (n > 2 ? ` y ${n - 2} más` : '');
    const box = el('input', { type: 'checkbox', checked: context, onchange: () => { context = box.checked; } });
    $.context.replaceChildren(el('label', { class: 'check' }, box, el('span', {}, `Con la selección: ${names}`)));
  }
}

function buttons() {
  const t = current(), running = !!t?.run;
  $.go.replaceChildren(icon(running ? 'stop' : 'send'), running ? (t.stopping ? 'Deteniendo…' : 'Detener') : 'Pedir');
  $.go.classList.toggle('stop', running);
  $.where.classList.toggle('live', running);
  $.go.disabled = state.status !== 'online' || (running ? !!t.stopping : busy || !chosen()?.installed || !$.prompt.value.trim() || !doc());
  $.where.textContent = running ? 'Trabajando en el borrador' : t ? 'Sigue en este borrador' : 'Irá a un borrador nuevo';
  $.prompt.placeholder = t ? 'Pide un ajuste sobre este borrador' : 'Describe qué quieres crear o cambiar';
}

/** Starting the agent takes seconds, so the server does it while the person writes. */
let warmed = '', warmedAt = 0;
function warm() {
  const draft = state.view === 'main' ? undefined : state.view, key = [provider, model, draft].join();
  if (state.status !== 'online' || !chosen()?.installed || current()?.run || (key === warmed && Date.now() - warmedAt < 60_000)) return;
  warmed = key; warmedAt = Date.now();
  send({ t: 'agent_warm', provider, ...(model && { model }), ...(draft && { draft }) });
}

/** Lets the agent turn what is repeated in the selection, or in everything, into components. */
export function askComponents() {
  if (!chosen()?.installed) return notify('No hay ningún agente instalado para armar los componentes.', { bad: true });
  const list = selected();
  return submit(list.length ? `Armar componentes con lo que se repite en ${list.length === 1 ? `«${list[0].name}»` : 'la selección'}` : 'Armar componentes con lo que se repite en el documento', undefined, 'components');
}

async function submit(text = $.prompt.value.trim(), draft = state.view === 'main' ? null : state.view, task) {
  if (busy || !text || !chosen()?.installed || state.status !== 'online' || (draft && talk(draft).run)) return;
  busy = true; buttons();
  const who = chosen(), selection = context || task ? selected().map(n => n.id) : [];
  const r = await send({ t: 'agent_run', provider: who.id, ...(model && { model }), prompt: text, selection, ...(task && { task }), ...(draft && { draft }) });
  busy = false; warmed = '';
  if (!r.ok) {
    // Here `conflict` means "already working on that draft", not a clash with main.
    if (r.error.code === 'conflict') notify('Ya hay un agente trabajando en este borrador.', { bad: true });
    else fail(r.error);
    if (r.error.code === 'signed_out') { $.setup.dataset.open = '1'; head(); }
    return buttons();
  }
  if ($.prompt.value.trim() === text) $.prompt.value = '';
  const t = talk(r.draft);
  t.conflict = null; t.provider = who.name; t.last = text; t.task = task;
  // Events may have arrived before this answer: the request goes above them.
  t.items.splice(t.early ?? t.items.length, 0, { k: 'user', text });
  if (t.early !== undefined) shownTalk = null;
  if (!t.finished?.has(r.run)) t.run = r.run;
  t.early = undefined; t.fresh = false;
  await setView(r.draft);
  thread(); review(); buttons();
}

async function stop() {
  const t = current();
  if (!t?.run) return;
  t.stopping = true; buttons();
  const r = await send({ t: 'agent_stop', run: t.run });
  if (!r.ok) { t.stopping = false; fail(r.error); buttons(); }
}

/** What was said while this page was not here: another project was open, or it was loaded again. */
function replay(talks) {
  for (const { draft, items } of talks) {
    const t = talk(draft);
    Object.assign(t, { items: [], run: null, finished: new Set(), early: undefined });
    for (const { run, ev, prompt, at } of items) {
      if (prompt !== undefined) { t.items.push({ k: 'user', text: prompt }); t.last = prompt; } else event({ run, draft, ev, at });
    }
    t.early = undefined;
  }
  shownTalk = null;
  thread(); review(); buttons();
  emit('drafts'); // which ones have an agent at work
}

/** `at`: when it happened, for one that is told later. */
function event({ run, draft, ev, at }) {
  const t = talk(draft), last = t.items.at(-1);
  t.finished ||= new Set();
  if (ev.k === 'progress') { t.now = { ...ev, since: t.now?.phase === ev.phase && t.now?.name === ev.name ? t.now.since : Date.now() }; if (draft === state.view) now(); if (t.run === run) return; }
  else t.now = { phase: 'thinking', since: at || Date.now() };
  if (t.run !== run && !t.finished.has(run)) { t.run = run; t.early ??= t.items.length; }
  if (ev.k === 'progress') return;
  if (ev.k === 'start') { t.began = at || Date.now(); t.camera = null; }
  if (ev.k === 'start') t.provider = providers().find(p => p.id === ev.provider)?.name || ev.provider;
  else if (ev.k === 'text') {
    if (last?.k === 'text' && last.run === run) last.text += `\n\n${ev.text}`;
    else t.items.push({ k: 'text', run, text: ev.text });
  } else if (ev.k === 'tool') t.items.push({ k: 'tool', name: ev.name, text: spanish(ev.summary) });
  else if (ev.k === 'done' || ev.k === 'error') {
    t.finished.add(run); t.run = null;
    const failed = ev.k === 'error' && !t.stopping; // a stop asked for here also ends in `error`
    t.items.push(failed ? { k: 'error', text: ev.message } : { k: 'done', text: t.stopping ? 'Detenido. Lo hecho hasta aquí sigue en el borrador.' : 'Terminado. Revisa el borrador.' });
    t.stopping = false;
    if (draft !== state.view && !at) notify(failed ? 'El agente se ha detenido con un error.' : 'El agente ha terminado su borrador.', { action: 'Ver', run: () => setView(draft) });
  }
  if (draft === state.view && !at) { thread(); review(); buttons(); }
}

// ---------- activity ----------
function track() { follow = $.log.scrollHeight - $.log.scrollTop - $.log.clientHeight < 40; }
function thread() {
  const t = current(), id = t?.draft ?? 'main';
  if (shownTalk !== id || id === 'main') { follow = true; shownTalk = id; shownCount = 0; $.log.replaceChildren(); }
  if (!t) return intro();
  if (!t.items.length && !shownCount) $.log.replaceChildren(el('p', { class: 'note' }, t.run ? 'Leyendo el documento…' : 'De este borrador no hay conversación. Puedes seguir pidiendo cambios sobre el borrador.'));
  else if (shownCount === 0) $.log.replaceChildren();
  t.items.forEach((it, i) => {
    if (i < shownCount - 1) return;
    if (i === shownCount - 1) { const n = $.log.querySelector(`[data-i="${i}"] .body`); if (n && it.k === 'text') n.replaceChildren(...rich(it.text)); else if (n && n.textContent !== it.text) n.textContent = it.text; return; }
    $.log.append(entry(it, i));
  });
  shownCount = t.items.length;
  now();
  $.log.classList.toggle('working', !!t.run);
  if (follow) $.log.scrollTop = $.log.scrollHeight;
}
/** The server describes tool calls in English ("3 nodes: Card"); names stay as they are. */
const spanish = (s = '') => s.replace(/^(\d+) nodes?(?=$|:)/, (_, n) => plural(+n, 'capa', 'capas')).replace(/^(\d+) instances?$/, (_, n) => plural(+n, 'instancia', 'instancias')).replace(/^(\d+) components?(?=$|:)/, (_, n) => plural(+n, 'componente', 'componentes')).replace(/^(\S+) into the page$/, '$1 a la página').replace(/^(\S+) into (\S+)$/, '$1 a $2');
const VERB = {
  get_document: 'Lee el documento', get_selection: 'Lee la selección', create_nodes: 'Crea', update_nodes: 'Cambia', move_node: 'Mueve',
  create_instances: 'Pone', make_components: 'Arma componentes', edit_components: 'Edita componentes', delete_nodes: 'Quita', duplicate_node: 'Duplica', set_tokens: 'Ajusta tokens', inspect_layout: 'Comprueba el resultado', view_design: 'Mira el diseño', list_images: 'Mira tus imágenes', export_html: 'Exporta',
};
/** Agents answer with light markdown: bold and code are shown, anything else stays as text. */
const rich = s => s.split(/(\*\*[^*\n]+\*\*|`[^`\n]+`)/).map(p => (/^\*\*[^*]+\*\*$/.test(p) ? el('strong', {}, p.slice(2, -2)) : /^`[^`]+`$/.test(p) ? el('code', {}, p.slice(1, -1)) : p));
function entry(it, i) {
  const who = { user: 'Tú', text: talk(shownTalk).provider || 'Agente' }[it.k];
  const verb = it.k === 'tool' && (VERB[it.name.split('__').at(-1)] || it.name);
  return el('div', { class: `entry ${it.k}`, 'data-i': i }, who && el('b', {}, who), verb && el('span', { class: 'verb' }, verb), el('span', { class: 'body' }, it.k === 'text' ? rich(it.text) : it.text));
}

/** One line that always says what the agent is doing, and for how long. */
function now() {
  const t = current(), n = t?.run && t.now;
  $.now.hidden = !n;
  if (!n) return;
  const doing = n.phase === 'thinking' ? 'Pensando' : n.phase === 'writing' ? 'Escribiendo'
    : n.name === 'create_nodes' ? (n.count ? `Dibujando ${plural(n.count, 'capa', 'capas')}: ${n.last || '…'}` : 'Empieza a dibujar')
      : DOING[n.name] || VERB[n.name] || n.name;
  const s = Math.floor((Date.now() - n.since) / 1000), all = Math.floor((Date.now() - (t.began || n.since)) / 1000);
  const text = `${doing}${s > 2 ? ` · ${s} s` : ''}${all > s + 2 ? ` · ${all} s en total` : ''}`;
  if ($.now.textContent !== text) $.now.textContent = text;
}
const DOING = { set_tokens: 'Elige los colores', update_nodes: 'Prepara cambios', create_instances: 'Pone instancias', make_components: 'Arma los componentes', edit_components: 'Edita los componentes', inspect_layout: 'Va a comprobar el resultado', view_design: 'Va a mirar el diseño' };

/** Keeps what the agent draws in view, until the person moves the canvas. */
function keepInView() {
  const t = current(), d = doc(), main = state.docs.main;
  if (!t?.run || !d || !main || (t.camera && t.camera !== JSON.stringify(state.viewport))) return;
  const box = union(d.res.filter(n => !main.resById.has(n.id))), v = viewRect();
  if (!box) return;
  if (!contains(v, box) || !contains(v, { x: box.x + box.w, y: box.y + box.h })) fit();
  t.camera = JSON.stringify(state.viewport);
}

function intro() {
  $.now.hidden = true;
  $.log.classList.remove('working');
  $.log.append(
    el('p', { class: 'lead' }, 'Pídelo y míralo dibujarse.'),
    el('p', { class: 'note' }, 'El agente trabaja en un borrador. El original no cambia hasta que tú lo aceptes.'),
    el('div', { class: 'scene', 'aria-hidden': 'true' }, el('i', { class: 'page' }), el('i', { class: 'yours-now' }), el('i', { class: 'its-draft' })),
    el('ul', { class: 'legend' },
      el('li', {}, el('i', { class: 'key red' }), 'En rojo, lo que haces tú'),
      el('li', {}, el('i', { class: 'key blue' }), 'En azul, lo que propone el agente')));
  if (!state.drafts.length) return ideas();
  $.log.append(el('h3', {}, 'Borradores abiertos'), el('ul', { class: 'drafts' }, state.drafts.map(d =>
    el('li', {}, el('button', { type: 'button', onclick: () => setView(d.id) },
      el('span', {}, d.label || d.id), el('span', { class: 'dim' }, state.talks.get(d.id)?.run ? 'trabajando' : plural(d.ops, 'cambio', 'cambios')))))));
}

/** Starting points for an empty prompt. They only fill it in; sending is still up to the person. */
let blank = null;
function ideas() {
  blank = !doc()?.nodes.length;
  const list = !blank
    ? ['Revisa los espacios y las alineaciones', 'Haz una versión para el móvil', 'Prueba otra paleta de colores']
    : ['Una pantalla para iniciar sesión', 'Un panel con las ventas del mes', 'La portada de un estudio de arquitectura'];
  $.log.append(el('h3', {}, 'Para empezar'), el('ul', { class: 'ideas' }, list.map(text => el('li', {}, el('button', {
    type: 'button', onclick() { $.prompt.value = text; buttons(); $.prompt.focus(); },
  }, text)))));
}

// ---------- review ----------
function review() {
  const t = current(), diff = state.diffs[state.view];
  const total = diff ? diff.added.length + diff.changed.length + diff.removed.length : 0;
  $.review.hidden = !t || (!diff && !t.conflict) || (!!t.run && !total); // nothing to review yet
  if ($.review.hidden) return;
  const focus = $.review.contains(document.activeElement) && document.activeElement.dataset.k;
  const off = state.status !== 'online' || !!t.run;
  const button = (k, text, cls, onclick, disabled) => el('button', { type: 'button', 'data-k': k, class: cls, disabled, onclick }, text);
  let actions;
  if (asking === t.draft) {
    actions = el('div', { class: 'actions ask', role: 'alert' }, el('p', {}, 'Se perderá el borrador entero. No se puede deshacer.'),
      button('sure', 'Descartar', 'danger', discard), button('keep', 'Conservar', 'quiet', () => { asking = null; review(); }));
  } else if (t.conflict) {
    actions = el('div', { class: 'actions' },
      t.last && button('redo', 'Rehacer sobre el original', 'accept', () => redo(t), off || !chosen()),
      button('discard', 'Descartar', 'quiet', ask, off));
  } else {
    actions = el('div', { class: 'actions' },
      button('accept', 'Aceptar', 'accept', accept, off || !total),
      button('discard', 'Descartar', 'quiet', ask, off));
  }
  $.review.replaceChildren(...[
    t.conflict && el('div', { class: 'conflict', role: 'alert' },
      el('strong', {}, 'El borrador choca con el original'),
      el('p', {}, 'Has cambiado o borrado en el original algo que este borrador también toca, así que no se puede aplicar. El original está intacto y el borrador sigue aquí.'),
      t.conflict && el('details', {}, el('summary', {}, 'Detalle del motor'), el('code', {}, t.conflict))),
    diff && (total ? changes(diff) : el('p', { class: 'note' }, t.run ? 'Todavía no hay cambios.' : 'Este borrador no cambia nada del original.')),
    t.run && total > 0 && el('p', { class: 'note' }, 'Podrás aceptar cuando el agente termine o lo detengas.'),
    actions].filter(Boolean));
  if (focus) $.review.querySelector(`[data-k="${focus}"]`)?.focus();
}

function changes(diff) {
  const main = state.docs.main, d = doc();
  const kinds = [['+', 'añadida', 'añadidas', diff.added, d, 'add'], ['±', 'cambiada', 'cambiadas', diff.changed, d, 'chg'], ['−', 'quitada', 'quitadas', diff.removed, main, 'del']];
  return el('details', { class: 'changes', open: $.review.querySelector('.changes')?.open ?? false, 'data-k': 'changes' },
    el('summary', {}, kinds.filter(k => k[3].length).map(([sign, one, many, ids, , cls]) => el('span', {}, el('b', { class: `sign ${cls}` }, sign), ` ${plural(ids.length, one, many)}`))),
    el('ul', {}, kinds.flatMap(([sign, , , ids, from, cls]) => ids.slice(0, 100).map(id => el('li', {}, el('button', {
      type: 'button', onclick() { if (from === d) select([id]); reveal(from?.resById.get(id)); },
    }, el('b', { class: `sign ${cls}` }, sign), from?.tree.byId.get(id)?.name || id))))));
}

const ask = () => { asking = state.view; review(); $.review.querySelector('[data-k=keep]')?.focus(); };

async function accept() {
  const id = state.view, t = talk(id);
  const r = await cmd({ cmd: 'draft_accept', id });
  if (!r.ok) {
    if (r.error.code === 'conflict') { t.conflict = r.error.message || 'conflict'; return review(); }
    return fail(r.error);
  }
  const added = state.diffs[id]?.added || [];
  await sync('main', r.rev);
  await setView('main');
  state.drafts = state.drafts.filter(d => d.id !== id);
  thread();
  if (added.length) select(added.filter(x => !added.includes(doc().tree.byId.get(x)?.parent)));
  notify('Borrador aceptado. Ctrl+Z lo deshace de una vez.');
}
async function discard() {
  const id = state.view, r = await cmd({ cmd: 'draft_discard', id });
  asking = null;
  if (!r.ok) { fail(r.error); return review(); }
  await setView('main');
  notify('Borrador descartado. El original no ha cambiado.');
}
/** A conflicting draft keeps its old base, so the same request starts again from today's main. */
async function redo(t) {
  await setView('main');
  submit(t.last, null, t.task);
}
function forget() {
  if (state.status !== 'online') return;
  const live = new Set(state.drafts.map(d => d.id));
  for (const [id, t] of state.talks) if (!live.has(id) && !t.run && id !== state.view) state.talks.delete(id);
}
