// By hand only, it uses your Claude subscription: node server/test/real-claude.mjs [model] [prompt] [follow-up]
// Real server, engine and CLI, in a temporary data folder. Draws in a draft and accepts it.
import fs from 'node:fs';
import { startServer } from '../src/server.mjs';
import { client, tmp } from './helpers.mjs';

const [model = 'haiku', prompt = 'Design a login card: title, email and password fields, and a sign in button.', next] = process.argv.slice(2);
const cleanup = [], t = { after: f => cleanup.push(f) };
const dataDir = tmp();
const app = await startServer({ port: 0, dataDir, runTimeoutMs: 6 * 60_000 });
try {
  const cookie = (await fetch(app.url + '/')).headers.getSetCookie()[0].split(';')[0];
  const c = await client(t, { ...app, cookie });
  c.ws.on('message', d => { const m = JSON.parse(d); if (m.t === 'agent') console.log(((performance.now() / 1000).toFixed(1) + 's').padStart(7), JSON.stringify(m.ev).slice(0, 600)); });
  const go = async (text, draft) => {
    const r = await c.send({ t: 'agent_run', provider: 'claude', model, prompt: text, draft });
    if (!r.ok) throw new Error(r.error.message);
    await c.until(m => m.t === 'agent' && m.run === r.run && ['done', 'error'].includes(m.ev.k), 7 * 60_000);
    return r.draft;
  };
  const draft = await go(prompt);
  if (next) await go(next, draft);
  const { nodes, tokens } = await c.cmd({ cmd: 'doc', target: draft });
  const { inspect } = await import('../src/inspect.mjs');
  const report = inspect(nodes, (await c.cmd({ cmd: 'resolve', target: draft })).nodes);
  console.log(`\n${nodes.length} nodes in the draft, tokens ${JSON.stringify(tokens)}\n${report.tree}\nWarnings: ${report.warnings.join('\n') || 'none'}`);
  console.log('main before:', (await c.cmd({ cmd: 'doc' })).nodes.length, 'accept:', JSON.stringify(await c.cmd({ cmd: 'draft_accept', id: draft })), 'main after:', (await c.cmd({ cmd: 'doc' })).nodes.length);
} finally {
  for (const f of cleanup) f();
  await app.close();
  console.log('saved nodes:', JSON.parse(fs.readFileSync(`${dataDir}/projects/${app.work.disk.list()[0].id}/document.json`, 'utf8')).nodes.length);
  fs.rmSync(dataDir, { recursive: true, force: true });
}
