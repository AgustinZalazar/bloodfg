// `bloodfg --self-check=<file>`: tries, in the packaged app and with a temporary data folder, the
// parts that are different from `npm start`, writes what happened to the file and ends.
import fs from 'node:fs';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { NODE } from '../server/src/proc.mjs';
import { ROOT } from '../server/src/server.mjs';
import { app } from 'electron';

/** @param {any} server @param {(at?: string) => import('electron').BrowserWindow} open @param {string} file @returns {Promise<boolean>} something failed */
export async function selfCheck(server, open, file) {
  /** @type {Record<string, any>} */
  const said = { version: app.getVersion(), packaged: app.isPackaged, system: `${process.platform} ${process.arch}` };
  let bad = false;
  /** @param {string} name @param {() => Promise<any>} f */
  const check = async (name, f) => {
    try { said[name] = await Promise.race([f(), new Promise((_, no) => { setTimeout(() => no(new Error('it took too long')), 40_000); })]); } catch (e) { bad = true; said[name] = `FAILED: ${/** @type {Error} */ (e).stack}`; }
    fs.writeFileSync(file, JSON.stringify(said, null, 2));
  };
  const { id } = server.work.disk.create('Prueba'), project = server.work.use(id);
  await check('editor', async () => {
    const w = open(`/p/${id}`);
    return w.webContents.executeJavaScript(`(async () => {
      const S = await import('/js/store.js');
      for (const end = Date.now() + 20000; !S.doc(); await new Promise(r => setTimeout(r, 50))) if (Date.now() > end) throw new Error('the document did not open');
      const r = await S.cmd({ cmd: 'apply', label: 'x', ops: [{ op: 'create', node: { id: 'a', type: 'frame', w: 300, h: 200, fill: '#e0213b' } }, { op: 'create', node: { type: 'text', parent: 'a', text: 'Hola' } }] });
      if (!r.ok) throw new Error(r.error.message);
      if (typeof require !== 'undefined' || typeof process !== 'undefined') throw new Error('the page has Node');
      return location.pathname + ' ' + S.doc().nodes.length;
    })()`);
  });
  const draft = project.run({ cmd: 'draft_new', id: 'check', label: 'x' }).res, token = project.newSession(draft.id);
  // As an AI does: its MCP server is this same program working as Node.
  const client = new Client({ name: 'check', version: '1' });
  await check('tools', async () => {
    await client.connect(new StdioClientTransport({ command: NODE.file, args: [path.join(ROOT, 'server/src/mcp-stdio.mjs')], env: { ...NODE.env, BLOODFG_URL: server.url, BLOODFG_TOKEN: token, BLOODFG_DRAFT: draft.id } }));
    return (await client.listTools()).tools.length;
  });
  await check('picture', async () => {
    const { content, isError } = /** @type {any} */ (await client.callTool({ name: 'view_design', arguments: {} })), image = content.find((/** @type {any} */ c) => c.type === 'image');
    if (isError || !image) throw new Error(JSON.stringify(content).slice(0, 500));
    return `${image.mimeType}, ${image.data.length} characters`;
  });
  await client.close().catch(() => {});
  await check('AIs', async () => (await server.work.pool.providers()).map((/** @type {any} */ p) => `${p.name}: ${p.installed ? p.version || 'installed' : 'not found'}`));
  said.ok = !bad;
  fs.writeFileSync(file, JSON.stringify(said, null, 2));
  return bad;
}
