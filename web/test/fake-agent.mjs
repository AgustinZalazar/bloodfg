// Stands in for an AI CLI in tests: edits its draft through the same HTTP door as the real ones.
// The words in the prompt choose what it does: "lento", "falla", "cambia"; otherwise it draws a card.
import fs from 'node:fs';
const { BLOODFG_URL: url, BLOODFG_TOKEN: token, BLOODFG_DRAFT: draft } = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
const say = o => console.log(JSON.stringify(o));
const wait = ms => new Promise(r => setTimeout(r, ms));
const engine = async req => {
  const r = await fetch(`${url}/api/engine`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify(req) });
  const j = await r.json();
  if (!j.ok) { say({ error: j.error.message }); process.exit(0); }
  return j;
};
let prompt = '';
for await (const c of process.stdin) prompt += c;
say({ text: '<img src=x onerror="window.pwned=1"> Voy a mirar el documento.' });
const { nodes } = await engine({ cmd: 'doc', target: draft });
say({ tool: 'mcp__bloodfg__get_document', input: {} });
if (prompt.includes('falla')) { say({ error: 'Límite de uso alcanzado.' }); process.exit(0); }
const apply = ops => engine({ cmd: 'apply', target: draft, label: 'agent', ops });
if (prompt.includes('lento')) {
  for (let i = 0; i < 60; i++) {
    await apply([{ op: 'create', node: { type: 'rect', name: `Paso ${i + 1}`, x: 900 + i * 12, y: 40, w: 8, h: 40 + i * 4, fill: '#7a7f7b' } }]);
    say({ tool: 'mcp__bloodfg__create_nodes', input: { nodes: [{ name: `Paso ${i + 1}` }] } });
    await wait(400);
  }
} else if (prompt.startsWith('Armar componentes')) {
  if (!prompt.includes('make_components once')) say({ text: 'FALTA lo que se repite' });
  await apply([{ op: 'component', id: 'h1', name: 'Hora' }, { op: 'convert', id: 'h0', component: 'h1' }, { op: 'convert', id: 'h2', component: 'h1' }]);
  say({ tool: 'mcp__bloodfg__make_components', input: { components: [{ name: 'Hora' }] } });
  say({ text: 'Las tres horas son ahora un componente.' });
} else if (prompt.includes('cambia')) {
  const title = nodes.find(n => n.id === 'title'), old = nodes.find(n => n.id === 'dot');
  await apply([{ op: 'update', id: 'title', set: { text: `${title.text}!`, fontSize: 30 } }]);
  say({ tool: 'mcp__bloodfg__update_nodes', input: { updates: [{}] } });
  if (old) { await apply([{ op: 'delete', id: 'dot' }]); say({ tool: 'mcp__bloodfg__delete_nodes', input: { ids: ['dot'] } }); }
  say({ text: 'He agrandado el título y quitado el círculo.' });
} else {
  say({ phase: 'thinking' }); await wait(200);
  say({ writing: 'mcp__bloodfg__create_nodes' });
  say({ json: '{"nodes":[{"id":"aviso","type":"frame","name":"Aviso","x":480,"y":80,"w":300,"sizeH":"hug","layout":"col","padX":20,"padY":20},' }); await wait(3000); // long enough for a busy computer; a lost event would never show
  say({ written: true });
  await apply([
    { op: 'create', node: { id: 'aviso', type: 'frame', name: 'Aviso', x: 480, y: 80, w: 300, h: 10, sizeH: 'hug', layout: 'col', gap: 8, padX: 20, padY: 20, radius: 10, fill: '#ffffff' } },
    { op: 'create', node: { type: 'text', name: 'Aviso título', parent: 'aviso', text: 'Mesa confirmada', fontSize: 20, fontWeight: 700 } },
    { op: 'create', node: { type: 'text', name: 'Aviso texto', parent: 'aviso', sizeW: 'fill', text: 'Te esperamos el jueves a las 21:00. Si cambias de planes, avísanos antes de las 18:00.' } },
  ]);
  say({ tool: 'mcp__bloodfg__create_nodes', input: { nodes: [{ name: 'Aviso' }, { name: 'Aviso título' }, { name: 'Aviso texto' }] } });
  await wait(300);
  say({ text: 'He añadido un aviso de confirmación al lado de la pantalla.' });
}
say({ done: true });
