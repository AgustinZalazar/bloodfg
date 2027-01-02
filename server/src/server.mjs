// The local server: web files, and the projects (workspace.mjs) over HTTP and WebSocket.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { EngineHost, fail, loadWasmEngine } from './engine.mjs';
import { contentType, resolveStatic } from './static.mjs';
import { loadAdapters } from './adapters.mjs';
import { closeGuard } from './proc.mjs';
import { MAX_IMAGE, readImage, sheet } from './assets.mjs';
import { DesignRenderer, RenderError } from './render.mjs';
import { isProjectId } from './projects.mjs';
import { newDraftId } from './project.mjs';
import { Refusal } from './refusal.mjs';
import { skillText } from './guides.mjs';
import { buildPlay, playPolicy, RUNTIME } from './play.mjs';
import { embed } from '../../web/js/fonts.js';
import { Workspace } from './workspace.mjs';
import { colorsOf, paintJob, repaint } from './painting.mjs';
import { allowed, lookAt, SiteError, watch } from './site.mjs';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const MAX_BROWSER = 64 * 1024 * 1024;
const MAX_AGENT = 8 * 1024 * 1024;
const RUNTIME_HASH = crypto.createHash('sha256').update(RUNTIME).digest('base64');
/** What a draft-bound token may do, and the field that names the draft in each command. @type {Record<string, 'target' | 'id'>} */
const AGENT_COMMANDS = { apply: 'target', doc: 'target', resolve: 'target', export_html: 'target', draft_diff: 'id' };

/**
 * @param {object} [o]
 * @param {number} [o.port] 0 picks a free one
 * @param {string} [o.dataDir]
 * @param {string} [o.webDir]
 * @param {() => import('./engine.mjs').RawEngine} [o.createEngine] tests only; the default is engine/dist/engine.wasm
 * @param {import('./adapters.mjs').Adapter[]} [o.adapters]
 * @param {(network?: boolean) => Promise<import('./render.mjs').Link>} [o.connect] the browser that draws the pictures for the AIs; the default is an installed one
 * @param {(host: string) => Promise<boolean>} [o.reach] tests only: the hosts that an AI may look at
 * @param {number} [o.runTimeoutMs]
 * @param {number} [o.idleMs] how long an AI that finished waits for the next request
 * @param {number} [o.closeMs] how long an open project that nobody uses waits
 */
