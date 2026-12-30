// A minimal stand-in for engine.wasm, for tests only. No undo, no real text measuring.
const D = { name: '', parent: '', x: 0, y: 0, w: 100, h: 100, sizeW: 'fixed', sizeH: 'fixed', fill: '#ffffff', stroke: '', strokeW: 1, radius: 0, opacity: 1, visible: true, clip: false, layout: 'none', gap: 0, padX: 0, padY: 0, align: 'start', justify: 'start', text: '', fontSize: 16, fontWeight: 400, lineHeight: 1.4, textAlign: 'left' };
class Err extends Error { constructor(code, m) { super(m); this.code = code; } }

export function fakeEngine() {
  const doc = () => ({ rev: 0, nodes: [], tokens: {}, next: 1, ops: [], undo: [] });
  let main = doc();
  const drafts = new Map();
  const get = t => { const d = !t || t === 'main' ? main : drafts.get(t); if (!d) throw new Err('unknown_target', `There is no draft "${t}".`); return d; };
  const find = (d, id) => { const n = d.nodes.find(x => x.id === id); if (!n) throw new Err('unknown_node', `There is no node "${id}".`); return n; };
  const inside = (d, id) => { const s = new Set([id]); for (const n of d.nodes) if (s.has(n.parent)) s.add(n.id); return s; };
  const op = (d, o, prefix) => {
    switch (o.op) {
      case 'create': {
        const id = o.node.id ?? `${prefix}${d.next++}`;
        if (d.nodes.some(n => n.id === id)) throw new Err('duplicate_id', `"${id}" already exists.`);
        if (o.node.parent && find(d, o.node.parent).type !== 'frame') throw new Err('bad_parent', 'Only frames have children.');
        if (o.node.fill?.[0] === '$' && !(o.node.fill.slice(1) in d.tokens)) throw new Err("bad_value", `Unknown token "${o.node.fill}".`);
        const t = o.node.type;
        d.nodes.push({ id, type: t, ...D, clip: t === 'frame', ...(t === 'text' ? { fill: '#111111', w: 0, h: 0, sizeW: 'hug', sizeH: 'hug' } : {}), ...o.node, name: o.node.name ?? t });
        return id;
      }
      case 'update': Object.assign(find(d, o.id), o.set); return o.id;
      case 'move': { const n = find(d, o.id); d.nodes = d.nodes.filter(x => x !== n); n.parent = o.parent; d.nodes.push(n); return o.id; }
      case 'delete': { find(d, o.id); const s = inside(d, o.id); d.nodes = d.nodes.filter(n => !s.has(n.id)); return o.id; }
      case 'duplicate': {
        find(d, o.id); const s = inside(d, o.id), map = new Map();
        for (const n of d.nodes.filter(x => s.has(x.id))) {
          const id = n.id === o.id && o.newId ? o.newId : `${prefix}${d.next++}`; map.set(n.id, id);
          d.nodes.push({ ...n, id, parent: map.get(n.parent) ?? n.parent, x: n.x + (n.id === o.id ? o.dx ?? 0 : 0) });
        }
        return map.get(o.id);
      }
      case 'token_set': d.tokens[o.name] = o.value; return '';
      case 'token_delete': delete d.tokens[o.name]; return '';
      default: throw new Err('bad_request', `Unknown op "${o.op}".`);
    }
  };
  const apply = (d, ops, prefix) => {
    const before = structuredClone({ nodes: d.nodes, tokens: d.tokens, next: d.next });
    try { return ops.map((o, i) => { try { return op(d, o, prefix); } catch (e) { throw new Err(e.code ?? 'bad_request', `Op ${i}: ${e.message}`); } }); } catch (e) { Object.assign(d, before); throw e; }
  };
  const resolve = d => {
    const out = [];
    const walk = (parent, px, py, ph) => {
      let at = 0;
      for (const n of d.nodes.filter(x => x.parent === parent && x.visible)) {
        const w = n.type === 'text' && n.sizeW === 'hug' ? n.text.length * n.fontSize * 0.5 : n.w, h = n.type === 'text' && n.sizeH === 'hug' ? n.fontSize * n.lineHeight : n.h;
        const x = px + (ph && ph.layout !== 'none' ? ph.padX + (ph.layout === 'row' ? at : 0) : n.x), y = py + (ph && ph.layout !== 'none' ? ph.padY + (ph.layout === 'col' ? at : 0) : n.y);
        at += (ph?.layout === 'row' ? w : h) + (ph?.gap ?? 0);
        const c = v => v[0] === '$' ? d.tokens[v.slice(1)] : v;
        out.push({ id: n.id, parent: n.parent, type: n.type, name: n.name, x, y, w, h, fill: c(n.fill), stroke: c(n.stroke), strokeW: n.strokeW, radius: n.radius, opacity: n.opacity, clipRect: null, clips: [],
          ...(n.type === 'text' ? { lines: n.text ? [{ text: n.text, x, y: y + n.fontSize }] : [], fontSize: n.fontSize, fontWeight: n.fontWeight } : {}) });
        walk(n.id, x, y, n);
      }
    };
    walk('', 0, 0, null);
    return out;
  };
  const run = r => {
    switch (r.cmd) {
      case 'apply': { const d = get(r.target); const ids = apply(d, r.ops, d === main ? 'n' : `${r.target}_`); if (d !== main) d.ops.push(...structuredClone(r.ops)); return { rev: ++d.rev, ids }; }
      case 'doc': { const d = get(r.target); return { rev: d.rev, nodes: d.nodes, tokens: d.tokens }; }
      case 'resolve': { const d = get(r.target); return { rev: d.rev, nodes: resolve(d) }; }
      case 'undo': case 'redo': return { rev: main.rev, done: false, label: '' };
      case 'draft_new': if (drafts.has(r.id)) throw new Err('duplicate_id', 'That draft exists.'); drafts.set(r.id, { ...structuredClone(r.file ? { ...doc(), nodes: r.file.nodes, tokens: r.file.tokens } : main), next: 1, ops: [], label: r.label, base: main.rev }); return { id: r.id };
      case 'draft_list': return { drafts: [...drafts].map(([id, d]) => ({ id, label: d.label, baseRev: d.base, ops: d.ops.length })) };
      case 'draft_diff': { const d = get(r.id), m = new Set(main.nodes.map(n => n.id)); return { added: d.nodes.filter(n => !m.has(n.id)).map(n => n.id), removed: [], changed: [] }; }
      case 'draft_accept': { const d = get(r.id); apply(main, d.ops, `${r.id}_`); drafts.delete(r.id); return { rev: ++main.rev }; }
      case 'draft_discard': get(r.id); drafts.delete(r.id); return {};
      case 'save': return { file: { version: 1, nodes: main.nodes, tokens: main.tokens } };
      case 'load': if (r.file?.version !== 1 || !Array.isArray(r.file.nodes)) throw new Err('bad_value', 'Not a bloodfg file.'); main = { ...doc(), rev: main.rev + 1, nodes: r.file.nodes, tokens: r.file.tokens }; drafts.clear(); return { rev: main.rev };
      case 'export_html': find(get(r.target), r.id); return { html: '<!doctype html>' };
      case 'trap': throw new WebAssembly.RuntimeError('unreachable'); // what a broken engine does
      default: throw new Err('bad_request', `Unknown cmd "${r.cmd}".`);
    }
  };
  return { call(json) { try { return JSON.stringify({ ok: true, ...run(JSON.parse(json)) }); } catch (e) { if (e instanceof Err) return JSON.stringify({ ok: false, error: { code: e.code, message: e.message } }); throw e; } } };
}
