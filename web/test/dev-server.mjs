// Test server: the real one, with temporary data and a fake AI. node web/test/dev-server.mjs [port] [layers]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer, ROOT } from '../../server/src/server.mjs';
import { loadWasmEngine } from '../../server/src/engine.mjs';
import { fakeEngine } from '../../server/test/fake-engine.mjs';

const script = fileURLToPath(new URL('./fake-agent.mjs', import.meta.url));
const fake = {
  id: 'fake', name: 'Agente de prueba', bin: 'node', loginHint: 'fake login', models: ['rápido', 'fino'], tested: true,
  command: ({ mcp, file }) => ({ args: [script, file('env.json', JSON.stringify(mcp.env))] }),
  parse: m => [m],
};
const missing = { ...fake, id: 'nada', name: 'Otro agente', bin: 'bloodfg-no-existe', loginHint: 'otro login' };

const seed = [
  { op: 'token_set', name: 'vino', value: '#7b2436' }, { op: 'token_set', name: 'crema', value: '#f6f1e7' },
  { op: 'create', node: { id: 'screen', type: 'frame', name: 'Reserva', x: 0, y: 0, w: 390, h: 600, fill: '$crema' } },
  { op: 'create', node: { id: 'title', type: 'text', parent: 'screen', name: 'Título', x: 24, y: 40, text: 'Reserva tu mesa', fontSize: 28, fontWeight: 700 } },
  { op: 'create', node: { id: 'row', type: 'frame', parent: 'screen', name: 'Horas', x: 24, y: 120, w: 342, h: 60, layout: 'row', gap: 12, padX: 12, padY: 10, align: 'center', radius: 8 } },
  ...['20:00', '20:30', '21:00'].map((t, i) => ({ op: 'create', node: { id: `h${i}`, type: 'frame', parent: 'row', name: `Hora ${t}`, w: 80, h: 40, radius: 6, layout: 'row', align: 'center', justify: 'center', fill: i ? '#ece4d4' : '$vino' } })),
  ...['20:00', '20:30', '21:00'].map((t, i) => ({ op: 'create', node: { id: `t${i}`, type: 'text', parent: `h${i}`, name: t, text: t, fill: i ? '#111111' : '#ffffff' } })),
  { op: 'create', node: { id: 'dot', type: 'ellipse', parent: 'screen', name: 'Sello', x: 270, y: 440, w: 160, h: 160, fill: '$vino', opacity: 0.2 } },
  { op: 'create', node: { id: 'box', type: 'rect', parent: 'screen', name: 'Nota', x: 24, y: 220, w: 200, h: 90, fill: '', stroke: '$vino', strokeW: 2, radius: 6 } },
];

export const PROJECT = 'p0000000000aa'; // always the same, so that a page finds it in a server that started again

/** `url` is the editor with the project, `home` the start screen. `none`: without any project. `dataDir`: with what is there. */
export async function testServer({ port = 0, layers = 0, empty = false, none = false, dataDir: given = '' } = {}) {
  const dataDir = given || fs.mkdtempSync(path.join(os.tmpdir(), 'bloodfg-web-'));
  const wasm = path.join(ROOT, 'engine/dist/engine.wasm'), real = fs.existsSync(wasm) && !process.env.FAKE_ENGINE;
  const make = real ? await loadWasmEngine(wasm) : fakeEngine;
  const content = () => {
    const e = make();
    const run = ops => { const r = JSON.parse(e.call(JSON.stringify({ cmd: 'apply', label: 'seed', ops }))); if (!r.ok) throw new Error(r.error.message); };
    if (!empty) run(seed);
    for (let i = 0; i < layers; i += 500) {
      run(Array.from({ length: Math.min(500, layers - i) }, (_, k) => ({ op: 'create', node: { type: ['rect', 'ellipse', 'text'][(i + k) % 3], x: 500 + ((i + k) % 50) * 60, y: Math.floor((i + k) / 50) * 60, w: 48, h: 48, text: 'Capa', radius: 4 } })));
    }
    return JSON.parse(e.call(JSON.stringify({ cmd: 'save' }))).file;
  };
  if (!none && !given) {
    const dir = path.join(dataDir, 'projects', PROJECT);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'document.json'), JSON.stringify(content()));
    fs.writeFileSync(path.join(dir, 'project.json'), JSON.stringify({ version: 1, name: 'La Taberna', created: Date.now() }));
  }
  const app = await startServer({ port, dataDir, createEngine: make, adapters: [fake, missing] });
  return { ...app, url: `${app.url}/p/${PROJECT}`, home: app.url, dataDir, real, async close() { await app.close(); if (!given) fs.rmSync(dataDir, { recursive: true, force: true }); } };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const app = await testServer({ port: Number(process.argv[2] || 4401), layers: Number(process.argv[3] || 0) });
  console.log(`${app.url} (${app.real ? 'wasm' : 'fake'} engine)`);
  for (const s of ['SIGINT', 'SIGTERM', 'SIGBREAK']) process.on(s, () => app.close().then(() => process.exit(0)));
}
