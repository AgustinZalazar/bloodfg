// Plays the part of an AI CLI. The prompt chooses the behaviour. It draws through the real
// MCP server, started from the config file like a real CLI does.
import fs from 'node:fs';
import { spawn } from 'node:child_process';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const say = o => console.log(JSON.stringify(o));
const args = process.argv.slice(2);
if (args[0] === '--version') { console.log('fake 9.8.7'); process.exit(0); }
if (args[0] === 'login-status') process.exit(fs.existsSync(args[1]) ? 1 : 0);
const at = n => args[args.indexOf(n) + 1];
if (args.includes('--keep')) { // stays open: one request per line
  let n = 0;
  for await (const line of (await import('node:readline')).createInterface({ input: process.stdin })) {
    say({ kind: 'session', id: 'S1' });
    say({ kind: 'text', text: JSON.stringify({ pid: process.pid, n: ++n, args, prompt: JSON.parse(line) }) });
    if (line.includes('hang')) continue;
    say(line.includes('refuse') ? { kind: 'error', error: 'no more quota' } : { kind: 'done' });
  }
  process.exit(0);
}
let prompt = '';
for await (const d of process.stdin) prompt += d;
say({ kind: 'session', id: args.includes('--resume') ? at('--resume') : 'S1' });
if (prompt.startsWith('hang')) {
  const child = spawn(process.execPath, ['-e', 'setInterval(()=>{},1000)'], { stdio: 'ignore' });
  say({ kind: 'text', text: `pids ${process.pid} ${child.pid}` });
  setInterval(() => {}, 1000);
} else if (prompt.startsWith('fail')) {
  console.error('something broke sk-ant-verysecret'); process.exit(3);
} else if (prompt.startsWith('env')) {
  say({ kind: 'text', text: JSON.stringify({ env: Object.keys(process.env), args, cwd: process.cwd(), files: fs.readdirSync('.'), prompt }) }); say({ kind: 'done' });
} else {
  const { mcpServers: { bloodfg } } = JSON.parse(fs.readFileSync(at('--mcp'), 'utf8'));
  const c = new Client({ name: 'fake', version: '1' });
  await c.connect(new StdioClientTransport(bloodfg));
  if (prompt.startsWith('share')) { // lays two screens and gives them away; what follows on the line are the tasks
    const call = async (name, args) => { const r = await c.callTool({ name, arguments: args }); say({ kind: 'text', text: r.content[0].text }); };
    if (!prompt.startsWith('share again')) await call('create_nodes', { nodes: ['one', 'two'].map((id, i) => ({ id, type: 'frame', name: id, x: i * 500, w: 390, h: 800 })) });
    const drawings = prompt.startsWith('share drawings') ? [['pic', 384, 260], ['pic-big', 1200, 600]].map(([id, w, h]) => ({ id, name: 'Lenga', w, h, what: 'red hills' })) : [];
    if (drawings.length) await call('reserve_drawings', { drawings });
    await call('share_work', { drawings: drawings.map(d => d.id), tasks: JSON.parse(prompt.split('\n')[0].replace(/^[^[]*/, '')) });
    await c.close(); say({ kind: 'done' }); process.exit(0);
  }
  if (prompt.startsWith('need')) { // a picture that another agent may have drawn
    const r = await c.callTool({ name: 'reserve_drawings', arguments: JSON.parse(prompt.split('\n')[0].slice(4)) });
    say({ kind: 'text', text: r.content[0].text }); await c.close(); say({ kind: 'done' }); process.exit(0);
  }
  if (prompt.startsWith('Draw the illustrations')) {
    await c.callTool({ name: 'create_nodes', arguments: { nodes: [{ id: 'hill', type: 'frame', name: 'Hill', parent: 'pic', x: 10, y: 20, w: 100, h: 50 }, { id: 'sun', type: 'ellipse', parent: 'hill', x: 4, y: 6, w: 10, h: 10, strokeW: 2 }] } });
    const r = await c.callTool({ name: 'scale_drawing', arguments: { from: 'pic', to: 'pic-big' } });
    say({ kind: 'text', text: prompt }); say({ kind: 'text', text: r.content[0].text }); await c.close(); say({ kind: 'done' }); process.exit(0);
  }
  const input = { nodes: [{ type: 'frame', name: 'From fake AI' }] };
  if (prompt.startsWith('stream')) {
    input.nodes = [
      { id: 'a', type: 'frame', name: 'Panel "}]{"', layout: 'col', gap: 4 }, { type: 'text', name: 'T\\', parent: 'a', text: '[{"x"}]' },
      { type: 'rect', name: 'Bad', parent: 'nope' }, { id: 'b', type: 'rect', name: 'Last', parent: 'a' }];
    say({ kind: 'phase', phase: 'thinking' });
    say({ kind: 'writing', tool: 'mcp__bloodfg__create_nodes' });
    const json = JSON.stringify(input);
    for (let i = 0; i < json.length; i += 7) { say({ kind: 'json', json: json.slice(i, i + 7) }); await new Promise(r => setTimeout(r, 15)); }
    say({ kind: 'written' });
    await new Promise(r => setTimeout(r, 600));
    if (!prompt.includes('invalid')) input.nodes.splice(2, 1);
  }
  say({ kind: 'tool', tool: 'mcp__bloodfg__create_nodes', input });
  await c.callTool({ name: 'create_nodes', arguments: input });
  await c.close();
  say({ kind: 'text', text: 'Hecho.' }); say({ kind: 'done' });
}
