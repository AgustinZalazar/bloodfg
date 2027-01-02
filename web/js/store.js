// Application state and every conversation with the server. No DOM here.
import { Net } from './net.js';
import { buildTree, chain, topmost } from './tree.js';

const listeners = new Map();
export const on = (names, fn) => names.split(' ').forEach(n => listeners.set(n, [...(listeners.get(n) || []), fn]));
export const emit = (name, data) => (listeners.get(name) || []).forEach(f => f(data));

/** Id of the project of this page, from its address; "" on the start screen. */
export const project = globalThis.location?.pathname.match(/^\/p\/(p[0-9a-f]{12})/)?.[1] ?? '';

export const state = {
  status: 'connecting',
  loadError: null,
  docs: {},               // target -> {rev, nodes, tokens, tree, res, resById}
  diffs: {},              // draft -> {added, removed, changed}
  drafts: [],
  view: 'main',
  selection: new Set(),
  scope: '',              // entered frame
  attached: [],           // ids of the layers added to the chat, see attach.js
  tool: 'select',
  marks: true,
  preview: new Map(),     // id -> {dx, dy, w?, h?, fill?, ...} shown until the engine answers
  viewport: { x: 0, y: 0, z: 1 },
  editing: null,          // id of the text being typed
  providers: null,        // null = asking, [] = none, {error}
  talks: new Map(),       // draft, or draft/agent -> conversation with that agent, see talkKey
  past: [],               // what was said in the drafts that are closed, the oldest first
  teams: new Map(),       // draft -> [{id, name, screen}], the agents that the main one gave a part to
  projects: new Map(),    // id -> what the start screen shows of it
  projectsReady: false,
};

/** The main agent of a draft is "". */
export const talkKey = (draft, agent = '') => (agent ? `${draft}/${agent}` : draft);
/** How many agents of a draft have something to do. */
export const atWork = draft => ['', ...(state.teams.get(draft) || []).map(a => a.id)].filter(a => state.talks.get(talkKey(draft, a))?.run).length;

export const doc = () => state.docs[state.view] || null;
export const readOnly = () => state.view !== 'main';
export const selected = () => { const d = doc(); return d ? [...state.selection].map(id => d.tree.byId.get(id)).filter(Boolean) : []; };

// ---------- errors ----------
const EXPLAIN = {
  offline: 'Sin conexión con el servidor. El cambio no se ha guardado.',
  unknown_node: 'Esa capa ya no existe.',
  unknown_target: 'Ese borrador ya no existe.',
  bad_parent: 'Una capa solo puede ir dentro de un marco.',
  cycle: 'Un marco no puede ir dentro de sí mismo, ni un componente dentro de otro que lo usa.',
  locked: 'Eso lo decide el componente. Edita el principal, o separa la instancia.',
  in_use: 'Ese componente tiene instancias.',
  duplicate_id: 'Ya existe una capa con ese identificador.',
  bad_value: 'El motor no acepta ese valor.',
  limit: 'Se ha alcanzado un límite del documento.',
  conflict: 'El borrador choca con cambios posteriores del original.',
  not_installed: 'Ese agente no está instalado.',
  signed_out: 'El agente no tiene la sesión iniciada.',
  unknown_project: 'Ese proyecto ya no existe.',
  project_trashed: 'Ese proyecto está en la papelera.',
  project_damaged: 'Ese proyecto no se puede abrir.',
  not_saved: 'No se pudo guardar en el otro proyecto. Aquí no ha cambiado nada.',
  engine_crash: 'El motor falló y se ha reiniciado. El original y los borradores se han recuperado.',
};
export const explain = err => ({
  text: EXPLAIN[err?.code] || 'El servidor no pudo completar la acción.',
  detail: err?.message || '',
});
export const notify = (text, extra = {}) => emit('toast', { text, ...extra });
export const fail = err => { const e = explain(err); notify(e.text, { detail: e.detail, bad: true }); };

// ---------- network ----------
const net = new Net({
  query: project && `?p=${project}`,
  onStatus(s) {
    state.status = s;
    emit('status');
    if (s === 'online') hello();
  },
  onPush(m) {
    if (m.t === 'changed') onChanged(m.target, m.rev);
    else if (m.t === 'drafts') setDrafts(m.drafts);
    else if (m.t === 'project') { if (m.project) state.projects.set(m.id, m.project); else state.projects.delete(m.id); emit('projects', m.id); }
    else if (m.t === 'agent') emit('agent-event', m);
    else if (m.t === 'past') { state.past = [...state.past.filter(p => p.draft !== m.past.draft), m.past]; emit('past'); }
    else if (m.t === 'team') { state.teams.set(m.draft, m.agents); emit('team'); }
    else if (m.t === 'guides') { if (!m.id || m.id === project) emit('guides'); }
    else if (m.t === 'error') { fail(m.error); hello(); } // the engine restarted: revisions may start over
  },
});
export const start = () => net.connect();
export const retry = () => net.retry();
export const cmd = req => net.send({ t: 'cmd', req });
export const send = msg => net.send(msg);
/** Something about projects, see `projects` in the contract. */
export const manage = req => net.send({ t: 'projects', req });

async function loadProjects() {
  const r = await manage({ cmd: 'list' });
  if (!r.ok) return;
  state.projects = new Map(r.projects.map(p => [p.id, p]));
  state.projectsReady = true;
  emit('projects');
}

