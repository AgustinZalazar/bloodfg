// Pictures of the design for the AIs. An installed Chrome or Edge, without a window and with a
// temporary profile, runs the editor's own web/js/render.js, so the picture is what the canvas shows.
//
// Document content is untrusted. It only enters the page as data that is painted on a canvas, never
// as HTML or code, and every request the page makes is answered from web/ here or refused.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { childEnv, findCommand, guardRun, killTree } from './proc.mjs';
import { contentType, resolveStatic } from './static.mjs';

const ORIGIN = 'http://bloodfg.invalid'; // never resolves: only the interception below answers it
const IDLE_MS = 60_000;
const TIMEOUT_MS = 20_000;
/** Limits of one picture: an AI does not see more than this anyway. */
const MAX_W = 1400, MAX_H = 1500, MAX_TILES = 3, MAX_SCALE = 2;
const MAX_BYTES = 3_500_000;
const CSP = "default-src 'none'; script-src 'self'; font-src 'self'; img-src 'self' blob:; connect-src 'none'; form-action 'none'; base-uri 'none'";
const HTML = '<!doctype html><meta charset="utf-8"><title>bloodfg</title><script type="module" src="/page.js"></script>';
const SCRIPT = `import { state } from '/js/store.js';
import { Renderer } from '/js/render.js';
import { buildTree } from '/js/tree.js';
import { imagesFrom } from '/js/images.js';
import { paintSvg } from '/js/svg-paint.js';
window.paintSvg = paintSvg;
window.paintDesign = async ({ nodes, res, tiles, images }) => {
  imagesFrom(images);
  const d = { res, tree: buildTree(nodes), resById: new Map(res.map(n => [n.id, n])) };
  const out = [];
  for (const t of tiles) {
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(t.w * t.scale)); canvas.height = Math.max(1, Math.round(t.h * t.scale));
    const r = new Renderer(canvas);
    r.dpr = 1;
    await r.ready?.(d);
    state.viewport = { x: -t.x * t.scale, y: -t.y * t.scale, z: t.scale };
    r.ctx.fillStyle = '#b4b6b3'; r.ctx.fillRect(0, 0, canvas.width, canvas.height);
    r.ctx.setTransform(t.scale, 0, 0, t.scale, -t.x * t.scale, -t.y * t.scale);
    r.nodes(d, { x: t.x, y: t.y, w: t.w, h: t.h });
    out.push(canvas.toDataURL('image/png').split(',')[1]);
  }
  return out;
};`;

/** Problems the AI can read. */
export class RenderError extends Error {}

/** @returns {string | null} an installed Chromium browser */
export function findBrowser(env = process.env) {
  if (env.BLOODFG_BROWSER !== undefined) return env.BLOODFG_BROWSER && fs.existsSync(env.BLOODFG_BROWSER) ? env.BLOODFG_BROWSER : null;
  const dirs = [env.ProgramFiles, env['ProgramFiles(x86)'], env.LOCALAPPDATA].filter(Boolean);
  const files = [
    ...['Google/Chrome/Application/chrome.exe', 'Microsoft/Edge/Application/msedge.exe', 'Chromium/Application/chrome.exe'].flatMap(f => dirs.map(d => path.join(/** @type {string} */ (d), f))),
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
  ];
  return files.find(f => fs.existsSync(f))
    ?? ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser', 'microsoft-edge'].map(n => findCommand(n)?.file).find(Boolean) ?? null;
}

/**
 * How a box is cut into pictures: readable, but at most MAX_TILES of them.
 * @param {{ x: number, y: number, w: number, h: number }} b
 */
export function tilesFor(b) {
  let scale = Math.min(MAX_SCALE, MAX_W / b.w);
  if (b.h * scale > MAX_H) scale = Math.max(Math.min(1, MAX_W / b.w), Math.min(scale, MAX_H / b.h));
  scale = Math.min(scale, MAX_H * MAX_TILES / b.h);
  const count = Math.max(1, Math.ceil(b.h * scale / MAX_H - 0.001)), h = b.h / count;
  return Array.from({ length: count }, (_, i) => ({ x: b.x, y: b.y + i * h, w: b.w, h, scale }));
}

