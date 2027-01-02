// Agent panel: who works, what is asked, what it is doing, and what to do with its draft.
// Rule of the product: nothing here touches main except the "Aceptar" button.
import { state, on, emit, doc, atWork, talkKey, pathOf, selected, send, cmd, sync, setView, select, notify, fail, loadProviders } from './store.js';
import { el, icon, menu, plural } from './dom.js';
import { reveal, fit, viewRect } from './canvas.js';
import { union, contains } from './geometry.js';
import { attached, loose, attach, detach, chips, sentChips } from './attach.js';
import { inUse, openGuides, watchGuides } from './guides.js';

const KEY = 'bloodfg.agent';
const $ = {};
let provider = null, model = '', share = true, context = true, busy = false, asking = null;
let follow = true; // the log sticks to the end unless the person scrolled up
let shownTalk = null, shownCount = 0;

/** Conversation with an agent of a draft, "" being the main one. The server keeps it with the draft. */
function talk(draft, agent = '') {
  const key = talkKey(draft, agent);
  if (!state.talks.has(key)) state.talks.set(key, { key, draft, agent, items: [], run: null, provider: null, conflict: null });
  return state.talks.get(key);
}
/** Draft -> the agent that the person talks to. */
const picked = new Map();
const team = () => state.teams.get(state.view) || [];
const partner = () => team().find(a => a.id === picked.get(state.view)) || null; // null: the main one
const current = () => (state.view === 'main' ? null : talk(state.view, partner()?.id));
const providers = () => (Array.isArray(state.providers) ? state.providers : []);
const chosen = () => providers().find(p => p.id === provider) || null;

export function initAgent(host) {
  try { ({ provider = null, model = '', share = true } = JSON.parse(localStorage.getItem(KEY)) || {}); } catch { /* first time */ }
  $.who = el('button', { class: 'select', type: 'button', 'aria-haspopup': 'menu', 'aria-expanded': 'false', onclick: pickProvider });
  $.model = el('button', { class: 'select', type: 'button', 'aria-haspopup': 'menu', 'aria-expanded': 'false', onclick: pickModel });
  $.setup = el('div', { class: 'setup' });
  $.team = el('div', { class: 'team', role: 'group', 'aria-label': 'Agentes de este borrador' });
  $.guides = el('button', { type: 'button', class: 'small guides-open', title: 'Reglas y skills que la IA respeta', onclick: openGuides }, 'Reglas');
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
    el('header', { class: 'agent-head' }, el('h2', {}, 'Agente'), $.where, $.guides),
    $.setup, $.team, $.log, $.now, $.review,
    el('div', { class: 'composer' }, $.context, $.prompt, el('div', { class: 'composer-foot' }, $.who, $.model, $.go)));

  $.log.addEventListener('wheel', () => requestAnimationFrame(track), { passive: true });
  $.log.addEventListener('keyup', track); $.log.addEventListener('pointerup', track);
  new ResizeObserver(() => { if (follow && (current() || state.past.length)) $.log.scrollTop = $.log.scrollHeight; }).observe($.log);
  on('providers', () => { chooseDefault(); head(); buttons(); thread(); });
  on('status', () => { head(); buttons(); review(); });
  on('team', () => { members(); buttons(); });
  watchGuides(() => { const n = inUse(); $.guides.textContent = n ? `Reglas · ${n}` : 'Reglas'; $.guides.setAttribute('aria-label', `Reglas y skills${n ? `, ${n} en uso` : ''}`); });
  on('view drafts', () => { forget(); asking = null; members(); thread(); review(); contextLine(); buttons(); });
  on('diff', review);
  on('selection doc attached', contextLine);
  on('doc', () => { if (!current() && blank !== !doc()?.nodes.length) thread(); });
  on('agent-event', event);
  on('talks', replay);
  on('past', () => { if (!current()) thread(); });
  on('doc', keepInView);
  setInterval(now, 1000);
  head(); thread(); review(); contextLine(); buttons();
}
export const focusPrompt = () => $.prompt.focus();
/** Adds the selection to the chat, ready to say what to change. */
export function attachSelection() { if (attach()) $.prompt.focus(); else notify('Selecciona antes la capa que quieres agregar al chat.'); }

