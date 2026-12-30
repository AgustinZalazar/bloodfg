// The local server: web files, the engine over HTTP and WebSocket, and the AI runs.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { EngineHost, fail, loadWasmEngine } from './engine.mjs';
import { Store } from './store.mjs';
import { contentType, resolveStatic } from './static.mjs';
import { AgentManager } from './agents.mjs';
import { loadAdapters } from './adapters.mjs';
import { LivePreview } from './live.mjs';
import { Assets, MAX_IMAGE, sheet } from './assets.mjs';
import { DesignRenderer, RenderError } from './render.mjs';
import { describe } from './context.mjs';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const MAX_BROWSER = 64 * 1024 * 1024;
const MAX_AGENT = 8 * 1024 * 1024;
/** What a draft-bound token may do, and the field that names the draft in each command. @type {Record<string, 'target' | 'id'>} */
const AGENT_COMMANDS = { apply: 'target', doc: 'target', resolve: 'target', export_html: 'target', draft_diff: 'id' };

/**
 * @param {object} [o]
 * @param {number} [o.port] 0 picks a free one
 * @param {string} [o.dataDir]
 * @param {string} [o.webDir]
 * @param {() => import('./engine.mjs').RawEngine} [o.createEngine] tests only; the default is engine/dist/engine.wasm
 * @param {import('./adapters.mjs').Adapter[]} [o.adapters]
 * @param {number} [o.runTimeoutMs]
 * @param {number} [o.idleMs] how long an AI that finished waits for the next request
 */