export async function startServer(o = {}) {
  const webDir = o.webDir ?? path.join(ROOT, 'web');
  const dataDir = o.dataDir ?? path.join(ROOT, 'data');
  const createEngine = o.createEngine ?? await loadWasmEngine(path.join(ROOT, 'engine/dist/engine.wasm'));

  const browserToken = crypto.randomBytes(32).toString('base64url');
  let port = o.port ?? 4317;
  const cookieName = () => `bloodfg_${port}`; // cookies ignore the port, so two servers must not share a name

  /** Web socket -> the project its page has open, or "" on the start screen. @type {Map<import('ws').WebSocket, string>} */
  const pages = new Map();
  /** @param {any} msg @param {string} [project] only to its editors */
  function broadcast(msg, project) {
    const text = JSON.stringify(msg);
    for (const [ws, id] of pages) if ((project === undefined || id === project) && ws.readyState === ws.OPEN) ws.send(text);
  }
  const work = new Workspace({
    dataDir, createEngine, adapters: o.adapters ?? await loadAdapters(), timeoutMs: o.runTimeoutMs ?? 15 * 60_000, idleMs: o.idleMs, closeMs: o.closeMs,
    url: () => `http://127.0.0.1:${port}`,
    send: (id, msg) => broadcast(msg, id),
    tell: msg => broadcast(msg),
    watching: id => [...pages.values()].filter(x => x === id).length,
  });
  const renderer = new DesignRenderer(webDir, (id, project) => work.rooms.get(project)?.assets.read(id) ?? null, o.connect);

  // ---- access checks ------------------------------------------------------------------
  const hosts = () => [`127.0.0.1:${port}`, `localhost:${port}`];
  const goodHost = (/** @type {http.IncomingMessage} */ r) => hosts().includes((r.headers.host ?? '').toLowerCase());
  const goodOrigin = (/** @type {http.IncomingMessage} */ r) => hosts().some(h => r.headers.origin === `http://${h}`);
  const goodCookie = (/** @type {http.IncomingMessage} */ r) => (r.headers.cookie ?? '').split(';').some(c => {
    const [k, v = ''] = c.trim().split('=');
    return k === cookieName() && same(v, browserToken);
  });

  // ---- HTTP ---------------------------------------------------------------------------
  const server = http.createServer(async (req, res) => {
    /** @param {number} status @param {any} body */
    const json = (status, body) => {
      if (res.headersSent) return;
      res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
      res.end(JSON.stringify(body));
    };
    try {
      if (!goodHost(req)) return json(403, fail('forbidden', 'Unexpected Host header.'));
      const [url, query = ''] = (req.url ?? '/').split('?'), ask = new URLSearchParams(query);
      if (req.method === 'POST') return await post(req, url, ask, json);
      if (req.method !== 'GET' && req.method !== 'HEAD') return json(405, fail('bad_request', 'Method not allowed.'));
      /** @type {string} */
      let page = url;
      const own = url.match(/^\/p\/([^/]+)(?:\/(.*))?$/);
      if (own) {
        const [, id, rest = ''] = own, known = isProjectId(id) && work.disk.entries.has(id);
        if (rest === 'play') {
          if (!known || !goodCookie(req)) return json(404, fail('not_found', 'Not found.'));
          const html = await play(work.use(id), ask);
          res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'cross-origin-resource-policy': 'same-origin', 'referrer-policy': 'no-referrer', 'content-security-policy': playPolicy(RUNTIME_HASH) });
          return res.end(req.method === 'HEAD' ? undefined : html);
        }
        if (rest) {
          const image = !known || !goodCookie(req) ? null
            : rest === 'thumb' ? { type: 'image/webp', body: work.disk.readThumb(id) } : rest.startsWith('assets/') ? readImage(work.disk.path(id), rest.slice(7)) : null;
          if (!image?.body) return json(404, fail('not_found', 'Not found.'));
          res.writeHead(200, { 'content-type': image.type, 'cache-control': 'private, max-age=31536000, immutable', 'x-content-type-options': 'nosniff', 'cross-origin-resource-policy': 'same-origin', 'content-security-policy': "default-src 'none'; sandbox" });
          return res.end(req.method === 'HEAD' ? undefined : image.body);
        }
        if (!known) { res.writeHead(302, { location: '/?falta', 'cache-control': 'no-store' }); return res.end(); }
        page = '/index.html';
      } else if (url === '/index.html') { res.writeHead(302, { location: '/', 'cache-control': 'no-store' }); return res.end(); } // the editor needs a project
      const file = resolveStatic(webDir, page === '/' ? '/home.html' : page);
      if (!file) return json(404, fail('not_found', 'Not found.'));
      const body = fs.readFileSync(file);
      const type = contentType(file);
      /** @type {Record<string, string>} */
      const headers = {
        'content-type': type, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff',
        'cross-origin-resource-policy': 'same-origin', 'referrer-policy': 'no-referrer',
      };
      if (type.startsWith('text/html')) {
        headers['set-cookie'] = `${cookieName()}=${browserToken}; Path=/; HttpOnly; SameSite=Strict`;
        headers['content-security-policy'] = "frame-ancestors 'none'";
      }
      res.writeHead(200, headers);
      res.end(req.method === 'HEAD' ? undefined : body);
    } catch (e) {
      if (e instanceof Refusal) return json(200, e.response());
      const status = /** @type {any} */ (e).status;
      if (!status) console.error(e);
      json(status ?? 500, fail(status ? 'bad_request' : 'internal', status ? /** @type {Error} */ (e).message : 'Internal server error.'));
    }
  });

  /** The page that plays a design, with its fonts and pictures inside: `screen`, and `view` for a draft. @param {import('./project.mjs').Project} p @param {URLSearchParams} ask */
  async function play(p, ask) {
    const doc = p.engine.call({ cmd: 'doc', target: ask.get('view') || 'main' });
    if (!doc.ok) throw new Refusal(doc.error.code, doc.error.message);
    return embed(buildPlay(new EngineHost(createEngine), doc, ask.get('screen') ?? '').html, async (/** @type {string} */ file) => {
      if (file.startsWith('/assets/')) { const f = p.assets.read(file.slice(8)); return f && { type: f.type, base64: f.body.toString('base64') }; }
      const real = resolveStatic(webDir, file);
      return real && { type: contentType(real), base64: fs.readFileSync(real).toString('base64') };
    });
  }

  /** @param {http.IncomingMessage} req @param {string} url @param {URLSearchParams} ask @param {(status: number, body: any) => void} json */
  async function post(req, url, ask, json) {
    const auth = req.headers.authorization;
    // A browser always sends Origin with a POST. A CLI does not, but then it must hold a session token.
    if (req.headers.origin !== undefined ? !goodOrigin(req) : !auth) return json(403, fail('forbidden', 'Unexpected Origin header.'));
    const session = auth === undefined ? null : work.session(auth.replace(/^Bearer /i, '')), draft = session?.draft, agent = session?.agent ?? '';
    if (auth === undefined ? !goodCookie(req) : !draft) {
      return json(401, fail('unauthorized', auth ? 'This bloodfg session has ended (its draft was closed, the run finished or the server restarted).' : 'Open the editor page again to get a new session.'));
    }
    // An agent's token says which project it is; the page says it in the address, `?p=`.
    const project = () => session?.project ?? work.use(ask.get('p'));
    if (url === '/api/engine') {
      const body = await readJson(req, draft ? MAX_AGENT : MAX_BROWSER);
      if (draft) {
        const field = Object.hasOwn(AGENT_COMMANDS, body?.cmd) ? AGENT_COMMANDS[body.cmd] : null;
        if (!field) return json(403, fail('forbidden', `An agent session may only use: ${Object.keys(AGENT_COMMANDS).join(', ')}.`));
        const lost = body.cmd === 'apply' && Array.isArray(body.ops) && body.ops.flatMap((/** @type {any} */ op) => [op?.node, op?.set, ...Object.values(op?.overrides ?? {})]).map((/** @type {any} */ n) => n?.image).find((/** @type {any} */ i) => typeof i === 'string' && i && !session?.project.assets.has(i));
        if (lost) return json(200, fail('bad_value', `There is no image "${lost.slice(0, 40)}". Use an id that list_images returns, or "" for none.`));
        if (body[field] !== draft) return json(403, fail('forbidden', `This session may only work on draft "${draft}": set "${field}" to it.`));
      }
      const { res, notify } = project().run(body, agent);
      json(200, res);
      return notify();
    }
    if (url === '/api/projects' && !session) return json(200, work.manage(await readJson(req, MAX_AGENT)));
    // The start screen drew the thumbnail of the document `k` of a project.
    if (url === '/api/thumb' && !session) {
      const body = await readBody(req, MAX_IMAGE), id = ask.get('p') ?? '';
      work.disk.saveThumb(id, ask.get('k') ?? '', body);
      json(200, { ok: true });
      return work.changed(id);
    }
    // A picture of the draft for its AI: { id? }. See render.mjs.
    if (url === '/api/render' && session) {
      const { id = '' } = await readJson(req, 10_000) ?? {};
      const { engine, id: from } = session.project, doc = engine.call({ cmd: 'doc', target: draft }), res = engine.call({ cmd: 'resolve', target: draft });
      if (!doc.ok || !res.ok) return json(200, doc.ok ? res : doc);
      if (typeof id !== 'string' || (id && !doc.nodes.some((/** @type {any} */ n) => n.id === id))) return json(200, fail('unknown_node', `There is no node "${String(id).slice(0, 80)}". Call get_document to see the ids.`));
      try {
        return json(200, { ok: true, images: await renderer.render(doc.nodes, res.nodes, id, from) });
      } catch (e) {
        if (!(e instanceof RenderError)) console.error(e);
        return json(200, fail('no_picture', e instanceof RenderError ? e.message : 'The picture could not be drawn. Rely on inspect_layout instead.'));
      }
    }
    // The AI of a draft paints a picture for it: see painting.mjs.
    if (url === '/api/paint' && session) {
      const { assets } = session.project;
      let ask = await readJson(req, MAX_AGENT) ?? {};
      if (ask.from !== undefined) {
        const again = repaint(assets.recipe(ask.from), ask);
        if ('error' in again) return json(200, again.error);
        ({ ask } = again);
      }
      const asked = paintJob(ask);
      if ('error' in asked) return json(200, asked.error);
      try {
        const { webp, look } = await renderer.paint(asked.job), added = assets.add(Buffer.from(webp, 'base64'), asked.name);
        if (added.ok) assets.keepRecipe(/** @type {any} */ (added).id, { svg: ask.svg, w: ask.w, h: ask.h, texture: ask.texture, size: ask.size, amount: ask.amount });
        return json(200, added.ok ? { ok: true, id: /** @type {any} */ (added).id, w: asked.job.w, h: asked.job.h, look, colors: colorsOf(ask.svg) } : added);
      } catch (e) {
        if (!(e instanceof RenderError)) console.error(e);
        return json(200, fail('no_picture', e instanceof RenderError ? e.message : 'The picture could not be painted. Design without it.'));
      }
    }
    // The AI of a draft looks at a site that the person wrote in the chat: { url }. See site.mjs.
    if (url === '/api/site' && session) {
      try {
        const page = allowed((await readJson(req, 10_000))?.url, session.project.agents.said(session.draft, agent));
        return json(200, { ok: true, url: page, ...await lookAt(page, o.connect, o.reach) });
      } catch (e) {
        if (!(e instanceof SiteError || e instanceof RenderError)) console.error(e);
        return json(200, fail('no_site', e instanceof SiteError || e instanceof RenderError ? e.message : 'The page could not be seen.'));
      }
    }
    // The person adds a picture (the body is the file), or an AI asks which ones there are.
    if (url === '/api/images') {
      const { assets, id: from } = project();
      if (!session) {
        const name = String(req.headers['x-name'] ?? '');
        let text = '';
        try { text = decodeURIComponent(name); } catch { /* no name */ }
        return json(200, assets.add(await readBody(req, MAX_IMAGE), text));
      }
      const images = assets.list().slice(-24);
      let picture = '';
      if (images.length) {
        const { nodes, res } = sheet(images);
        try { picture = (await renderer.render(nodes, res, '', from))[0].png; } catch (e) { if (!(e instanceof RenderError)) console.error(e); }
      }
      return json(200, { ok: true, images: images.map(({ id, name, w, h }) => ({ id, name, w, h })), picture });
    }
    // The design of a draft while it is played, along its scroll: { id } of a screen.
    if (url === '/api/watch' && session) {
      const { id = '' } = await readJson(req, 10_000) ?? {};
      const html = await play(session.project, new URLSearchParams({ view: session.draft, screen: String(id) }));
      try {
        const { height, pictures } = await watch(html, playPolicy(RUNTIME_HASH), o.connect);
        return json(200, { ok: true, height, pictures });
      } catch (e) {
        if (!(e instanceof SiteError || e instanceof RenderError)) console.error(e);
        return json(200, fail('no_picture', 'The design could not be played here. Rely on inspect_layout and view_design.'));
      }
    }
    // What the person had selected when they sent the request that this session is working on.
    if (url === '/api/selection' && session) return json(200, { ok: true, ids: session.project.agents.selection(session.draft, agent) });
    // The main AI of a draft hands parts of the request to others: { tasks, drawings? }. See agents.mjs.
    if (url === '/api/share' && session) {
      const { tasks, drawings } = await readJson(req, MAX_AGENT) ?? {};
      return json(200, agent ? fail('forbidden', 'Only the main agent can share the work.') : session.project.agents.share(session.draft, tasks, drawings));
    }
    // Room for drawings that several screens show: { drawings }.
    if (url === '/api/drawings' && session) return json(200, session.project.agents.reserve(session.draft, agent, (await readJson(req, MAX_AGENT))?.drawings));
    // The rules and skills of the person, as a text; or, with { skill }, what that one says.
    if (url === '/api/guides' && session) {
      const { skill } = await readJson(req, 10_000, {}), p = session.project;
      return json(200, { ok: true, text: skill === undefined ? p.guides() : skillText(...p.guideLists(), skill) });
    }
    // Used by `npm run mcp-config`: a draft and a token for an AI the user connects by hand.
    if (url === '/api/mcp-session' && !session) {
      const p = work.use(chooseProject(work, (await readJson(req, 10_000, {})).project));
      const { res, notify } = p.run({ cmd: 'draft_new', id: newDraftId(), label: 'External AI' });
      if (!res.ok) return json(200, res);
      json(200, { ok: true, project: { id: p.id, name: p.name }, draft: res.id, token: p.newSession(res.id) });
      return notify();
    }
    json(404, fail('not_found', 'Not found.'));
  }

  // ---- WebSocket ----------------------------------------------------------------------
  const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_BROWSER });
  server.on('upgrade', (req, socket, head) => {
    socket.on('error', () => {});
    const [url, query] = (req.url ?? '').split('?'), page = new URLSearchParams(query).get('p') ?? '';
    const status = !goodHost(req) || !goodOrigin(req) ? '403 Forbidden' : !goodCookie(req) ? '401 Unauthorized' : url !== '/ws' || (page && !isProjectId(page)) ? '404 Not Found' : '';
    if (status) return socket.end(`HTTP/1.1 ${status}\r\nConnection: close\r\n\r\n`);
    wss.handleUpgrade(req, socket, head, ws => {
      pages.set(ws, page); // for as long as it is open: no message can change its project
      ws.on('close', () => { pages.delete(ws); const p = work.rooms.get(page); if (p) p.lastUsed = Date.now(); });
      ws.on('error', () => {});
      ws.on('message', async data => {
        let m;
        try { m = JSON.parse(String(data)); } catch { m = null; }
        const reply = (/** @type {any} */ res) => { if (ws.readyState === ws.OPEN) ws.send(JSON.stringify({ t: 'res', rid: m?.rid ?? null, res })); };
        try {
          switch (m?.t) {
            case 'projects': return reply(work.manage(m.req));
            case 'agents': return reply({ ok: true, providers: await work.pool.providers() });
            case 'talks': { const p = work.use(page); return reply({ ok: true, talks: [...p.talks].map(([draft, items]) => ({ draft, agents: p.drafts.agents(draft), items })), past: p.history.past }); }
            case 'cmd': { const p = work.use(page), { res, notify } = p.watch(m.req) ?? p.run(m.req); reply(res); return notify(); }
            case 'agent_run': {
              const p = work.use(page), { res, begin } = await p.agents.run(m);
              if (res.ok) p.note(res.draft, { run: res.run, ...(m.agent && { agent: m.agent }), prompt: m.prompt, ...(m.attached === true && { parts: p.named(res.draft, m.selection) }) });
              reply(res);
              return begin?.();
            }
            case 'agent_warm': reply({ ok: true }); return await work.use(page).agents.warm(m);
            case 'agent_stop': return reply(work.use(page).agents.stop(m));
            default: return reply(fail('bad_request', 'Unknown message. "t" must be cmd, projects, agents, talks, agent_run, agent_warm or agent_stop.'));
          }
        } catch (e) {
          if (e instanceof Refusal) return reply(e.response());
          console.error(e);
          reply(fail('internal', 'Internal server error.'));
        }
      });
    });
  });

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => resolve(undefined));
  });
  port = /** @type {import('node:net').AddressInfo} */ (server.address()).port;
  // Only now that the port is ours: another bloodfg may be using this data. Nothing can ask before this ends.
  try { work.open(); } catch (e) { await new Promise(r => server.close(r)); throw e; }

  let closed = false;
  return {
    port,
    url: `http://127.0.0.1:${port}`,
    work,
    /** Stops the runs, saves and closes. */
    async close() {
      if (closed) return;
      closed = true;
      let bad;
      try { await work.close(); } catch (e) { bad = e; }
      closeGuard();
      await renderer.close();
      for (const c of wss.clients) c.terminate();
      server.closeAllConnections();
      await new Promise(r => server.close(r));
      if (bad) throw bad;
    },
  };
}

