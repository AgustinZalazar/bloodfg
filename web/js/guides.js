// The dialog with the rules and skills that every AI gets: of all the projects, or only of this one.
import { state, on, manage, notify, project, explain } from './store.js';
import { el, icon } from './dom.js';

/** `general` and `project` lists of { id, kind, name, when, text, on }, as the server has them. */
export const guides = { general: [], project: [], error: null };
const watching = new Set();
export async function loadGuides() {
  const r = await manage({ cmd: 'guides', ...(project && { id: project }) });
  if (r.ok) Object.assign(guides, { general: r.general, project: r.project, error: null }); else guides.error = r.error;
  for (const f of watching) f();
}
/** Runs `f` now and each time that they change. */
export function watchGuides(f) { watching.add(f); f(); }
on('guides', loadGuides);
on('status', () => { if (state.status === 'online') loadGuides(); });
export const inUse = () => [...guides.general, ...guides.project].filter(g => g.on).length;

const MAX = { rule: 4000, skill: 60_000 };
const EXAMPLES = [
  ['rule', 'Tono', 'Los textos hablan de vos, cortos y sin signos de exclamación.'],
  ['rule', 'Marca', 'El color principal es #0f766e. Los títulos van en Fraunces y el resto en DM Sans.'],
  ['skill', 'Formularios', '- Una sola columna. La etiqueta va siempre arriba del campo.\n- El error va debajo del campo y dice cómo arreglarlo.\n- El botón principal dice lo que hace: «Crear cuenta», no «Enviar».', 'Cuando la pantalla pide datos a la persona'],
];