let mainError = null; // why the document could not be read the last time
async function hello() {
  loadProjects();
  if (!project) return;
  state.loadError = null;
  // In this order: what was said is of a draft, and without its draft it would be forgotten.
  const list = cmd({ cmd: 'draft_list' }).then(r => r.ok && setDrafts(r.drafts));
  send({ t: 'talks' }).then(r => r.ok && (state.past = r.past, emit('talks', r.talks)));
  const [ok] = await Promise.all([sync('main', 0, true), list, loadProviders()]);
  if (state.view !== 'main') sync(state.view, 0, true);
  if (!ok && state.status === 'online') { state.loadError = mainError || {}; emit('status'); }
}
export const reload = hello;

export async function loadProviders() {
  state.providers = null; emit('providers');
  const r = await send({ t: 'agents' });
  state.providers = r.ok ? r.providers.map(p => ({ ...p, name: p.name.replace('(not tested)', '(sin probar)') })) : { error: r.error };
  emit('providers');
}

function onChanged(target, rev) {
  if (state.docs[target] || target === state.view) sync(target, rev);
}

function setDrafts(list) {
  state.drafts = list;
  const live = new Set(['main', ...list.map(d => d.id)]);
  for (const id of Object.keys(state.docs)) if (!live.has(id)) { delete state.docs[id]; delete state.diffs[id]; }
  if (!live.has(state.view)) setView('main');
  emit('drafts');
}

// One refresh at a time per target; a newer `rev` arriving meanwhile triggers another pass.
const wanted = new Map(), busy = new Map();
export function sync(target, rev = 0, force = false) {
  const d = state.docs[target];
  if (!force && d && d.rev >= rev) return Promise.resolve(true);
  wanted.set(target, force ? rev : Math.max(wanted.get(target) || 0, rev));
  if (!busy.has(target)) busy.set(target, refresh(target).finally(() => busy.delete(target)));
  return busy.get(target);
}

async function refresh(target) {
  for (let pass = 0; pass < 6; pass++) {
    const [raw, res] = await Promise.all([cmd({ cmd: 'doc', target }), cmd({ cmd: 'resolve', target })]);
    if (!raw.ok || !res.ok) { if (target === 'main') mainError = (raw.ok ? res : raw).error; return false; }
    if (target !== 'main') await loadDiff(target);
    state.docs[target] = {
      rev: Math.min(raw.rev, res.rev), nodes: raw.nodes, tokens: raw.tokens, tree: buildTree(raw.nodes),
      res: res.nodes, resById: new Map(res.nodes.map(n => [n.id, n])),
    };
    if (target === state.view) { prune(); emit('doc'); }
    if (target === 'main' && state.view !== 'main') loadDiff(state.view).then(() => emit('doc'));
    if (state.docs[target].rev >= wanted.get(target)) return true;
  }
  return true;
}

async function loadDiff(id) {
  const r = await cmd({ cmd: 'draft_diff', id });
  if (r.ok) { state.diffs[id] = { added: r.added, removed: r.removed, changed: r.changed }; emit('diff', id); }
}

// ---------- editing ----------
/** Apply ops on main and wait until the new state is on screen. Resolves to the response. */
export async function apply(ops, label) {
  if (!ops.length) return { ok: true, ids: [] };
  if (readOnly()) { sayReadOnly(); return { ok: false, error: { code: 'read_only' } }; }
  const ids = [];
  let last;
  // The contract allows 6000 ops per call; more than that is several undo steps.
  for (let i = 0; i < ops.length; i += 6000) {
    last = await cmd({ cmd: 'apply', target: 'main', label, ops: ops.slice(i, i + 6000) });
    if (!last.ok) { fail(last.error); break; }
    ids.push(...last.ids);
  }
  if (last.ok) await sync('main', last.rev);
  return { ...last, ids };
}

/** Like `apply`, keeping the local preview until the engine's version replaces it. */
export async function commit(ops, label) {
  const mine = state.preview;
  const r = await apply(ops, label);
  if (state.preview === mine) { state.preview = new Map(); emit('paint'); }
  return r;
}

export const sayReadOnly = () =>
  notify('El borrador es solo para revisar. Acéptalo, o vuelve al original para editar.');

export async function history(which) {
  if (readOnly()) return sayReadOnly();
  const r = await cmd({ cmd: which });
  if (!r.ok) return fail(r.error);
  if (!r.done) return notify(which === 'undo' ? 'No hay nada que deshacer.' : 'No hay nada que rehacer.');
  await sync('main', r.rev);
  notify((which === 'undo' ? 'Deshecho' : 'Rehecho') + (r.label ? `: ${r.label}` : '.'), { quiet: true });
}

// ---------- selection and view ----------
export function select(ids, scope) {
  const d = doc();
  state.selection = new Set(ids);
  const first = d?.tree.byId.get([...state.selection][0]);
  if (first) state.scope = first.parent;
  else if (scope !== undefined) state.scope = scope;
  emit('selection');
}

function prune() {
  const { byId } = doc().tree;
  const keep = [...state.selection].filter(id => byId.has(id));
  if (state.scope && !byId.has(state.scope)) state.scope = '';
  if (keep.length !== state.selection.size) select(keep);
}

export const rootsSelected = () => { const d = doc(); return d ? topmost(d.tree, state.selection) : []; };
export const pathOf = id => { const d = doc(); return d ? chain(d.tree, id) : []; };

export async function setView(target) {
  if (state.view === target) return;
  state.view = target;
  state.preview = new Map();
  if (doc()) prune();
  emit('view'); emit('selection'); emit('doc');
  if (!doc()) {
    const ok = await sync(target);
    if (!ok && state.view === target) { fail({ code: 'unknown_target' }); setView('main'); }
  }
}
export const setTool = t => { state.tool = t; emit('tool'); };
export const setViewport = v => { state.viewport = v; emit('viewport'); };