/** @param {string} a @param {string} b */
function same(a, b) {
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

/** @param {http.IncomingMessage} req @param {number} max */
async function readBody(req, max) {
  const chunks = [];
  let size = 0;
  for await (const c of req) {
    size += c.length;
    if (size > max) throw Object.assign(new Error(`The request is larger than ${max} bytes.`), { status: 413 });
    chunks.push(c);
  }
  return Buffer.concat(chunks);
}

/** By id or by name; without either, the only one there is. @param {Workspace} work @param {unknown} which */
function chooseProject(work, which) {
  const all = work.disk.list().filter(e => !e.trashed), low = String(which ?? '').trim().toLowerCase();
  const fits = low ? all.filter(e => e.id === low || e.name.toLowerCase() === low) : all;
  if (fits.length === 1) return fits[0].id;
  const why = !all.length ? 'There are no projects yet. Create one in bloodfg.' : !low ? 'Say which project.' : fits.length ? `There are ${fits.length} projects called "${which}". Use the id.` : `There is no project "${which}".`;
  throw new Refusal('unknown_project', all.length ? `${why}\n${(fits.length ? fits : all).map(e => `  ${e.id}  ${e.name}`).join('\n')}` : why);
}

/** @param {http.IncomingMessage} req @param {number} max @param {any} [none] what an empty body means */
async function readJson(req, max, none) {
  const body = await readBody(req, max);
  if (!body.length && none !== undefined) return none;
  try { return JSON.parse(body.toString('utf8')); } catch { throw Object.assign(new Error('The body is not valid JSON.'), { status: 400 }); }
}