// ---------- provider ----------
function chooseDefault() {
  if (!chosen()?.installed) provider = providers().find(p => p.installed)?.id ?? null;
  if (model && !chosen()?.models.includes(model)) model = '';
}
const remember = () => { try { localStorage.setItem(KEY, JSON.stringify({ provider, model, share })); } catch { /* private mode */ } };

function pickProvider() {
  menu($.who, [
    ...providers().map(p => ({
      label: p.name, hint: p.installed ? p.version || 'instalado' : 'no instalado', checked: p.id === provider, disabled: !p.installed,
      run() { provider = p.id; model = ''; remember(); head(); buttons(); },
    })),
    '-', { label: 'Repartir lo grande entre varios agentes', checked: share, run() { share = !share; remember(); } },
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
  const list = selected(), n = list.length, parts = chips(), more = loose();
  $.context.hidden = !n && !parts.length;
  $.context.classList.toggle('with-parts', parts.length > 0);
  const short = l => l.slice(0, 2).map(x => x.name).join(', ') + (l.length > 2 ? ` y ${l.length - 2} más` : '');
  const add = more.length > 0 && el('button', { type: 'button', class: parts.length ? 'chip-add' : 'small', 'data-k': 'attach', title: 'Agregar la selección al chat (Mayús+A)', onclick: attachSelection }, parts.length ? [icon('plus'), el('span', {}, short(more))] : 'Agregar');
  if (parts.length) $.context.replaceChildren(...[...parts, add].filter(Boolean));
  else if (!n) $.context.replaceChildren();
  else {
    const box = el('input', { type: 'checkbox', checked: context, onchange: () => { context = box.checked; } });
    // A layer of the screen of another agent: that one knows it better.
    const top = state.view !== 'main' && pathOf(list[0].id)[0], owner = team().find(a => a.screen && a.screen === top);
    $.context.replaceChildren(...[el('label', { class: 'check' }, box, el('span', {}, `Con la selección: ${short(list)}`)), add,
      owner && owner !== partner() && el('button', { type: 'button', class: 'small', onclick() { talkTo(owner.id); $.prompt.focus(); } }, `Pedírselo a ${owner.name}`)].filter(Boolean));
  }
}

function buttons() {
  const t = current(), running = !!t?.run;
  $.go.replaceChildren(icon(running ? 'stop' : 'send'), running ? (t.stopping ? 'Deteniendo…' : 'Detener') : 'Pedir');
  $.go.classList.toggle('stop', running);
  $.where.classList.toggle('live', running);
  $.go.disabled = state.status !== 'online' || (running ? !!t.stopping : busy || !chosen()?.installed || !$.prompt.value.trim() || !doc());
  const with_ = partner();
  $.where.textContent = running ? (t.waiting ? 'En espera' : 'Trabajando') : t ? 'En este borrador' : 'Irá a un borrador nuevo';
  $.prompt.placeholder = with_ ? `Pídele un cambio a ${with_.name}` : t ? (team().length ? 'Pídele al principal algo para todo el borrador' : 'Pide un ajuste sobre este borrador') : 'Describe qué quieres crear o cambiar';
}

/** Starting the agent takes seconds, so the server does it while the person writes. */
let warmed = '', warmedAt = 0;
function warm() {
  const draft = state.view === 'main' ? undefined : state.view, agent = draft && partner()?.id, key = [provider, model, draft, agent].join();
  if (state.status !== 'online' || !chosen()?.installed || current()?.run || (key === warmed && Date.now() - warmedAt < 60_000)) return;
  warmed = key; warmedAt = Date.now();
  send({ t: 'agent_warm', provider, ...(model && { model }), ...(draft && { draft }), ...(agent && { agent }) });
}

/** Lets the agent turn what is repeated in the selection, or in everything, into components. */
export function askComponents() {
  if (!chosen()?.installed) return notify('No hay ningún agente instalado para armar los componentes.', { bad: true });
  const list = selected();
  return submit(list.length ? `Armar componentes con lo que se repite en ${list.length === 1 ? `«${list[0].name}»` : 'la selección'}` : 'Armar componentes con lo que se repite en el documento', undefined, 'components');
}

async function submit(text = $.prompt.value.trim(), draft = state.view === 'main' ? null : state.view, task) {
  const agent = draft ? partner()?.id ?? '' : '';
  if (busy || !text || !chosen()?.installed || state.status !== 'online' || (draft && talk(draft, agent).run)) return;
  busy = true; buttons();
  // What was added to the chat is what it is about; if nothing was, what is selected.
  const who = chosen(), parts = task ? [] : attached().map(({ id, name }) => ({ id, name })), selection = parts.length ? parts.map(p => p.id) : context || task ? selected().map(n => n.id) : [];
  const r = await send({ t: 'agent_run', provider: who.id, ...(model && { model }), prompt: text, selection, ...(parts.length && { attached: true }), ...(task && { task }), ...(draft && { draft }), ...(agent && { agent }), ...(!share && !agent && { alone: true }) });
  busy = false; warmed = '';
  if (!r.ok) {
    // Here `conflict` means "already working on that draft", not a clash with main.
    if (r.error.code === 'conflict') notify('Ese agente ya está trabajando.', { bad: true });
    else fail(r.error);
    if (r.error.code === 'signed_out') { $.setup.dataset.open = '1'; head(); }
    return buttons();
  }
  if ($.prompt.value.trim() === text) $.prompt.value = '';
  for (const p of parts) detach(p.id);
  const t = talk(r.draft, agent);
  t.conflict = null; t.provider = who.name; t.last = text; t.task = task;
  // Events may have arrived before this answer: the request goes above them.
  const early = t.early?.run === r.run ? t.early.at : t.items.length;
  if (early < t.items.length) shownTalk = null;
  t.since ||= Date.now();
  t.items.splice(early, 0, { k: 'user', text, parts });
  if (!t.finished?.has(r.run)) t.run = r.run;
  t.early = undefined; t.fresh = false;
  await setView(r.draft);
  members(); thread(); review(); buttons();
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
  for (const { draft, agents = [], items } of talks) {
    state.teams.set(draft, agents);
    for (const a of ['', ...agents.map(x => x.id)]) Object.assign(talk(draft, a), { items: [], run: null, waiting: false, result: '', finished: new Set(), early: undefined });
    for (const { run, agent, ev, prompt, parts, at } of items) {
      const t = talk(draft, agent);
      t.since ||= at;
      if (prompt !== undefined) { t.items.push({ k: 'user', text: prompt, parts }); t.last = prompt; } else event({ run, draft, agent, ev, at });
    }
  }
  shownTalk = null;
  members(); thread(); review(); buttons();
  emit('drafts'); // which ones have an agent at work
}

/** `at`: when it happened, for one that is told later. */
function event({ run, draft, agent = '', ev, at }) {
  const t = talk(draft, agent), last = t.items.at(-1), here = draft === state.view, shown = here && t === current();
  t.finished ||= new Set();
  if (ev.k === 'task') { // the main agent asks it
    Object.assign(t, { run, waiting: false, result: '' });
    t.items.push({ k: 'task', text: ev.text });
  }
  if (ev.k === 'wait') { t.waiting = true; if (t.run === run && here) { members(); return buttons(); } }
  if (ev.k === 'progress') { t.now = { ...ev, since: t.now?.phase === ev.phase && t.now?.name === ev.name ? t.now.since : Date.now() }; if (shown) now(); if (here) members(); if (t.run === run) return; }
  else t.now = { phase: 'thinking', since: at || Date.now() };
  if (t.run !== run && !t.finished.has(run)) { t.run = run; t.early = { run, at: t.items.length }; }
  if (ev.k === 'progress') return;
  if (ev.k === 'start') { t.began = at || Date.now(); t.waiting = false; t.result = ''; t.shared = false; if (!agent) t.camera = null; }
  if (ev.k === 'start') t.provider = providers().find(p => p.id === ev.provider)?.name || ev.provider;
  else if (ev.k === 'text') {
    if (last?.k === 'text' && last.run === run) last.text += `\n\n${ev.text}`;
    else t.items.push({ k: 'text', run, text: ev.text });
  } else if (ev.k === 'tool') { t.items.push({ k: 'tool', name: ev.name, text: spanish(ev.summary) }); t.shared ||= ev.name === 'share_work'; }
  else if (ev.k === 'done' || ev.k === 'error') {
    t.finished.add(run); t.run = null; t.waiting = false; t.result = ev.k === 'done' ? 'done' : t.stopping || ev.message === 'Stopped.' ? 'stopped' : 'error';
    const failed = t.result === 'error'; // a stop also ends in `error`
    t.items.push(failed ? { k: 'error', text: ev.message } : { k: 'done', text: t.result === 'stopped' ? 'Detenido. Lo hecho hasta aquí sigue en el borrador.' : t.shared ? 'Repartido. Cada agente hace su parte, y puedes hablar con cada uno.' : agent ? 'Terminado. Puedes pedirle cambios.' : 'Terminado. Revisa el borrador.' });
    t.stopping = false;
    if (!here && !at && !atWork(draft) && !t.shared) notify(failed ? 'Un agente se ha detenido con un error.' : state.teams.get(draft)?.length ? 'Los agentes han terminado su borrador.' : 'El agente ha terminado su borrador.', { action: 'Ver', run: () => setView(draft) });
  }
  if (!here || at) return;
  members();
  if (shown) { thread(); buttons(); }
  if (shown || ['start', 'done', 'error'].includes(ev.k)) review();
}

// ---------- activity ----------
function track() { follow = $.log.scrollHeight - $.log.scrollTop - $.log.clientHeight < 40; }
function thread() {
  const t = current(), id = t?.key ?? 'main';
  if (shownTalk !== id || id === 'main') { if (shownTalk !== id) follow = true; shownTalk = id; shownCount = 0; $.log.replaceChildren(); }
  if (!t) return intro();
  // The chat is one: above what is said in this draft goes what was said before it.
  const before = () => (partner() ? [] : past(t.since));
  if (!t.items.length && !shownCount) $.log.replaceChildren(...before(), el('p', { class: 'note' }, t.run ? 'Leyendo el documento…' : 'De este borrador no hay conversación. Puedes seguir pidiendo cambios sobre el borrador.'));
  else if (shownCount === 0) $.log.replaceChildren(...before());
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
/** What an agent says in a row is one message, as when it was said. */
const together = items => items.reduce((list, t) => {
  const last = list.at(-1);
  if (t.ev?.k === 'text' && last?.ev?.k === 'text') list[list.length - 1] = { ...last, ev: { k: 'text', text: `${last.ev.text}\n\n${t.ev.text}` } }; else list.push(t);
  return list;
}, []);
/** What was said in the drafts that are closed, up to a moment. */
function past(until = Infinity) {
  return state.past.filter(p => p.at <= until).map(p => {
    const mine = together(p.items.filter(t => !t.agent)), said = (t, who) => entry(t.prompt !== undefined ? { k: 'user', text: t.prompt, parts: t.parts } : { k: t.ev.k, text: t.ev.text ?? t.ev.message }, null, who);
    let name = 'Agente';
    const list = mine.flatMap(t => {
      if (t.ev?.k === 'start') { name = providers().find(x => x.id === t.ev.provider)?.name || name; return []; }
      return t.ev?.message === 'Stopped.' ? [] : [said(t, name)];
    });
    const parts = p.agents.map(a => ({ a, items: together(p.items.filter(t => t.agent === a.id && (t.prompt !== undefined || t.ev.k === 'text'))) })).filter(x => x.items.length);
    return el('section', { class: 'past', 'data-draft': p.draft }, list,
      parts.length > 0 && el('details', { class: 'parts' }, el('summary', {}, `Lo que dijeron ${plural(parts.length, 'agente', 'agentes')}`),
        parts.map(({ a, items }) => items.map(t => (t.prompt !== undefined ? entry({ k: 'user', text: `${a.name}: ${t.prompt}`, parts: t.parts }) : entry({ k: 'text', text: t.ev.text }, null, a.name))))),
      el('p', { class: 'end' }, `${p.accepted ? 'Aceptado' : 'Descartado'} · ${when(p.at)}`));
  });
}
const when = at => { const d = new Date(at); return d.toDateString() === new Date().toDateString() ? `hoy, ${d.toLocaleTimeString('es', { hour: '2-digit', minute: '2-digit' })}` : d.toLocaleString('es', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }); };
/** The server describes tool calls in English ("3 nodes: Card"); names stay as they are. */
const spanish = (s = '') => s.replace(/^(\d+) nodes?(?=$|:)/, (_, n) => plural(+n, 'capa', 'capas')).replace(/^(\d+) instances?$/, (_, n) => plural(+n, 'instancia', 'instancias')).replace(/^(\d+) components?(?=$|:)/, (_, n) => plural(+n, 'componente', 'componentes')).replace(/^(\S+) into the page$/, '$1 a la página').replace(/^(\S+) into (\S+)$/, '$1 a $2');
const VERB = {
  get_document: 'Lee el documento', get_selection: 'Lee la selección', create_nodes: 'Crea', update_nodes: 'Cambia', move_node: 'Mueve',
  create_instances: 'Pone', make_components: 'Arma componentes', edit_components: 'Edita componentes', delete_nodes: 'Quita', duplicate_node: 'Duplica', share_work: 'Reparte el trabajo:', paint_image: 'Pinta:', play_design: 'Reproduce el diseño', look_at_site: 'Mira la web', reserve_drawings: 'Reserva los dibujos:', scale_drawing: 'Copia el dibujo en otro tamaño:', read_skill: 'Lee la skill', set_tokens: 'Ajusta tokens', inspect_layout: 'Comprueba el resultado', view_design: 'Mira el diseño', list_images: 'Mira tus imágenes', export_html: 'Exporta',
};
/** Agents answer with light markdown: bold and code are shown, anything else stays as text. */
const rich = s => s.split(/(\*\*[^*\n]+\*\*|`[^`\n]+`)/).map(p => (/^\*\*[^*]+\*\*$/.test(p) ? el('strong', {}, p.slice(2, -2)) : /^`[^`]+`$/.test(p) ? el('code', {}, p.slice(1, -1)) : p));
function entry(it, i, name) {
  const who = { user: 'Tú', task: 'El agente principal le pidió', text: name || partner()?.name || state.talks.get(shownTalk)?.provider || 'Agente' }[it.k];
  if (it.k === 'task') return el('details', { class: 'entry task', 'data-i': i }, el('summary', {}, el('b', {}, who), el('span', { class: 'peek' }, it.text)), el('span', { class: 'body' }, rich(it.text)));
  const verb = it.k === 'tool' && (VERB[it.name.split('__').at(-1)] || it.name);
  return el('div', { class: `entry ${it.k}`, ...(i != null && { 'data-i': i }) }, who && el('b', {}, who), it.parts?.length > 0 && sentChips(it.parts, state.talks.get(shownTalk)?.draft), verb && el('span', { class: 'verb' }, verb), el('span', { class: 'body' }, it.k === 'text' ? rich(it.text) : it.text));
}

/** One line that always says what the agent is doing, and for how long. */
function now() {
  const t = current(), n = t?.run && t.now;
  $.now.hidden = !n;
  if (!n) return;
  if (t.waiting) { $.now.textContent = 'Espera a que termine otro agente'; return; }
  const doing = doingNow(n);
  const s = Math.floor((Date.now() - n.since) / 1000), all = Math.floor((Date.now() - (t.began || n.since)) / 1000);
  const text = `${doing}${s > 2 ? ` · ${s} s` : ''}${all > s + 2 ? ` · ${all} s en total` : ''}`;
  if ($.now.textContent !== text) $.now.textContent = text;
}
const doingNow = (n, short) => (n.phase === 'thinking' ? 'Pensando' : n.phase === 'writing' ? 'Escribiendo'
  : n.name === 'create_nodes' ? (short ? 'Dibujando' : n.count ? `Dibujando ${plural(n.count, 'capa', 'capas')}: ${n.last || '…'}` : 'Empieza a dibujar')
    : short ? DOES[n.name] || 'Trabajando' : DOING[n.name] || VERB[n.name] || n.name);
const DOES = { create_instances: 'Dibujando', update_nodes: 'Ajustando', inspect_layout: 'Revisando', view_design: 'Revisando', get_document: 'Leyendo', read_skill: 'Leyendo', share_work: 'Repartiendo', paint_image: 'Pintando', play_design: 'Revisando', look_at_site: 'Mirando la web', reserve_drawings: 'Repartiendo', scale_drawing: 'Dibujando' };
const DOING = { share_work: 'Reparte el trabajo', paint_image: 'Pinta una ilustración', play_design: 'Reproduce el diseño', look_at_site: 'Mira la web que le pasaste', reserve_drawings: 'Reserva los dibujos que se repiten', scale_drawing: 'Copia un dibujo', set_tokens: 'Elige los colores', update_nodes: 'Prepara cambios', create_instances: 'Pone instancias', make_components: 'Arma los componentes', edit_components: 'Edita los componentes', inspect_layout: 'Va a comprobar el resultado', view_design: 'Va a mirar el diseño' };

// ---------- the agents of the draft ----------
const memberRows = new Map(); // key -> the text of its state
function members() {
  const list = team(), n = atWork(state.view), keys = [state.view, ...list.map(a => a.id), partner()?.id, n > 1].join();
  $.team.hidden = !list.length;
  if ($.team.hidden) { memberRows.clear(); $.team.dataset.keys = ''; return; }
  if ($.team.dataset.keys !== keys) {
    const had = $.team.contains(document.activeElement) && document.activeElement.dataset.agent;
    $.team.dataset.keys = keys;
    memberRows.clear();
    $.team.replaceChildren(
      el('div', { class: 'team-head' }, el('h3', {}, plural(list.length + 1, 'agente', 'agentes')), n > 1 && el('button', { type: 'button', class: 'small', onclick: stopAll }, 'Detener todos')),
      ...['', ...list.map(a => a.id)].map(id => {
        const a = list.find(x => x.id === id), say = el('span', { class: 'dim' }), mark = el('i', { 'aria-hidden': 'true' });
        memberRows.set(id, { say, mark });
        return el('button', { type: 'button', class: 'member', 'data-agent': id || 'main', 'aria-current': String((partner()?.id ?? '') === id), title: a ? `Hablar con ${a.name}` : 'Hablar con el principal, que ve todo el borrador', onclick: () => talkTo(id, true) }, mark, el('span', {}, a?.name ?? 'Principal'), say);
      }));
    if (had) $.team.querySelector(`[data-agent="${had}"]`)?.focus();
  }
  for (const [id, { say, mark }] of memberRows) {
    const t = state.talks.get(talkKey(state.view, id)), on = t?.run ? (t.waiting ? 'wait' : 'run') : t?.result || '';
    const text = { run: t?.now ? doingNow(t.now, true) : 'Trabajando', wait: 'En espera', done: 'Listo', stopped: 'Detenido', error: 'Con error', '': '' }[on];
    if (say.textContent !== text) say.textContent = text;
    if (mark.className !== on) mark.className = on;
  }
}
/** Goes on with that agent; `look` also takes the canvas to its screen. */
function talkTo(id, look) {
  picked.set(state.view, id);
  const screen = team().find(a => a.id === id)?.screen;
  if (look && doc()) fit(screen && doc().tree.byId.has(screen) ? [screen] : undefined);
  members(); thread(); contextLine(); buttons(); review();
}
async function stopAll() {
  const draft = state.view;
  for (const t of state.talks.values()) if (t.draft === draft && t.run) t.stopping = true;
  const r = await send({ t: 'agent_stop', draft });
  if (!r.ok) fail(r.error);
}

/** Keeps what the agent draws in view, until the person moves the canvas. */
function keepInView() {
  const t = state.view !== 'main' && talk(state.view), d = doc(), main = state.docs.main;
  if (!t || partner() || !atWork(state.view) || !d || !main || (t.camera && t.camera !== JSON.stringify(state.viewport))) return;
  const box = union(d.res.filter(n => !main.resById.has(n.id))), v = viewRect();
  if (!box) return;
  if (!contains(v, box) || !contains(v, { x: box.x + box.w, y: box.y + box.h })) fit();
  t.camera = JSON.stringify(state.viewport);
}

function intro() {
  $.now.hidden = true;
  $.log.classList.remove('working');
  if (state.past.length) { $.log.append(...past()); open(); if (follow) $.log.scrollTop = $.log.scrollHeight; return; }
  $.log.append(
    el('p', { class: 'lead' }, 'Pídelo y míralo dibujarse.'),
    el('p', { class: 'note' }, 'El agente trabaja en un borrador. El original no cambia hasta que tú lo aceptes. Si pides varias pantallas, las reparte entre varios agentes a la vez.'),
    el('div', { class: 'scene', 'aria-hidden': 'true' }, el('i', { class: 'page' }), el('i', { class: 'yours-now' }), el('i', { class: 'its-draft' })),
    el('ul', { class: 'legend' },
      el('li', {}, el('i', { class: 'key red' }), 'En rojo, lo que haces tú'),
      el('li', {}, el('i', { class: 'key blue' }), 'En azul, lo que propone el agente')));
  if (state.drafts.length) open(); else ideas();
}
function open() {
  blank = !doc()?.nodes.length;
  if (state.drafts.length) $.log.append(el('h3', {}, 'Borradores abiertos'), el('ul', { class: 'drafts' }, state.drafts.map(d =>
    el('li', {}, el('button', { type: 'button', onclick: () => setView(d.id) },
      el('span', {}, d.label || d.id), el('span', { class: 'dim' }, atWork(d.id) ? 'trabajando' : plural(d.ops, 'cambio', 'cambios')))))));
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
  const t = state.view === 'main' ? null : talk(state.view), going = t ? atWork(state.view) : 0, diff = state.diffs[state.view];
  const total = diff ? diff.added.length + diff.changed.length + diff.removed.length : 0;
  $.review.hidden = !t || (!diff && !t.conflict) || (!!going && !total); // nothing to review yet
  if ($.review.hidden) return;
  const focus = $.review.contains(document.activeElement) && document.activeElement.dataset.k;
  const off = state.status !== 'online' || !!going;
  const button = (k, text, cls, onclick, disabled) => el('button', { type: 'button', 'data-k': k, class: cls, disabled, onclick }, text);
  let actions;
  if (asking === t.draft) {
    actions = el('div', { class: 'actions ask', role: 'alert' }, el('p', {}, 'Se perderá todo lo dibujado en el borrador. No se puede deshacer.'),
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
    diff && (total ? changes(diff) : el('p', { class: 'note' }, going ? 'Todavía no hay cambios.' : 'Este borrador no cambia nada del original.')),
    going > 0 && total > 0 && el('p', { class: 'note' }, going > 1 ? 'Podrás aceptar cuando los agentes terminen o los detengas.' : 'Podrás aceptar cuando el agente termine o lo detengas.'),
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
  for (const [key, t] of state.talks) if (!live.has(t.draft) && t.draft !== state.view && !atWork(t.draft)) state.talks.delete(key);
  for (const id of [...state.teams.keys()]) if (!live.has(id) && id !== state.view) { state.teams.delete(id); picked.delete(id); }
}