export async function startServer(o = {}) {
  const webDir = o.webDir ?? path.join(ROOT, 'web');
  const dataDir = o.dataDir ?? path.join(ROOT, 'data');
  const createEngine = o.createEngine ?? await loadWasmEngine(path.join(ROOT, 'engine/dist/engine.wasm'));

  const browserToken = crypto.randomBytes(32).toString('base64url');
  /** Agent token -> the only draft it may touch. @type {Map<string, string>} */
  const sessions = new Map();
  let port = o.port ?? 4317;
  const cookieName = () => `bloodfg_${port}`; // cookies ignore the port, so two servers must not share a name

  let ready = false;

  // ---- engine -------------------------------------------------------------------------
  const engine = new EngineHost(createEngine, message => {
    if (!ready) return; // opening the saved document: startServer reports it
    console.error(message);
    sessions.clear();
    live.forgetAll();
    agents.stopAll('The engine crashed and the draft was lost.');
    broadcast({ t: 'error', error: { code: 'engine_crash', message } });
    broadcast({ t: 'changed', target: 'main', rev: engine.call({ cmd: 'doc' }).rev ?? 0 });
    sendDrafts();
  });
  const store = new Store(dataDir, engine);
  store.open();
  const assets = new Assets(dataDir);
  const renderer = new DesignRenderer(webDir, id => assets.read(id));
  const live = new LivePreview(engine, createEngine, (target, rev) => broadcast({ t: 'changed', target, rev }));

  function sendDrafts() {
    const res = engine.call({ cmd: 'draft_list' });
    if (res.ok) broadcast({ t: 'drafts', drafts: res.drafts });
  }

  /** @param {string} draft @param {string} why */
  function closeDraft(draft, why) {
    for (const [token, d] of sessions) if (d === draft) sessions.delete(token);
    agents.forget(draft, why);
    live.forget(draft);
  }

  /** Runs a command and returns its response plus the notices to send after it. @param {any} req */
  function run(req) {
    if (!req || typeof req !== 'object' || Array.isArray(req) || typeof req.cmd !== 'string') {
      return { res: fail('bad_request', 'Send a JSON object with a "cmd" string.'), notify() {} };
    }
    const res = engine.call(req);
    const main = () => { store.touch(); broadcast({ t: 'changed', target: 'main', rev: res.rev }); };
    const notify = () => {
      if (!res.ok) return;
      switch (req.cmd) {
        case 'apply': {
          const target = req.target ?? 'main';
          if (target === 'main') return main();
          live.landed(target, req.ops);
          broadcast({ t: 'changed', target, rev: res.rev });
          return sendDrafts(); // its op count changed
        }
        case 'undo': case 'redo': if (res.done) main(); return;
        case 'draft_new': return sendDrafts();
        case 'draft_accept': main(); closeDraft(req.id, 'The draft was accepted.'); return sendDrafts();
        case 'draft_discard': closeDraft(req.id, 'The draft was discarded.'); return sendDrafts();
        case 'load':
          main(); sessions.clear(); live.forgetAll();
          agents.stopAll('Another document was loaded.');
          return sendDrafts();
      }
    };
    return { res, notify };
  }

  /** What a person's editor sees of a draft that is being written: see live.mjs. @param {any} req */
  function watch(req) {
    const res = req && typeof req === 'object' ? live.answer(req) : null;
    return res && { res, notify() {} };
  }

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
      const url = (req.url ?? '/').split('?')[0];
      if (req.method === 'POST') return await post(req, url, json);
      if (req.method !== 'GET' && req.method !== 'HEAD') return json(405, fail('bad_request', 'Method not allowed.'));
      if (url.startsWith('/assets/')) {
        const image = goodCookie(req) ? assets.read(url.slice(8)) : null;
        if (!image) return json(404, fail('not_found', 'Not found.'));
        res.writeHead(200, { 'content-type': image.type, 'cache-control': 'private, max-age=31536000, immutable', 'x-content-type-options': 'nosniff', 'cross-origin-resource-policy': 'same-origin', 'content-security-policy': "default-src 'none'; sandbox" });
        return res.end(req.method === 'HEAD' ? undefined : image.body);
      }
      const file = resolveStatic(webDir, url);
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
      const status = /** @type {any} */ (e).status;
      if (!status) console.error(e);
      json(status ?? 500, fail(status ? 'bad_request' : 'internal', status ? /** @type {Error} */ (e).message : 'Internal server error.'));
    }
  });

  /** @param {http.IncomingMessage} req @param {string} url @param {(status: number, body: any) => void} json */
  async function post(req, url, json) {
    const auth = req.headers.authorization;
    // A browser always sends Origin with a POST. A CLI does not, but then it must hold a session token.
    if (req.headers.origin !== undefined ? !goodOrigin(req) : !auth) return json(403, fail('forbidden', 'Unexpected Origin header.'));
    const draft = auth === undefined ? null : sessions.get(auth.replace(/^Bearer /i, ''));
    if (auth === undefined ? !goodCookie(req) : !draft) {
      return json(401, fail('unauthorized', auth ? 'This bloodfg session has ended (its draft was closed, the run finished or the server restarted).' : 'Open the editor page again to get a new session.'));
    }
    if (url === '/api/engine') {
      const body = await readJson(req, draft ? MAX_AGENT : MAX_BROWSER);
      if (draft) {
        const field = Object.hasOwn(AGENT_COMMANDS, body?.cmd) ? AGENT_COMMANDS[body.cmd] : null;
        if (!field) return json(403, fail('forbidden', `An agent session may only use: ${Object.keys(AGENT_COMMANDS).join(', ')}.`));
        const lost = body.cmd === 'apply' && Array.isArray(body.ops) && body.ops.flatMap((/** @type {any} */ op) => [op?.node, op?.set, ...Object.values(op?.overrides ?? {})]).map((/** @type {any} */ n) => n?.image).find((/** @type {any} */ i) => typeof i === 'string' && i && !assets.has(i));
        if (lost) return json(200, fail('bad_value', `There is no image "${lost.slice(0, 40)}". Use an id that list_images returns, or "" for none.`));
        if (body[field] !== draft) return json(403, fail('forbidden', `This session may only work on draft "${draft}": set "${field}" to it.`));
      }
      const { res, notify } = run(body);
      json(200, res);
      return notify();
    }
    // A picture of the draft for its AI: { id? }. See render.mjs.
    if (url === '/api/render' && draft) {
      const { id = '' } = await readJson(req, 10_000) ?? {};
      const doc = engine.call({ cmd: 'doc', target: draft }), res = engine.call({ cmd: 'resolve', target: draft });
      if (!doc.ok || !res.ok) return json(200, doc.ok ? res : doc);
      if (typeof id !== 'string' || (id && !doc.nodes.some((/** @type {any} */ n) => n.id === id))) return json(200, fail('unknown_node', `There is no node "${String(id).slice(0, 80)}". Call get_document to see the ids.`));
      try {
        return json(200, { ok: true, images: await renderer.render(doc.nodes, res.nodes, id) });
      } catch (e) {
        if (!(e instanceof RenderError)) console.error(e);
        return json(200, fail('no_picture', e instanceof RenderError ? e.message : 'The picture could not be drawn. Rely on inspect_layout instead.'));
      }
    }
    // The person adds a picture (the body is the file), or an AI asks which ones there are.
    if (url === '/api/images') {
      if (!draft) {
        const name = String(req.headers['x-name'] ?? '');
        let text = '';
        try { text = decodeURIComponent(name); } catch { /* no name */ }
        return json(200, assets.add(await readBody(req, MAX_IMAGE), text));
      }
      const images = assets.list().slice(-24);
      let picture = '';
      if (images.length) {
        const { nodes, res } = sheet(images);
        try { picture = (await renderer.render(nodes, res))[0].png; } catch (e) { if (!(e instanceof RenderError)) console.error(e); }
      }
      return json(200, { ok: true, images: images.map(({ id, name, w, h }) => ({ id, name, w, h })), picture });
    }
    // What the person had selected when they sent the request that this session is working on.
    if (url === '/api/selection' && draft) return json(200, { ok: true, ids: agents.selection(draft) });
    // Used by `npm run mcp-config`: a draft and a token for an AI the user connects by hand.
    if (url === '/api/mcp-session' && !draft) {
      const { res, notify } = run({ cmd: 'draft_new', id: newDraftId(), label: 'External AI' });
      if (!res.ok) return json(200, res);
      json(200, { ok: true, draft: res.id, token: newSession(res.id) });
      return notify();
    }
    json(404, fail('not_found', 'Not found.'));
  }

  const newDraftId = () => `d${crypto.randomBytes(4).toString('hex')}`;
  /** @param {string} draft */
  function newSession(draft) {
    const token = crypto.randomBytes(32).toString('base64url');
    sessions.set(token, draft);
    return token;
  }

  // ---- WebSocket ----------------------------------------------------------------------
  const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_BROWSER });
  /** @param {any} msg */
  function broadcast(msg) {
    const text = JSON.stringify(msg);
    for (const c of wss.clients) if (c.readyState === c.OPEN) c.send(text);
  }
  server.on('upgrade', (req, socket, head) => {
    socket.on('error', () => {});
    const status = !goodHost(req) || !goodOrigin(req) ? '403 Forbidden' : !goodCookie(req) ? '401 Unauthorized' : (req.url ?? '').split('?')[0] !== '/ws' ? '404 Not Found' : '';
    if (status) return socket.end(`HTTP/1.1 ${status}\r\nConnection: close\r\n\r\n`);
    wss.handleUpgrade(req, socket, head, ws => {
      ws.on('error', () => {});
      ws.on('message', async data => {
        let m;
        try { m = JSON.parse(String(data)); } catch { m = null; }
        const reply = (/** @type {any} */ res) => { if (ws.readyState === ws.OPEN) ws.send(JSON.stringify({ t: 'res', rid: m?.rid ?? null, res })); };
        try {
          switch (m?.t) {
            case 'cmd': { const { res, notify } = watch(m.req) ?? run(m.req); reply(res); return notify(); }
            case 'agents': return reply({ ok: true, providers: await agents.providers() });
            case 'agent_run': { const { res, begin } = await agents.run(m); reply(res); return begin?.(); }
            case 'agent_warm': reply({ ok: true }); return await agents.warm(m);
            case 'agent_stop': return reply(agents.stop(m.run));
            default: return reply(fail('bad_request', 'Unknown message. "t" must be cmd, agents, agent_run, agent_warm or agent_stop.'));
          }
        } catch (e) {
          console.error(e);
          reply(fail('internal', 'Internal server error.'));
        }
      });
    });
  });

  // ---- AI runs ------------------------------------------------------------------------
  const agents = new AgentManager({
    adapters: o.adapters ?? await loadAdapters(),
    timeoutMs: o.runTimeoutMs ?? 15 * 60_000,
    url: () => `http://127.0.0.1:${port}`,
    openSession: newSession,
    closeSession: token => { sessions.delete(token); },
    hasDraft: id => engine.call({ cmd: 'draft_list' }).drafts?.some((/** @type {any} */ d) => d.id === id) ?? false,
    draftId: newDraftId,
    newDraft: (id, label) => { const { res, notify } = run({ cmd: 'draft_new', id, label }); notify(); return res; },
    emit: (run, draft, ev) => broadcast({ t: 'agent', run, draft, ev }),
    imageCount: () => assets.list().length,
    describe: (draft, selection, prompt, task) => { const d = engine.call({ cmd: 'doc', target: draft }); return d.ok ? describe(d, selection, prompt, task) : ''; },
    idleMs: o.idleMs,
    live,
  });

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => resolve(undefined));
  });
  ready = true;
  port = /** @type {import('node:net').AddressInfo} */ (server.address()).port;

  let closed = false;
  return {
    port,
    url: `http://127.0.0.1:${port}`,
    /** Stops the runs, saves and closes. */
    async close() {
      if (closed) return;
      closed = true;
      const stopped = agents.close();
      store.flush();
      await stopped;
      await renderer.close();
      for (const c of wss.clients) c.terminate();
      server.closeAllConnections();
      await new Promise(r => server.close(r));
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

/** @param {http.IncomingMessage} req @param {number} max */
async function readJson(req, max) {
  const body = await readBody(req, max);
  try { return JSON.parse(body.toString('utf8')); } catch { throw Object.assign(new Error('The body is not valid JSON.'), { status: 400 }); }
}
