// By hand only, it uses your Claude subscription: node server/test/bench-edit.mjs <document.json> [model] [rounds]
// ONE=1 makes one request a round instead of three. SHORT=1 prints one line each.
// Where the time of a small change goes: login check, start of the CLI, each turn of the model, change on screen, end.
import fs from 'node:fs';
import path from 'node:path';
import { startServer } from '../src/server.mjs';
import claude from '../src/adapters/claude.mjs';
import { client, tmp } from './helpers.mjs';

const [file, model = 'sonnet', rounds = '2'] = process.argv.slice(2);
const cleanup = [], t = { after: f => cleanup.push(f) }, dataDir = tmp();
fs.copyFileSync(file, path.join(dataDir, 'document.json'));
let marks = [], t0 = 0;
const mark = name => marks.push([Math.round(performance.now() - t0), name]);
const adapter = {
  ...claude,
  checkLogin: async exec => { const r = await claude.checkLogin(exec); mark('login ok'); return r; },
  command: o => { mark('launch'); return claude.command(o); },
  parse: m => {
    const e = m.event;
    if (m.type === 'system' && m.subtype === 'init') mark('cli ready');
    else if (e?.type === 'message_start') mark('model answers');
    else if (e?.type === 'content_block_start') mark(`  ${e.content_block.type} ${e.content_block.name?.split('__').at(-1) ?? ''}`.trimEnd());
    else if (e?.type === 'message_delta' && e.usage) mark(`turn ends, out ${e.usage.output_tokens}`);
    else if (m.type === 'result') { const u = m.usage ?? {}; mark(`result, turns ${m.num_turns}, api ${m.duration_api_ms}, in ${u.input_tokens}, cache write ${u.cache_creation_input_tokens}, cache read ${u.cache_read_input_tokens}, out ${u.output_tokens}`); }
    return claude.parse(m);
  },
};
const app = await startServer({ port: 0, dataDir, runTimeoutMs: 3 * 60_000, adapters: [adapter] });
try {
  const cookie = (await fetch(app.url + '/')).headers.getSetCookie()[0].split(';')[0];
  const c = await client(t, { ...app, cookie });
  let draft = '';
  c.ws.on('message', d => { const m = JSON.parse(d); if (m.t === 'changed' && m.target === draft) mark('CHANGE ON SCREEN'); });
  const { nodes } = await c.cmd({ cmd: 'doc' });
  const label = nodes.find(n => n.type === 'text' && n.text === 'Reservar') ?? nodes.find(n => n.type === 'text'), button = label.parent;
  const go = async (name, m) => {
    // Like the editor, which gets the CLI ready while the person writes.
    if (!process.env.COLD) { await c.send({ t: 'agent_warm', provider: 'claude', model, draft: m.draft }); await new Promise(r => setTimeout(r, 3000)); }
    const before = new Map((await c.cmd({ cmd: 'doc', target: m.draft ?? 'main' })).nodes.map((n, i) => [n.id, { ...n, order: i }]));
    marks = []; t0 = performance.now(); draft = m.draft ?? '';
    const r = await c.send({ t: 'agent_run', provider: 'claude', model, ...m });
    if (!r.ok) throw new Error(r.error.message);
    draft = r.draft;
    const end = await c.until(x => x.t === 'agent' && x.run === r.run && ['done', 'error'].includes(x.ev.k), 200_000);
    mark(`end ${end.ev.message ?? 'ok'}`);
    const after = (await c.cmd({ cmd: 'doc', target: draft })).nodes, changed = after.flatMap((n, i) => Object.entries({ ...n, order: i }).filter(([k, v]) => before.get(n.id)?.[k] !== v).map(([k, v]) => `${n.id}.${k}=${v}`));
    const seen = marks.find(x => x[1] === 'CHANGE ON SCREEN')?.[0];
    console.log(`\n== ${name}: on screen ${seen} ms, end ${marks.at(-1)[0]} ms, changed: ${changed.slice(0, 8).join(', ')}${changed.length > 8 ? ` and ${changed.length - 8} more` : ''}${after.length !== before.size ? `, NODES ${before.size} -> ${after.length}` : ''}`);
    if (!process.env.SHORT) console.log(marks.map(x => `${String(x[0]).padStart(7)} ${x[1]}`).join('\n'));
    return r.draft;
  };
  for (let i = 0; i < +rounds; i++) {
    const d = await go('selected', { prompt: 'Cambiá este botón a verde oscuro', selection: [button] });
    if (process.env.ONE) continue;
    await go('follow-up', { prompt: 'Mejor en azul marino', selection: [button], draft: d });
    await go('not selected', { prompt: `Cambiá a rojo el botón "${label.text}"` });
  }
} finally {
  for (const f of cleanup) f();
  await app.close();
  fs.rmSync(dataDir, { recursive: true, force: true });
}