/** What a SKILL.md or any other text says of itself. */
export function parseSkill(file, name) {
  let text = file.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n'), when = '';
  const head = text.match(/^---\n([^]*?)\n---[ \t]*(?:\n|$)/);
  let title = name.replace(/\.[^.]+$/, '');
  if (head) {
    text = text.slice(head[0].length);
    const field = key => {
      const lines = head[1].split('\n'), i = lines.findIndex(l => l.startsWith(`${key}:`));
      if (i < 0) return '';
      const more = [];
      for (let j = i + 1; j < lines.length && (/^\s+\S/.test(lines[j]) || !lines[j].trim()); j++) more.push(lines[j].trim());
      const first = lines[i].slice(key.length + 1).trim().replace(/^[>|][+-]?$/, '');
      return [first, ...more].join(' ').trim().replace(/^(["'])([^]*)\1$/, '$2').trim();
    };
    title = field('name') || title; when = field('description');
  } else title = text.match(/^#\s+(.+)$/m)?.[1].trim() || title;
  return { name: title.slice(0, 80), when: when.slice(0, 1000), text: text.trim(), more: /(?:\]\(|`)(?!https?:)[\w./-]+\.(?:md|txt|py|js|sh|json)\b/.test(text) };
}

export function openGuides() {
  let now = null, saving = Promise.resolve(true), stuck = false; // now: { id?, kind, scope, was, name, when, text }
  const list = el('div', { class: 'guide-list' }), side = el('div', { class: 'guide-edit' }), said = el('p', { class: 'note', role: 'status' });
  const files = el('input', { type: 'file', accept: '.md,.markdown,.txt', multiple: true, hidden: true, onchange: () => { bring([...files.files]); files.value = ''; } });
  const add = (kind, label) => el('button', { type: 'button', class: 'small', onclick: () => edit({ kind, scope: project ? 'project' : 'general' }) }, icon('plus'), label);
  const d = el('dialog', { class: 'project-dialog guides', 'aria-labelledby': 'guides-title' },
    el('header', {}, el('h2', { id: 'guides-title' }, 'Reglas y skills de diseño'), el('button', { type: 'button', class: 'tool', 'aria-label': 'Cerrar', onclick: leave }, icon('close'))),
    el('div', { class: 'guide-body' },
      el('div', { class: 'guide-side' }, el('div', { class: 'guide-tools' }, add('rule', 'Regla'), add('skill', 'Skill'), el('button', { type: 'button', class: 'small', title: 'Un archivo SKILL.md, o cualquier texto. También puedes soltarlo aquí.', onclick: () => files.click() }, 'Importar…')), list, files),
      side));
  const back = () => { if (d.open) paint(); };
  d.addEventListener('close', () => { watching.delete(back); d.remove(); });
  d.addEventListener('cancel', e => { e.preventDefault(); leave(); });
  d.addEventListener('pointerdown', e => { if (e.target === d) leave(); });
  d.addEventListener('dragover', e => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); d.classList.add('drop'); } });
  d.addEventListener('dragleave', e => { if (!d.contains(e.relatedTarget)) d.classList.remove('drop'); });
  d.addEventListener('drop', e => { e.preventDefault(); d.classList.remove('drop'); bring([...e.dataTransfer.files]); });
  document.body.append(d);
  d.showModal();
  watchGuides(back);
  loadGuides();
  intro();

  const place = scope => (scope === 'project' ? { id: project } : {});
  const problem = err => ({
    duplicate_name: 'Ya hay otra skill con ese nombre.', limit: 'Es demasiado largo, o las reglas encendidas suman demasiado. Las reglas van en cada pedido: lo largo va mejor en una skill.',
    guides_damaged: 'El archivo de las reglas está dañado. No se ha tocado.', unknown_guide: 'Ya no existe: se quitó desde otra ventana.', bad_value: 'Le falta el texto.',
  }[err.code] || explain(err).text);

  /** What was written is kept on leaving it; there is nothing to confirm. Resolves to false if it could not be. */
  function save() {
    return saving = saving.then(async () => {
      const g = now;
      if (!g?.read) return true;
      const next = g.read(), text = next.text.trim(), was = g.was;
      if (!text && !g.id) return true;
      if (was && ['name', 'when', 'text', 'scope'].every(k => was[k] === next[k])) return true;
      const guide = { kind: g.kind, name: next.name.trim() || text.split('\n')[0].replace(/^[#\-*\s]+/, '').slice(0, 40), when: next.when.trim(), text, on: g.on !== false };
      const moved = g.id && next.scope !== was.scope;
      const r = await manage({ cmd: 'guide_put', ...place(next.scope), guide: g.id && !moved ? { id: g.id, ...guide } : guide });
      if (!r.ok) { say(problem(r.error), true); return false; }
      if (moved) await manage({ cmd: 'guide_drop', ...place(was.scope), guide: g.id });
      Object.assign(g, { id: r.guide.id, scope: next.scope, was: { ...next, name: r.guide.name } });
      if (now === g) { g.shown(); say('Guardado. Vale desde el próximo pedido.'); }
      await loadGuides();
      return true;
    });
  }
  function say(text, bad) { said.textContent = text; said.classList.toggle('bad', !!bad); }
  async function leave() {
    if (await save() || stuck) return d.close();
    stuck = true; // it was told why; closing again leaves without it
  }

  async function edit(g) {
    if (!await save()) return;
    say(''); stuck = false;
    now = { ...g, was: g.id ? { name: g.name, when: g.when, text: g.text, scope: g.scope } : null };
    const mine = now, skill = g.kind === 'skill', area = (label, node, hint) => el('label', { class: 'guide-field' }, el('span', {}, label), node, hint && el('small', { class: 'dim' }, hint));
    const name = el('input', { value: g.name ?? '', maxLength: 80, placeholder: skill ? 'Formularios' : 'Tono' });
    const when = el('textarea', { rows: 2, value: g.when ?? '', maxLength: 1000, placeholder: 'Cuando la pantalla pide datos a la persona' });
    const text = el('textarea', { class: 'guide-text', value: g.text ?? '', maxLength: MAX[g.kind], placeholder: skill ? 'Todo lo que la IA tiene que saber para hacerlo bien.' : 'Los textos hablan de vos, cortos y sin signos de exclamación.' });
    let scope = g.scope;
    const scopes = [['project', 'Este proyecto'], ['general', 'Todos los proyectos']].map(([id, label]) => el('button', { type: 'button', 'aria-pressed': String(scope === id), onclick() { scope = id; scopes.forEach((b, i) => b.setAttribute('aria-pressed', String((i === 0) === (id === 'project')))); if (mine.id) save(); } }, label));
    const drop = el('button', { type: 'button', class: 'quiet', onclick: remove }, icon('trash'), 'Quitar');
    now.read = () => ({ name: name.value, when: when.value, text: text.value, scope });
    now.shown = () => { drop.hidden = !mine.id; name.value ||= mine.was?.name ?? ''; };
    now.shown();
    side.replaceChildren(
      el('p', { class: 'note' }, skill ? 'Una skill es una guía larga. La IA ve su nombre y cuándo usarla, y la lee entera solo cuando le sirve.' : 'Una regla va con cada pedido, así que conviene que sea corta.'),
      area('Nombre', name), ...(skill ? [area('Cuándo usarla', when)] : []), area(skill ? 'Guía' : 'Regla', text),
      ...(project ? [el('div', { class: 'guide-field' }, el('span', {}, 'Vale para'), el('div', { class: 'segments' }, scopes))] : []),
      el('div', { class: 'guide-foot' }, drop, said, el('button', { type: 'button', class: 'accept', onclick: save }, 'Guardar')));
    paint();
    if (!g.id) (g.text ? text : name).focus();
  }

  async function remove() {
    const { id, scope, was, kind, on: lit } = now;
    now = null; intro();
    const r = await manage({ cmd: 'guide_drop', ...place(scope), guide: id });
    if (!r.ok) return notify(problem(r.error), { bad: true });
    say(''); await loadGuides();
    side.prepend(el('p', { class: 'guide-gone' }, `Se quitó «${was.name}».`, el('button', { type: 'button', class: 'small', onclick: async e => {
      e.target.disabled = true;
      const r2 = await manage({ cmd: 'guide_put', ...place(scope), guide: { kind, name: was.name, when: was.when, text: was.text, on: lit !== false } });
      if (r2.ok) { await loadGuides(); edit({ ...r2.guide, scope }); } else notify(problem(r2.error), { bad: true });
    } }, 'Deshacer')));
  }

  function intro() {
    side.replaceChildren(
      el('p', { class: 'lead' }, 'Lo que la IA tiene que respetar siempre.'),
      el('p', {}, el('strong', {}, 'Las reglas'), ' van con cada pedido: el tono, la marca, lo que nunca hay que hacer.'),
      el('p', {}, el('strong', {}, 'Las skills'), ' son guías más largas que la IA lee solo cuando le sirven. Puedes importar las que ya tengas como SKILL.md.'),
      el('p', { class: 'note' }, 'Si se contradicen, gana la del proyecto. Lo que escribas en el pedido gana siempre.'),
      el('h3', {}, 'Para empezar'),
      el('ul', { class: 'ideas' }, EXAMPLES.map(([kind, name, text, when]) => el('li', {}, el('button', { type: 'button', onclick: () => edit({ kind, name, text, when, scope: project ? 'project' : 'general' }) }, `${kind === 'rule' ? 'Regla' : 'Skill'}: ${name}`)))));
  }

  function paint() {
    if (guides.error) return list.replaceChildren(el('p', { class: 'note bad' }, problem(guides.error)));
    const row = (g, scope) => el('li', { class: 'guide-row' },
      el('button', { type: 'button', 'aria-current': String(now?.id === g.id), onclick: () => edit({ ...g, scope }) }, el('span', { class: 'guide-name' }, g.name), el('span', { class: 'dim' }, g.kind === 'rule' ? 'Regla' : 'Skill')),
      el('label', { class: 'check switch', title: g.on ? 'Encendida' : 'Apagada' }, el('input', { type: 'checkbox', checked: g.on, 'aria-label': `Usar «${g.name}»`, onchange: async e => {
        const r = await manage({ cmd: 'guide_put', ...place(scope), guide: { id: g.id, on: e.target.checked } });
        if (!r.ok) notify(problem(r.error), { bad: true });
        if (now?.id === g.id && r.ok) now.on = r.guide.on;
        loadGuides();
      } })));
    const group = (title, items, scope, none) => [el('h3', {}, title), items.length ? el('ul', {}, items.map(g => row(g, scope))) : el('p', { class: 'note' }, none)];
    list.replaceChildren(...[
      ...(project ? group('En este proyecto', guides.project, 'project', 'Ninguna todavía.') : []),
      ...group('En todos los proyectos', guides.general, 'general', 'Ninguna todavía.')]);
  }

  async function bring(list) {
    if (!list.length || !await save()) return;
    const scope = project ? 'project' : 'general', done = [];
    let last = null, more = false;
    for (const f of list) {
      if (f.size > 400_000) { notify(`«${f.name}» es demasiado grande para ser una skill.`, { bad: true }); continue; }
      const s = parseSkill(await f.text(), f.name === 'SKILL.md' ? 'Skill' : f.name), old = guides[scope].find(g => g.kind === 'skill' && g.name.toLowerCase() === s.name.toLowerCase());
      const r = await manage({ cmd: 'guide_put', ...place(scope), guide: { kind: 'skill', name: s.name, when: s.when, text: s.text, ...(old && { id: old.id }) } });
      if (!r.ok) { notify(`«${f.name}»: ${r.error.code === 'limit' ? 'es demasiado largo.' : problem(r.error)}`, { bad: true }); continue; }
      done.push(s.name); last = r.guide; more ||= s.more;
      await loadGuides();
    }
    if (!last) return;
    now = null;
    await edit({ ...last, scope });
    say(more ? 'Importada. Menciona otros archivos, que no vienen con ella.' : done.length > 1 ? `${done.length} importadas.` : 'Importada.');
  }
}