/**
 * A browser that takes commands of the DevTools protocol.
 * @typedef {object} Link
 * @property {boolean} [isPage] it is already one page, not a whole browser
 * @property {(message: any) => void} send
 * @property {(message: any) => void} onmessage set by whoever uses it
 * @property {(why: string) => void} onclose set by whoever uses it
 * @property {() => Promise<void>} close
 */

/** Starts an installed Chrome or Edge. @param {boolean} [network] only for site.mjs @returns {Promise<Link>} */
export async function installedBrowser(network = false) {
  const exe = findBrowser();
  if (!exe) throw new RenderError('No picture: neither Chrome nor Edge was found on this computer. Rely on inspect_layout instead and do not call view_design again.');
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'bloodfg-view-'));
  // A pipe instead of a debugging port: no other program can reach this browser.
  const child = spawn(exe, [
    '--headless=new', '--remote-debugging-pipe', `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check',
    '--disable-extensions', '--disable-sync', '--disable-background-networking', '--disable-component-update', '--disable-default-apps',
    '--mute-audio', ...(network ? ['--window-size=1440,900', '--deny-permission-prompts', '--enable-unsafe-swiftshader'] : ['--host-resolver-rules=MAP * ~NOTFOUND']), 'about:blank',
  ], { env: childEnv(), stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'], windowsHide: true, detached: process.platform !== 'win32' });
  if (child.pid) guardRun(child);
  const input = /** @type {import('node:stream').Writable} */ (child.stdio[3]), output = /** @type {import('node:stream').Readable} */ (child.stdio[4]);
  input.on('error', () => {});
  output.on('error', () => {});
  /** @type {Link} */
  const link = {
    onmessage: () => {}, onclose: () => {},
    send: m => { input.write(JSON.stringify(m) + '\0'); },
    async close() {
      const exited = child.pid && child.exitCode === null ? new Promise(r => child.once('exit', r)) : null;
      killTree(child);
      if (exited) await Promise.race([exited, new Promise(r => setTimeout(r, 3000))]);
      await fs.promises.rm(profile, { recursive: true, force: true, maxRetries: 8, retryDelay: 100 }).catch(() => {});
    },
  };
  /** @type {Buffer[]} */
  let parts = [];
  output.on('data', (/** @type {Buffer} */ d) => {
    for (let at; (at = d.indexOf(0)) >= 0; d = d.subarray(at + 1)) {
      parts.push(d.subarray(0, at));
      link.onmessage(JSON.parse(Buffer.concat(parts).toString('utf8')));
      parts = [];
    }
    if (d.length) parts.push(d);
  });
  child.on('error', e => link.onclose(`could not start (${e.message})`));
  child.on('exit', () => link.onclose('closed unexpectedly'));
  return link;
}

export class DesignRenderer {
  /** @param {string} webDir @param {(id: string, project: string) => { type: string, body: Buffer } | null} [image] reads a picture of a project @param {() => Promise<Link>} [connect] */
  constructor(webDir, image = () => null, connect = installedBrowser) {
    this.connect = connect;
    this.webDir = webDir;
    this.image = image;
    /** @type {Promise<Page> | null} */
    this.page = null;
    /** One picture at a time. @type {Promise<any>} */
    this.queue = Promise.resolve();
    /** @type {NodeJS.Timeout | undefined} */
    this.idle = undefined;
    this.closed = false;
  }

  /**
   * @param {any[]} nodes of `doc` @param {any[]} res nodes of `resolve` @param {string} [id] default: the whole page @param {string} [project] whose pictures it uses
   * @returns {Promise<{ x: number, y: number, w: number, h: number, scale: number, png: string }[]>}
   */
  render(nodes, res, id = '', project = '') {
    const job = this.queue.then(() => this.work(nodes, res, id, project));
    this.queue = job.catch(() => {});
    return job;
  }

  /**
   * An SVG as a picture, with a texture. @param {{ svg: string, w: number, h: number, scale: number, texture: string, size: number, amount: number }} o
   * @returns {Promise<{ webp: string, look: string }>} the picture, and a smaller one for the AI, in base64
   */
  paint(o) {
    const job = this.queue.then(async () => {
      if (this.closed) throw new RenderError('The server is closing.');
      clearTimeout(this.idle);
      try {
        const page = await this.open();
        return await page.call('paintSvg', o);
      } catch (e) {
        const { message } = /** @type {Error} */ (e);
        if (/BAD_SVG/.test(message)) throw new RenderError('The SVG is not valid XML: look for unclosed tags, repeated attributes, or a raw & or <.');
        if (/EMPTY_SVG/.test(message)) throw new RenderError('Nothing can be seen in the SVG: check the viewBox and the fills.');
        await this.stop();
        throw e instanceof RenderError && /too long/.test(message) ? new RenderError('It took too long to paint: use fewer or smaller filters, or a smaller size.') : e;
      } finally {
        this.rest();
      }
    });
    this.queue = job.catch(() => {});
    return job;
  }

  open() { return this.page ??= this.connect().then(link => Page.open(link, this.webDir, this.image)); }
  rest() {
    this.idle = setTimeout(() => { this.queue = this.queue.then(() => this.stop()); }, IDLE_MS);
    this.idle.unref();
  }

  /** @param {any[]} nodes @param {any[]} res @param {string} id @param {string} project */
  async work(nodes, res, id, project) {
    if (this.closed) throw new RenderError('The server is closing.');
    const list = id ? res.filter(n => n.id === id) : res.filter(n => !n.parent);
    if (!list.length) throw new RenderError(id ? `"${id}" is hidden, or inside something hidden, so there is nothing to see.` : 'The page is empty: there is nothing to see yet.');
    const pad = id ? 0 : 24;
    const x = Math.min(...list.map(n => n.x)) - pad, y = Math.min(...list.map(n => n.y)) - pad;
    const box = { x, y, w: Math.max(...list.map(n => n.x + n.w)) + pad - x, h: Math.max(...list.map(n => n.y + n.h)) + pad - y };
    if (!(box.w >= 1 && box.h >= 1)) throw new RenderError(`"${id}" has no size (${box.w}x${box.h}). Fix its size first.`);
    clearTimeout(this.idle);
    try {
      const page = await this.open();
      let tiles = tilesFor(box);
      for (let round = 0; ; round++) {
        const pngs = await page.call('paintDesign', { nodes, res, tiles, images: project ? `/p/${project}/assets/` : '/assets/' });
        const bytes = pngs.reduce((/** @type {number} */ a, /** @type {string} */ p) => a + p.length, 0);
        if (bytes <= MAX_BYTES) return tiles.map((t, i) => ({ ...t, png: pngs[i] }));
        if (round === 3) throw new RenderError('The picture is too large. Look at one section at a time with "id".');
        tiles = tiles.map(t => ({ ...t, scale: t.scale * 0.7 }));
      }
    } catch (e) {
      if (!(e instanceof RenderError && /too large/.test(e.message))) await this.stop(); // the next picture starts a new browser
      throw e;
    } finally {
      this.rest();
    }
  }

  async stop() {
    const page = this.page;
    this.page = null;
    clearTimeout(this.idle);
    await (await page?.catch(() => null))?.close();
  }

  async close() { this.closed = true; await this.stop(); }
}

class Page {
  /** @param {Link} link @param {string} webDir @param {DesignRenderer['image']} image */
  static async open(link, webDir, image) {
    const page = new Page(link, webDir, image);
    try { await page.start(); } catch (e) { await page.close(); throw e; }
    return page;
  }

  /** @param {Link} link @param {string} webDir @param {DesignRenderer['image']} image */
  constructor(link, webDir, image) {
    this.link = link;
    this.webDir = webDir;
    this.image = image;
    /** @type {Map<number, { resolve: (r: any) => void, reject: (e: Error) => void, timer: NodeJS.Timeout }>} */
    this.waiting = new Map();
    this.id = 0;
    this.session = '';
    this.gone = '';
    link.onmessage = m => this.message(m);
    link.onclose = why => this.fail(why);
  }

  /** @param {string} why */
  fail(why) {
    this.gone ||= why;
    for (const w of this.waiting.values()) { clearTimeout(w.timer); w.reject(this.error()); }
    this.waiting.clear();
  }
  error() { return new RenderError(`No picture: the browser that draws it ${this.gone}. Try once more; if it fails again rely on inspect_layout.`); }

  /** @param {any} m */
  message(m) {
    if (m.method === 'Fetch.requestPaused') return this.answer(m.params);
    const w = this.waiting.get(m.id);
    if (!w) return;
    this.waiting.delete(m.id);
    clearTimeout(w.timer);
    if (m.error) w.reject(new Error(`Browser: ${m.error.message}`)); else w.resolve(m.result);
  }

  /** @param {string} method @param {any} [params] @returns {Promise<any>} */
  send(method, params = {}) {
    return new Promise((resolve, reject) => {
      if (this.gone) return reject(this.error());
      const id = ++this.id;
      const timer = setTimeout(() => this.fail('took too long'), TIMEOUT_MS);
      this.waiting.set(id, { resolve, reject, timer });
      this.link.send({ id, method, params, ...(this.session && { sessionId: this.session }) });
    });
  }

  /** The only "network" of the page. @param {any} p */
  answer(p) {
    const ok = (/** @type {string} */ type, /** @type {Buffer | string} */ body) => this.send('Fetch.fulfillRequest', {
      requestId: p.requestId, responseCode: 200, body: Buffer.from(body).toString('base64'),
      responseHeaders: [{ name: 'content-type', value: type }, { name: 'content-security-policy', value: CSP }],
    });
    const { url, method } = p.request;
    const at = url.startsWith(`${ORIGIN}/`) && method === 'GET' ? url.slice(ORIGIN.length) : '';
    const file = /^\/(js|fonts)\/[\w./-]+$/.test(at) ? resolveStatic(this.webDir, at) : null;
    const [, project = '', id = ''] = at.match(/^(?:\/p\/(\w+))?\/assets\/(\w+)$/) ?? [], picture = id ? this.image(id, project) : null;
    (picture ? ok(picture.type, picture.body) : at === '/' ? ok('text/html', HTML) : at === '/page.js' ? ok('text/javascript', SCRIPT) : file ? ok(contentType(file), fs.readFileSync(file))
      : this.send('Fetch.failRequest', { requestId: p.requestId, errorReason: 'BlockedByClient' })).catch(() => {});
  }

  async start() {
    if (!this.link.isPage) {
      const { targetId } = await this.send('Target.createTarget', { url: 'about:blank' });
      this.session = (await this.send('Target.attachToTarget', { targetId, flatten: true })).sessionId;
    }
    await this.send('Fetch.enable', { patterns: [{ urlPattern: '*' }] });
    await this.send('Page.enable');
    await this.send('Page.navigate', { url: `${ORIGIN}/` });
    await this.evaluate(`new Promise((ok, bad) => { const end = Date.now() + 10000, look = () => window.paintDesign ? ok(true) : Date.now() > end ? bad(new Error('the page did not load')) : setTimeout(look, 15); look(); })`);
  }

  /** @param {string} expression @returns {Promise<any>} */
  async evaluate(expression) {
    const r = await this.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(`Renderer: ${r.exceptionDetails.exception?.description ?? r.exceptionDetails.text}`);
    return r.result.value;
  }

  /** @param {'paintDesign' | 'paintSvg'} what @param {any} data @returns {Promise<any>} */
  async call(what, data) {
    // An argument, not source code: the document can never become part of the expression.
    const { result } = await this.send('Runtime.evaluate', { expression: 'window' });
    const r = await this.send('Runtime.callFunctionOn', {
      objectId: result.objectId, functionDeclaration: 'function (json) { return this[' + JSON.stringify(what) + '](JSON.parse(json)); }',
      arguments: [{ value: JSON.stringify(data) }], awaitPromise: true, returnByValue: true,
    });
    if (r.exceptionDetails) throw new Error(`Renderer: ${r.exceptionDetails.exception?.description ?? r.exceptionDetails.text}`);
    return r.result.value;
  }

  async close() {
    this.fail('was closed');
    await this.link.close();
  }
}
