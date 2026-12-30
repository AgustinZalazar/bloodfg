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
let prompt = '';
for await (const d of process.stdin) prompt += d;
const at = n => args[args.indexOf(n) + 1];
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
  const input = { nodes: [{ type: 'frame', name: 'From fake AI' }] };
  say({ kind: 'tool', tool: 'mcp__bloodfg__create_nodes', input });
  await c.callTool({ name: 'create_nodes', arguments: input });
  await c.close();
  say({ kind: 'text', text: 'Hecho.' }); say({ kind: 'done' });
}
