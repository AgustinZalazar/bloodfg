// A small design with every kind of motion, for the tests of the player.
const node = (/** @type {any} */ n) => ({ op: 'create', node: n });
const text = (/** @type {string} */ id, /** @type {string} */ parent, /** @type {string} */ value, more = {}) => node({ id, type: 'text', name: id, parent, text: value, ...more });
const box = (/** @type {string} */ id, /** @type {string} */ parent, more = {}) => node({ id, type: 'frame', name: id, parent, sizeH: 'hug', layout: 'col', ...more });

export const transferTest = [
  // Components: a button with a hover, a row that opens, a tab.
  box('btn', '', { x: 3000, w: 120, padX: 10, padY: 10, fill: '#4488cc', name: 'Botón' }), text('btn-t', 'btn', 'Botón', { name: 'Texto' }),
  { op: 'component', id: 'btn' }, { op: 'variants', ids: ['btn'], id: 'btn-set', name: 'Botón', values: ['Estado=normal'] },
  { op: 'variant_new', from: 'btn', id: 'btn-h', variant: 'Estado=al pasar' }, { op: 'update', id: 'btn-h', set: { fill: '#224466', padX: 14 } },
  { op: 'update', id: 'btn', set: { motion: 'hover state [Estado=al pasar] 150ms' } },
  box('row', '', { x: 3000, y: 300, w: 300, padY: 10, fill: '#eeeeee', name: 'Fila' }), text('row-t', 'row', 'Pregunta', { name: 'Pregunta' }),
  { op: 'component', id: 'row' }, { op: 'variants', ids: ['row'], id: 'row-set', name: 'Fila', values: ['Estado=cerrada'] },
  { op: 'variant_new', from: 'row', id: 'row-o', variant: 'Estado=abierta' }, text('row-a', 'row-o', 'La respuesta', { name: 'Respuesta', motion: 'click go help' }),
  { op: 'update', id: 'row', set: { motion: 'click state [Estado=abierta] one 200ms' } }, { op: 'update', id: 'row-o', set: { motion: 'click state [Estado=cerrada] one 200ms' } },
  // A bar with a button inside, used in both screens.
  box('bar', '', { x: 3000, y: 600, w: 800, layout: 'row', gap: 20, padX: 20, padY: 10, fill: '#ffffff', name: 'Barra' }),
  { op: 'instance', component: 'btn', id: 'bar-b', parent: 'bar', set: { motion: 'click open menu down 200ms' } }, { op: 'component', id: 'bar' },
  // Screens.
  box('home', '', { w: 800, gap: 20, name: 'Inicio </script>' }), { op: 'instance', component: 'bar', id: 'bar1', parent: 'home' },
  text('title', 'home', '</script><script>alert(1)</script>', { fontSize: 40, motion: 'load up 300ms' }), text('count', 'home', '1.284.930 ha', { motion: 'view count 500ms' }),
  { op: 'instance', component: 'btn', id: 'cta', parent: 'home', set: { motion: 'click go prices left 200ms' } },
  ...['a', 'b', 'c'].map(k => ({ op: 'instance', component: k === 'a' ? 'row-o' : 'row', id: `q${k}`, parent: 'home' })),
  node({ id: 'win', type: 'frame', name: 'Ventana', parent: 'home', w: 300, h: 100 }), box('track', 'win', { layout: 'row', sizeW: 'hug', gap: 10, fill: '' }),
  ...[0, 1, 2, 3].map(i => node({ id: `card${i}`, type: 'rect', name: 'Tarjeta', parent: 'track', w: 140, h: 100 })),
  node({ id: 'next', type: 'frame', name: 'Siguiente', parent: 'home', w: 40, h: 40, motion: 'click next track 100ms' }),
  box('band', 'home', { layout: 'row', sizeW: 'hug', gap: 30, fill: '', motion: 'loop left 4000ms' }), ...[0, 1, 2].map(i => text(`logo${i}`, 'band', `Logo ${i}`)),
  node({ id: 'tab2', type: 'frame', name: 'Ver el segundo', parent: 'home', w: 40, h: 40, motion: 'click show p2 fade 100ms' }), node({ id: 'tab1', type: 'frame', name: 'Ver el primero', parent: 'home', w: 40, h: 40, motion: 'click show p1' }),
  box('panels', 'home', {}), node({ id: 'p1', type: 'rect', name: 'Uno', parent: 'panels', w: 100, h: 50 }), node({ id: 'p2', type: 'rect', name: 'Dos', parent: 'panels', w: 100, h: 70, visible: false }),
  node({ id: 'lost', type: 'rect', name: 'A ninguna parte', parent: 'home', motion: 'click go gone' }),
  node({ id: 'spacer', type: 'rect', name: 'Espacio', parent: 'home', w: 100, h: 1500, fill: '' }), node({ id: 'low', type: 'rect', name: 'Abajo', parent: 'home', w: 200, h: 100, motion: 'view up 100ms' }),
  box('prices', '', { x: 900, w: 800, fill: '#112233', name: 'Precios' }), { op: 'instance', component: 'bar', id: 'bar2', parent: 'prices' }, text('back', 'prices', 'Volver', { motion: 'click back' }),
  box('menu', '', { x: 1800, w: 300, h: 200, name: 'Menú' }), text('menu-x', 'menu', 'Cerrar', { motion: 'click close' }),
  box('help', '', { x: 2200, w: 400, name: 'Ayuda' }), text('help-t', 'help', 'Ayuda'),
];
