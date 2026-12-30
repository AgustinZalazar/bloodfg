// Components, instances and variants (contract section 2). Registered by wasm.mjs.
import assert from 'node:assert/strict';

export function componentTests({ test, engine, ok, bad, apply, create, doc, boxes, state, random }) {
  const FIELDS = ['name', 'x', 'y', 'w', 'h', 'sizeW', 'sizeH', 'fill', 'stroke', 'strokeW', 'radius', 'opacity', 'visible', 'clip', 'layout', 'gap', 'padX', 'padY', 'align', 'justify', 'text', 'fontSize', 'fontWeight', 'lineHeight', 'textAlign', 'icon', 'gradient', 'shadow', 'font', 'image', 'fit', 'motion'];
  const node = (e, id, target) => doc(e, target).nodes.find((n) => n.id === id);
  const by = (e, root, source, target) => { const { nodes } = doc(e, target), inside = new Set([root]); for (const n of nodes) if (inside.has(n.parent)) inside.add(n.id); return nodes.find((n) => inside.has(n.id) && n.source === source); };
  const update = (id, set) => ({ op: 'update', id, set });
  /** What is painted, without ids nor names. */
  const picture = (e, root, target) => { const all = Object.values(boxes(e, target)), inside = new Set([root]); return JSON.stringify(all.filter((n) => inside.has(n.id) || (inside.has(n.parent) && inside.add(n.id))).map(({ id, parent, name, ...n }) => n)); };
  const card = (id, title, more = {}, parent = '') => [
    create({ type: 'frame', id, name: 'Card', parent, w: 200, sizeH: 'hug', layout: 'col', gap: 8, padX: 10, padY: 10, ...more }),
    create({ type: 'text', id: `${id}-t`, name: 'Title', parent: id, text: title }), create({ type: 'icon', id: `${id}-i`, name: 'Icon', parent: id, icon: 'house' }),
  ];
  const main = () => { const e = engine(); ok(apply(e, [...card('c', 'Main'), { op: 'component', id: 'c' }])); return e; };

  /** Every instance matches its component, and a saved copy opens the same. */
  function sound(e, target = 'main') {
    const { nodes } = doc(e, target), ids = new Map(nodes.map((n) => [n.id, n])), kids = (id) => nodes.filter((n) => n.parent === id);
    for (const n of nodes) {
      if (n.component === 'set') {
        const list = kids(n.id), names = list.map((k) => k.variant.split(', ').map((v) => v.split('=')[0]).join());
        assert.ok(list.length && list.every((k) => k.component === 'main' && k.variant && k.name === n.name), `group ${n.id}`);
        assert.ok(new Set(names).size === 1 && new Set(list.map((k) => k.variant)).size === list.length, `variants of ${n.id}`);
      } else if (n.variant) assert.equal(ids.get(n.parent)?.component, 'set', n.id);
      if (!n.source) { assert.equal(n.overrides, ''); continue; }
      assert.equal(n.component, '', n.id);
      const m = ids.get(n.source), root = !ids.get(n.parent)?.source, own = new Set(n.overrides.split(' '));
      assert.ok(m, `${n.id} follows nothing`);
      if (root) { assert.equal(m.component, 'main', n.id); for (let p = ids.get(n.parent); p; p = ids.get(p.parent)) assert.notEqual(p.id, m.id); } else assert.equal(ids.get(n.parent).source, m.parent, n.id);
      for (const f of FIELDS) if (!own.has(f) && !(root && 'xy'.includes(f))) assert.equal(n[f], m[f], `${n.id}.${f}`);
      assert.deepEqual(kids(n.id).map((k) => k.source), kids(m.id).map((k) => k.id), `children of ${n.id}`);
    }
    const { tokens } = doc(e, target), f = engine();
    ok(f.call({ cmd: 'load', file: { version: 1, nodes, tokens } }));
    assert.equal(state(f), state(e, target), 'a saved copy opens the same');
    return nodes;
  }

  test('instances follow their component: fields, size, layout and layers', () => {
    const e = main();
    assert.deepEqual(ok(apply(e, [{ op: 'instance', component: 'c', id: 'a', x: 300, y: 5 }, { op: 'instance', component: 'c' }])).ids, ['a', 'n3']);
    assert.deepEqual([node(e, 'a').x, node(e, 'a').source, by(e, 'a', 'c-t').text], [300, 'c', 'Main']);
    ok(apply(e, [update('c', { w: 260, layout: 'row', fill: '#123456' }), update('c-t', { text: 'New', fontSize: 20 }), create({ type: 'rect', id: 'line', parent: 'c', h: 4 }, 0), { op: 'move', id: 'c-i', parent: 'c', index: 0 }]));
    const a = node(e, 'a');
    assert.deepEqual([a.x, a.w, a.layout, a.fill, by(e, 'a', 'c-t').text, boxes(e).a.w], [300, 260, 'row', '#123456', 'New', 260]);
    assert.deepEqual(doc(e).nodes.filter((n) => n.parent === 'a').map((n) => n.source), ['c-i', 'line', 'c-t']);
    ok(apply(e, [{ op: 'delete', id: 'line' }]));
    assert.equal(doc(e).nodes.filter((n) => n.parent === 'a').length, 2);
    sound(e);
    const before = state(e); for (let i = 0; i < 4; i++) ok(e.call({ cmd: 'undo' })); for (let i = 0; i < 4; i++) ok(e.call({ cmd: 'redo' }));
    assert.equal(state(e), before);
  });

  test('changes of an instance survive those of the component, and reset', () => {
    const e = main();
    ok(apply(e, [{ op: 'instance', component: 'c', id: 'a', parent: '', set: { w: 300 }, overrides: { 'c-t': { text: 'Mine', fill: '#ff0000' }, 'c-i': { icon: 'user' } } }]));
    const t = by(e, 'a', 'c-t').id, i = by(e, 'a', 'c-i').id;
    assert.deepEqual([node(e, 'a').overrides, node(e, t).overrides, node(e, i).overrides], ['w sizeW', 'fill text', 'icon']);
    ok(apply(e, [update('c', { w: 100, radius: 9 }), update('c-t', { text: 'Other', fill: '#00ff00', fontSize: 30 }), update('c-i', { icon: 'heart', w: 40 }), update(i, { visible: false })]));
    assert.deepEqual([node(e, 'a').w, node(e, 'a').radius, node(e, t).text, node(e, t).fill, node(e, t).fontSize, node(e, i).icon, node(e, i).w, node(e, i).visible], [300, 9, 'Mine', '#ff0000', 30, 'user', 40, false]);
    sound(e);
    ok(apply(e, [update(t, { text: 'Other' })])); assert.equal(node(e, t).overrides, 'fill', 'the value of the component is not a change');
    ok(apply(e, [{ op: 'reset', id: t }])); assert.deepEqual([node(e, t).fill, node(e, t).overrides, node(e, i).icon], ['#00ff00', '', 'user']);
    ok(apply(e, [{ op: 'reset', id: 'a' }])); assert.deepEqual([node(e, 'a').w, node(e, 'a').overrides, node(e, i).icon, node(e, i).visible], [100, '', 'heart', true]);
    bad(apply(e, [{ op: 'reset', id: 'c' }]), 'bad_value');
    assert.match(bad(apply(e, [{ op: 'instance', component: 'c', overrides: { zz: { text: 'x' } } }]), 'unknown_node'), /c-t \(Title\)/);
    bad(apply(e, [{ op: 'instance', component: 'c', overrides: { 'c-t': { nope: 1 } } }]), 'bad_request');
  });

  test('the layers of an instance are locked, and a component is not deleted under its instances', () => {
    const e = main();
    ok(apply(e, [{ op: 'instance', component: 'c', id: 'a' }, { op: 'instance', component: 'c', id: 'b' }, create({ type: 'frame', id: 'box' })]));
    const t = by(e, 'a', 'c-t').id, before = state(e);
    for (const op of [create({ type: 'rect', parent: 'a' }), { op: 'move', id: 'box', parent: 'a' }, { op: 'move', id: t, parent: '' }, { op: 'move', id: t, parent: 'a', index: 0 }, { op: 'delete', id: t }, { op: 'duplicate', id: t }, { op: 'component', id: by(e, 'a', 'c-i').id }, { op: 'detach', id: t }, { op: 'swap', id: t, component: 'c' }]) assert.ok(['locked', 'bad_value'].includes(apply(e, [op]).error?.code), JSON.stringify(op));
    assert.match(bad(apply(e, [{ op: 'delete', id: 'c' }]), 'in_use'), /2 instance/); bad(apply(e, [{ op: 'detach', id: 'c' }]), 'in_use');
    bad(apply(e, [{ op: 'component', id: t }]), 'bad_value'); assert.equal(state(e), before);
    const look = picture(e, 'a');
    ok(apply(e, [update(t, { text: 'Mine' }), update(t, { text: 'Main' }), { op: 'delete', id: 'c', detach: true }]));
    assert.equal(picture(e, 'a'), look); assert.deepEqual([node(e, 'c'), node(e, 'a').source, node(e, t).source], [undefined, '', '']);
    ok(e.call({ cmd: 'undo' })); assert.equal(state(e), before);
    ok(apply(e, [{ op: 'detach', id: 'a' }, { op: 'delete', id: 'b' }, { op: 'delete', id: 'c' }])); sound(e);
    // A frame that holds the component and all its instances goes at once.
    const f = main(); ok(apply(f, [create({ type: 'frame', id: 'page' }), { op: 'move', id: 'c', parent: 'page' }, { op: 'instance', component: 'c', parent: 'page' }, { op: 'delete', id: 'page' }])); assert.equal(doc(f).nodes.length, 0);
  });

  test('components inside components, and no cycles', () => {
    const e = main();
    ok(apply(e, [create({ type: 'frame', id: 'list', layout: 'col', sizeH: 'hug', w: 300, x: 500 }), { op: 'instance', component: 'c', id: 'one', parent: 'list', overrides: { 'c-t': { text: 'First' } } }, { op: 'instance', component: 'c', id: 'two', parent: 'list' }, { op: 'component', id: 'list' }, { op: 'instance', component: 'list', id: 'copy', x: 900 }]));
    const first = by(e, by(e, 'copy', 'one').id, by(e, 'one', 'c-t').id).id;
    ok(apply(e, [update(first, { text: 'Deep' }), update('c-t', { text: 'All', fontSize: 40 }), create({ type: 'rect', id: 'r', parent: 'c' })]));
    assert.deepEqual([node(e, first).text, node(e, first).fontSize, by(e, by(e, 'copy', 'two').id, by(e, 'two', 'c-t').id).text], ['Deep', 40, 'All']);
    sound(e);
    bad(apply(e, [{ op: 'instance', component: 'list', parent: 'list' }]), 'cycle'); bad(apply(e, [{ op: 'instance', component: 'list', parent: 'c' }]), 'cycle');
    bad(apply(e, [{ op: 'move', id: 'copy', parent: 'c' }]), 'cycle'); bad(apply(e, [create({ type: 'frame', id: 'w', parent: 'c' }), { op: 'move', id: 'copy', parent: 'w' }]), 'cycle');
    ok(apply(e, [{ op: 'detach', id: 'copy' }]));
    const inner = doc(e).nodes.filter((n) => n.parent === 'copy');
    assert.deepEqual([inner.map((n) => n.source), node(e, first).source, node(e, first).text], [['c', 'c'], 'c-t', 'Deep'], 'what was inside is now a direct instance');
    sound(e);
    ok(apply(e, [{ op: 'delete', id: 'c', detach: true }])); sound(e); assert.equal(node(e, first).text, 'Deep');
  });

  test('swap pairs layers with other names when there is no doubt', () => {
    const e = engine();
    const part = (id, x, kids) => [create({ type: 'frame', id, x, w: 100, h: 40, layout: 'row' }), ...kids.map(([k, type, name, more]) => create({ type, id: k, name, parent: id, ...more })), { op: 'component', id }];
    ok(apply(e, [...part('p', 0, [['p1', 'text', 'Title', { text: 'One' }], ['p2', 'icon', 'Arrow', { icon: 'house' }]]), ...part('q', 200, [['q1', 'text', 'Label', { text: 'Two' }], ['q2', 'icon', 'Mark', { icon: 'house' }]]),
      ...part('z', 400, [['z1', 'text', 'Label', { text: 'Three' }], ['z2', 'text', 'Other', { text: 'Four' }]]),
      { op: 'instance', id: 'i', component: 'p', y: 100, overrides: { p1: { text: 'Mine' }, p2: { icon: 'star' } } }]));
    const kids = () => doc(e).nodes.filter(n => n.parent === 'i').map(n => [n.type, n.source, n.text || n.icon]);
    ok(apply(e, [{ op: 'swap', id: 'i', component: 'q' }])); assert.deepEqual(kids(), [['text', 'q1', 'Mine'], ['icon', 'q2', 'star']]);
    ok(apply(e, [{ op: 'swap', id: 'i', component: 'z' }])); assert.deepEqual(kids(), [['text', 'z1', 'Mine'], ['text', 'z2', 'Four']], 'the same name first, and the rest is not guessed');
    ok(apply(e, [{ op: 'swap', id: 'i', component: 'p' }])); assert.deepEqual(kids(), [['text', 'p1', 'One'], ['icon', 'p2', 'house']], 'two texts for one: in doubt nothing is kept');
    sound(e);
  });
  test('swap keeps the layers with the same name and type', () => {
    const e = main();
    ok(apply(e, [...card('d', 'Second', { fill: '#eeeeee', w: 150, x: 400 }), create({ type: 'text', id: 'd-x', name: 'Extra', parent: 'd', text: 'x' }), { op: 'component', id: 'd' }, { op: 'instance', component: 'c', id: 'a', x: 7, overrides: { 'c-t': { text: 'Mine' }, 'c-i': { opacity: 0.5 } } }]));
    const t = by(e, 'a', 'c-t').id;
    ok(apply(e, [{ op: 'swap', id: 'a', component: 'd' }]));
    assert.deepEqual([node(e, 'a').source, node(e, 'a').x, node(e, 'a').w, node(e, 'a').fill, node(e, t).source, node(e, t).text, by(e, 'a', 'd-x').text, by(e, 'a', 'd-i').opacity], ['d', 7, 150, '#eeeeee', 'd-t', 'Mine', 'x', 1]);
    sound(e); bad(apply(e, [{ op: 'swap', id: 'd', component: 'c' }]), 'bad_value');
  });

  test('duplicate: a copy of a component is an instance of it', () => {
    const e = main();
    ok(apply(e, [{ op: 'duplicate', id: 'c', newId: 'k', dx: 20 }, create({ type: 'frame', id: 'page', w: 900 }), { op: 'move', id: 'c', parent: 'page' }, { op: 'instance', component: 'c', id: 'in', parent: 'page', overrides: { 'c-t': { text: 'Mine' } } }, { op: 'duplicate', id: 'page', newId: 'page2' }]));
    assert.deepEqual([node(e, 'k').source, node(e, 'k').component, node(e, 'k').x], ['c', '', 20]);
    const kids = doc(e).nodes.filter((n) => n.parent === 'page2');
    assert.deepEqual(kids.map((n) => [n.source, n.component]), [['c', ''], ['c', '']]); assert.equal(by(e, kids[1].id, 'c-t').text, 'Mine');
    assert.equal(picture(e, 'page').length, picture(e, 'page2').length); sound(e);
  });

  test('convert: similar pieces become instances and nothing moves', () => {
    const e = engine();
    ok(apply(e, [create({ type: 'frame', id: 'list', layout: 'col', w: 400, sizeH: 'hug', gap: 7 }), ...card('a', 'Ana', { sizeW: 'fill' }, 'list'), create({ type: 'ellipse', id: 'dot', name: 'Dot', parent: 'a', w: 9, h: 9 }),
      ...card('b', 'Benito', { sizeW: 'fill', fill: '#ffeedd' }, 'list'), ...card('z', 'Zoe', { sizeW: 'fill', padX: 30 }, 'list'), update('z-t', { fontSize: 22, name: 'Other name' })]));
    const before = picture(e, 'list'), main = state(e);
    ok(e.call({ cmd: 'draft_new', id: 'd' }));
    ok(apply(e, [{ op: 'component', id: 'a' }, { op: 'convert', id: 'b', component: 'a' }, { op: 'convert', id: 'z', component: 'a' }], { target: 'd' }));
    assert.equal(picture(e, 'list', 'd'), before); assert.equal(state(e), main); sound(e, 'd');
    assert.deepEqual([node(e, 'b', 'd').overrides, node(e, 'b-t', 'd').overrides, node(e, 'z-t', 'd').overrides, node(e, 'z-t', 'd').name], ['fill', 'text', 'text fontSize', 'Title']);
    const diff = ok(e.call({ cmd: 'draft_diff', id: 'd' }));
    assert.deepEqual([diff.changed.sort(), diff.added.length, diff.removed], [['a', 'b', 'z'], 2, []], 'only the outer nodes count as changed; the added ones are hidden');
    const draft = state(e, 'd'); ok(e.call({ cmd: 'draft_accept', id: 'd' })); assert.equal(state(e), draft);
    ok(apply(e, [update('a', { padY: 40, sizeW: 'fixed' }), update('a-i', { icon: 'user' })])); assert.deepEqual([node(e, 'z').padY, node(e, 'z').padX, node(e, 'b-i').icon], [40, 30, 'user']); sound(e);
    ok(apply(e, card('extra', 'x'))); ok(apply(e, [create({ type: 'rect', parent: 'extra' })])); assert.match(bad(apply(e, [{ op: 'convert', id: 'extra', component: 'a' }]), 'bad_value'), /has layers/);
    bad(apply(e, [{ op: 'convert', id: 'a', component: 'a' }]), 'bad_value'); bad(apply(e, [{ op: 'convert', id: 'b', component: 'a' }]), 'bad_value'); bad(apply(e, [{ op: 'convert', id: 'list', component: 'a' }]), 'bad_value');
  });

  test('drafts replay components with the same ids after main changed', () => {
    const e = main();
    ok(apply(e, [{ op: 'instance', component: 'c', id: 'a' }]));
    ok(e.call({ cmd: 'draft_new', id: 'd' }));
    ok(apply(e, [create({ type: 'text', id: 'sub', name: 'Sub', parent: 'c', text: 's' }), { op: 'instance', component: 'c', id: 'b' }], { target: 'd' }));
    const sub = by(e, 'a', 'sub', 'd').id;
    ok(apply(e, [update(sub, { text: 'Mine' })], { target: 'd' }));
    ok(apply(e, [{ op: 'instance', component: 'c', id: 'later' }, update('c', { gap: 30 })]));
    ok(e.call({ cmd: 'draft_accept', id: 'd' }));
    assert.deepEqual([node(e, sub).text, by(e, 'later', 'sub').text, node(e, 'b').gap], ['Mine', 's', 30]); sound(e);
    ok(e.call({ cmd: 'draft_new', id: 'k' })); ok(apply(e, [{ op: 'delete', id: 'later' }, { op: 'delete', id: 'a' }, { op: 'delete', id: 'b' }, { op: 'delete', id: 'c' }], { target: 'k' }));
    ok(apply(e, [{ op: 'instance', component: 'c', id: 'new' }])); const now = state(e); bad(e.call({ cmd: 'draft_accept', id: 'k' }), 'conflict'); assert.equal(state(e), now);
  });

  test('create and load: links that hold are kept, a file with wrong ones is refused', () => {
    const e = main();
    ok(apply(e, [{ op: 'instance', component: 'c', id: 'a', overrides: { 'c-t': { text: 'Mine' } } }]));
    const { nodes } = doc(e), copy = nodes.filter((n) => n.source).map((n) => ({ ...n, id: `x${n.id}`, parent: n.parent && `x${n.parent}`, ...(n.id === 'a' ? { fill: '#abcdef' } : {}) }));
    ok(apply(e, copy.map((n) => create(n)))); assert.deepEqual([node(e, 'xa').source, node(e, 'xa').overrides], ['c', 'fill']); sound(e);
    // In another document there is no such component: the same nodes, on their own.
    const f = engine(); ok(apply(f, copy.map((n) => create(n)))); assert.deepEqual(doc(f).nodes.map((n) => n.source + n.overrides), ['', '', '']); assert.equal(picture(f, 'xa'), picture(e, 'xa'));
    const g = engine(); ok(apply(g, nodes.map((n) => create(n)))); assert.equal(state(g), state(e).replace(/,\{"id":"xa".*\](?=,"tokens")/, ']'));
    const wrong = (change, code = 'bad_value') => bad(engine().call({ cmd: 'load', file: { version: 1, nodes: nodes.map((n) => ({ ...n, ...change[n.id] })), tokens: {} } }), code);
    const t = by(e, 'a', 'c-t').id;
    wrong({ a: { source: 'nope' } }); wrong({ a: { source: 'c-t' } }); wrong({ [t]: { source: 'c' } }); wrong({ [t]: { source: '' } }); wrong({ a: { component: 'main' } }); wrong({ c: { component: '' } }); wrong({ c: { component: 'set' } });
    wrong({ c: { variant: 'A=b' } }); wrong({ [t]: { overrides: 'nope' } }); wrong({ 'c-t': { component: 'main' } }); wrong({ c: { source: 'a', component: '' } });
    // What the instance looks like wins over a stale list of changes.
    const h = engine(); ok(h.call({ cmd: 'load', file: { version: 1, nodes: nodes.map((n) => ({ ...n, overrides: '' })), tokens: {} } })); assert.equal(node(h, t).text, 'Mine'); sound(h);
  });

  // ---------- variants ----------
  const tabs = () => {
    const e = engine(), tab = (id, text, more) => [create({ type: 'frame', id, name: id, parent: 'bar', layout: 'row', sizeW: 'hug', h: 40, align: 'center', padX: 12, ...more }), create({ type: 'text', id: `${id}-t`, name: 'Label', parent: id, text })];
    ok(apply(e, [create({ type: 'frame', id: 'bar', layout: 'row', w: 500, h: 60, gap: 4, fill: '#102030' }), ...tab('on', 'Home', { fill: '#ff0000' }), ...tab('off', 'Orders', { fill: '' }), ...tab('off2', 'Clients', { fill: '' })]));
    return e;
  };
  test('variants: grouping leaves the design as it was', () => {
    const e = tabs(), before = picture(e, 'bar');
    ok(apply(e, [{ op: 'component', id: 'on' }, { op: 'component', id: 'off' }, { op: 'convert', id: 'off2', component: 'off' }, { op: 'variants', id: 'tab', ids: ['on', 'off'], name: 'Tab', values: ['State=on', 'State=off'] }]));
    assert.equal(picture(e, 'bar'), before); sound(e);
    assert.deepEqual([node(e, 'on').parent, node(e, 'on').variant, node(e, 'on').name, node(e, 'tab').component, node(e, 'tab').fill, node(e, 'tab').x], ['tab', 'State=on', 'Tab', 'set', '#102030', 600]);
    assert.deepEqual(doc(e).nodes.filter((n) => n.parent === 'bar').map((n) => n.source), ['on', 'off', 'off']);
    // Changing the variant keeps the text and drops nothing silently.
    const t = by(e, 'off2', 'off-t').id;
    ok(apply(e, [{ op: 'swap', id: 'off2', variant: 'State=on' }])); assert.deepEqual([node(e, 'off2').fill, node(e, t).text, node(e, t).source], ['#ff0000', 'Clients', 'on-t']);
    assert.match(bad(apply(e, [{ op: 'swap', id: 'off2', variant: 'State=idle' }]), 'bad_value'), /State=on \| State=off/); bad(apply(e, [{ op: 'swap', id: 'off2', variant: 'Size=big' }]), 'bad_value');
    ok(apply(e, [{ op: 'instance', component: 'tab', id: 'i1' }, { op: 'instance', component: 'tab', id: 'i2', variant: 'State=off', overrides: { 'off-t': { text: 'Z' } } }])); assert.deepEqual([node(e, 'i1').source, node(e, 'i2').source], ['on', 'off']);
    ok(apply(e, [update('tab', { name: 'Pestaña' })])); assert.deepEqual([node(e, 'on').name, node(e, 'i2').name], ['Pestaña', 'Pestaña']); sound(e);
  });
  test('variants: properties and values', () => {
    const e = tabs(), prop = (o) => apply(e, [{ op: 'property', id: 'tab', ...o }]), all = () => doc(e).nodes.filter((n) => n.parent === 'tab').map((n) => n.variant);
    ok(apply(e, [{ op: 'component', id: 'on' }, { op: 'variants', id: 'tab', ids: ['on'], values: ['State=on'] }, { op: 'variant_new', from: 'on', id: 'v2', variant: 'State=off' }, update('v2', { fill: '#00ff00' })]));
    ok(prop({ name: 'Size', value: 'small' })); assert.deepEqual(all(), ['State=on, Size=small', 'State=off, Size=small']);
    ok(apply(e, [{ op: 'variant_new', from: 'v2', id: 'v3', variant: 'Size=big' }])); assert.equal(node(e, 'v3').fill, '#00ff00');
    bad(apply(e, [{ op: 'variant_new', from: 'v2', variant: 'State=on' }]), 'bad_value'); bad(apply(e, [update('v2', { variant: 'Size=big' })]), 'bad_value'); bad(apply(e, [update('v2', { variant: 'nope' })]), 'bad_value');
    ok(prop({ name: 'State', to: 'Estado' })); ok(prop({ name: 'Size', value: 'big', to: 'grande' })); assert.deepEqual(all(), ['Estado=on, Size=small', 'Estado=off, Size=small', 'Estado=off, Size=grande']);
    ok(apply(e, [{ op: 'instance', component: 'v3', id: 'i', overrides: {} }]));
    bad(prop({ name: 'Size', value: 'grande', delete: true }), 'in_use'); bad(prop({ name: 'Size', delete: true }), 'bad_value'); bad(prop({ name: 'Size', value: 'x', delete: true }), 'bad_value'); bad(prop({ name: 'Size', value: 'x', to: 'y' }), 'bad_value'); bad(prop({ name: 'Nope', to: 'y' }), 'bad_value'); bad(prop({ name: 'Size', to: 'Estado' }), 'bad_value');
    bad(apply(e, [{ op: 'delete', id: 'v3' }]), 'in_use'); sound(e);
    ok(prop({ name: 'Size', value: 'grande', delete: true, detach: true })); assert.deepEqual([all().length, node(e, 'i').source], [2, '']);
    ok(prop({ name: 'Size', delete: true })); assert.deepEqual(all(), ['Estado=on', 'Estado=off']); bad(prop({ name: 'Estado', delete: true }), 'bad_value');
    for (const op of [{ op: 'move', id: 'v2', parent: '' }, create({ type: 'rect', parent: 'tab' }), { op: 'move', id: 'i', parent: 'tab' }, { op: 'duplicate', id: 'v2' }, { op: 'instance', component: 'v2', parent: 'tab' }]) bad(apply(e, [op]), 'locked');
    ok(apply(e, [{ op: 'move', id: 'v2', parent: 'tab', index: 0 }, { op: 'delete', id: 'v2' }])); sound(e);
    ok(apply(e, [{ op: 'variant_new', from: 'on', id: 'v4', variant: 'Estado=off' }, { op: 'detach', id: 'tab' }])); assert.deepEqual([node(e, 'tab'), node(e, 'v4').component, node(e, 'v4').variant, node(e, 'v4').parent], [undefined, 'main', '', '']); sound(e);
    ok(e.call({ cmd: 'undo' })); ok(apply(e, [{ op: 'delete', id: 'on', detach: true }])); assert.equal(node(e, 'tab'), undefined, 'the last variant takes the group'); sound(e);
  });
  test('variants inside another component keep the changes of its instances', () => {
    const e = tabs();
    ok(apply(e, [{ op: 'component', id: 'bar' }, { op: 'instance', component: 'bar', id: 'copy', y: 200 }]));
    const label = by(e, 'copy', 'on-t').id; ok(apply(e, [update(label, { text: 'Mine' }), { op: 'component', id: 'on' }, { op: 'variants', ids: ['on'], values: ['State=on'] }]));
    assert.equal(node(e, label).text, 'Mine'); sound(e);
  });

  for (const seed of [11, 12, 13]) test(`random sequence of components, seed ${seed}`, () => {
    const next = random(seed), e = engine(), pick = (a) => a[next(a.length)] ?? 'nope';
    const past = [state(e)], count = {};
    const some = (nodes) => {
      const any = () => pick(nodes).id ?? 'nope', of = (f) => pick(nodes.filter(f)).id ?? any(), frame = () => (next(4) ? of((n) => n.type === 'frame' && !n.source) : ''), main = () => of((n) => n.component === 'main'), use = () => of((n) => n.source);
      const list = [
        () => create({ type: pick(['frame', 'frame', 'rect', 'text']), parent: frame(), name: pick(['A', 'B', 'C']), x: next(200), w: 50 + next(100) }),
        () => create({ type: 'frame', parent: frame(), layout: pick(['row', 'col', 'none']), sizeW: 'fixed', gap: next(9) }),
        () => create({ type: 'text', parent: main(), name: pick(['A', 'B', 'C']), text: `t${next(99)}` }), () => ({ op: 'component', id: of((n) => n.type === 'frame' && !n.component && !n.source) }),
        () => ({ op: 'instance', component: main(), parent: frame(), x: next(300) }), () => ({ op: 'instance', component: main(), parent: frame(), x: next(300), set: { w: 10 + next(50) } }),
        () => update(use(), pick([{ fill: '#ff0000' }, { visible: !!next(3) }, { x: next(50), w: next(90) }, { name: `N${next(5)}` }])), () => update(any(), pick([{ w: next(200) }, { fill: '#00ff00' }, { layout: pick(['none', 'row', 'col']) }, { sizeW: 'fill' }, { text: `x${next(9)}` }])),
        () => ({ op: 'move', id: any(), parent: frame(), index: next(4) }), () => ({ op: 'move', id: use(), parent: frame() }), () => ({ op: 'delete', id: any(), ...(next(3) ? {} : { detach: true }) }), () => ({ op: 'duplicate', id: any(), dx: 5 }),
        () => ({ op: 'detach', id: next(3) ? use() : of((n) => n.component) }), () => ({ op: 'reset', id: use() }), () => ({ op: 'swap', id: use(), component: main() }), () => ({ op: 'convert', id: of((n) => n.type === 'frame' && !n.component), component: main() }),
        () => { const c = main(), id = `k${next(1e6)}`; return [{ op: 'duplicate', id: c, newId: id, dx: 9 }, { op: 'detach', id }, update(id, { fill: '#0000ff', w: 77 }), { op: 'convert', id, component: c }]; },
        () => ({ op: 'variants', ids: [main(), ...(next(2) ? [main()] : [])] }), () => ({ op: 'variant_new', from: of((n) => n.variant), variant: `Variante=v${next(4)}` }), () => ({ op: 'swap', id: use(), variant: `Variante=v${next(4)}` }),
        () => ({ op: 'property', id: of((n) => n.component === 'set'), name: pick(['Variante', 'P']), ...pick([{ value: `v${next(3)}`, to: `v${next(3)}` }, { value: 'v1' }, { delete: true }, { value: `v${next(3)}`, delete: true, detach: true }]) }),
        () => update(of((n) => n.variant), { variant: `Variante=v${next(5)}` }),
      ];
      return [pick(list)()].flat();
    };
    for (let i = 0; i < 900; i++) {
      const before = past.at(-1), kind = next(14);
      if (kind === 0) {
        const n = Math.min(next(6), past.length - 1);
        for (let k = 1; k <= n; k++) { ok(e.call({ cmd: 'undo' })); assert.equal(state(e), past.at(-1 - k)); }
        for (let k = n - 1; k >= 0; k--) { ok(e.call({ cmd: 'redo' })); assert.equal(state(e), past.at(-1 - k)); }
      } else if (kind === 1) {
        ok(e.call({ cmd: 'draft_new', id: 'dr' }));
        for (let k = 0; k < 5; k++) apply(e, some(doc(e, 'dr').nodes), { target: 'dr' });
        sound(e, 'dr'); const draft = state(e, 'dr'), diff = ok(e.call({ cmd: 'draft_diff', id: 'dr' }));
        assert.equal(state(e), before); ok(e.call({ cmd: 'draft_accept', id: 'dr' })); assert.equal(state(e), draft, 'the replay differs from the draft');
        if (draft !== before) { past.push(draft); assert.ok(diff.added.length + diff.removed.length + diff.changed.length, 'a change that the diff does not tell'); }
      } else {
        const ops = some(doc(e).nodes), op = ops.at(-1), rev = doc(e).rev, r = apply(e, ops), now = state(e);
        const c = count[op.op] ??= [0, 0]; c[r.ok ? 0 : 1]++;
        if (r.ok && r.rev !== rev) past.push(now); else assert.equal(now, before, JSON.stringify(op));
        try { if (i % 4 === 0 || r.ok) sound(e); } catch (err) { throw new Error(`step ${i}, after ${JSON.stringify(ops)}: ${err.message}`); }
        if (doc(e).nodes.length > 400) { ok(apply(e, doc(e).nodes.filter((n) => !n.parent).map((n) => ({ op: 'delete', id: n.id, detach: true })))); past.push(state(e)); }
      }
      if (past.length > 100) past.splice(0, past.length - 100);
    }
    for (const [op, [done]] of Object.entries(count)) assert.ok(done > 0, `${op} never worked: ${JSON.stringify(count)}`);
  });

  test('speed with components', () => {
    const e = engine(), ops = card('c', 'Main');
    for (let i = 0; i < 12; i++) ops.push(create({ type: 'text', parent: 'c', text: `line ${i}` }));
    ok(apply(e, [...ops, { op: 'component', id: 'c' }]));
    for (let k = 0; k < 2; k++) ok(apply(e, Array.from({ length: 100 }, (_, i) => ({ op: 'instance', component: 'c', x: i * 210 }))));
    const time = (n, f) => { const t = []; for (let i = 0; i < n; i++) { const s = performance.now(); f(i); t.push(performance.now() - s); } return t.sort((a, b) => a - b)[n >> 1]; };
    const all = time(30, (i) => ok(apply(e, [update('c-t', { fontSize: 10 + i })]))), one = time(30, (i) => ok(apply(e, [update('n13', { x: i })])));
    console.log(`     ${doc(e).nodes.length} nodes in 200 instances: a change of the component ${all.toFixed(1)} ms, of one instance ${one.toFixed(2)} ms`);
    assert.ok(all < 300);
  });
}
