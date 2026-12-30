// `npm run mcp-config -- "<project>"`: creates a draft in a project of the running server, by name or
// id, and prints the settings that connect any MCP client to it. With one project, it is that one.
import { fileURLToPath } from 'node:url';

const project = process.argv.slice(2).filter(a => a !== '--project').join(' ').trim();
const url = `http://127.0.0.1:${Number(process.env.PORT || 4317)}`;
try {
  const page = await fetch(url + '/');
  const cookie = page.headers.getSetCookie().map(c => c.split(';')[0]).join('; ');
  if (!cookie) throw new Error(`${url} did not return the bloodfg page (status ${page.status}).`);
  const res = await (await fetch(url + '/api/mcp-session', { method: 'POST', headers: { cookie, origin: url }, body: JSON.stringify({ project }) })).json();
  if (!res.ok) throw new Error(res.error.code === 'unknown_project' ? `${res.error.message}\nUse: npm run mcp-config -- "<name or id>"` : res.error.message);
  console.error(`Draft "${res.draft}" created in the project "${res.project.name}". Add this to the MCP settings of your AI. It works until the draft is accepted or discarded, or bloodfg restarts.\n`);
  console.log(JSON.stringify({ mcpServers: { bloodfg: {
    command: process.execPath,
    args: [fileURLToPath(new URL('./mcp-stdio.mjs', import.meta.url))],
    env: { BLOODFG_URL: url, BLOODFG_TOKEN: res.token, BLOODFG_DRAFT: res.draft },
  } } }, null, 2));
} catch (e) {
  const err = /** @type {any} */ (e);
  console.error(err.message === 'fetch failed' ? `bloodfg is not running at ${url}. Start it with "npm start" and try again.` : err.message);
  process.exitCode = 1;
}
