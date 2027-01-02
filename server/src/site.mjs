// Looks at a web page that the person gave as a reference: pictures along its scroll, and what it is
// made of. The page is untrusted. It runs in a browser of its own, with an empty profile, that cannot
// reach this computer nor its network, and only its pictures and a few short texts come out.
import dns from 'node:dns/promises';
import net from 'node:net';
import { installedBrowser } from './render.mjs';

const OWN = 'http://bloodfg.invalid/'; // never resolves
const W = 1440, H = 900, SHOTS = 7, SCALE = 0.7, LOAD_MS = 12_000, TOTAL_MS = 50_000;

/** Problems the AI can read. */
export class SiteError extends Error {}

const inner = new net.BlockList();
for (const [a, n] of /** @type {[string, number][]} */ ([['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['224.0.0.0', 3]])) inner.addSubnet(a, n);
for (const [a, n] of /** @type {[string, number][]} */ ([['::', 127], ['fc00::', 7], ['fe80::', 10], ['ff00::', 8], ['64:ff9b::', 96]])) inner.addSubnet(a, n, 'ipv6');
/** @param {string} ip */
export const isPublic = ip => {
  if (/^::ffff:/i.test(ip)) return false; // an IPv4 in disguise; in the list it would match every IPv4
  const v = net.isIP(ip); return v !== 0 && !inner.check(ip, v === 4 ? 'ipv4' : 'ipv6');
};

/** @param {string} host @returns {Promise<boolean>} */
async function publicHost(host) {
  const name = host.replace(/^\[|\]$/g, '');
  if (net.isIP(name)) return isPublic(name);
  try { const all = await dns.lookup(name, { all: true }); return all.length > 0 && all.every(a => isPublic(a.address)); } catch { return false; }
}

/** The address if the person wrote its site, or why not. @param {unknown} url @param {string[]} said */
export function allowed(url, said) {
  let u;
  try { u = new URL(/^https?:/i.test(String(url)) ? String(url) : `https://${url}`); } catch { throw new SiteError('That is not a web address.'); }
  const site = u.hostname.replace(/^www\./, '');
  const escaped = site.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  if (!/^https?:$/.test(u.protocol) || u.username || u.password || !site.includes('.')) throw new SiteError('Only public web pages can be looked at.');
  if (!said.some(s => new RegExp(`(^|[^\\w.-]|www\\.)${escaped}($|[^\\w.-]|\\.($|\\s))`, 'i').test(s))) throw new SiteError('Only a site that the person wrote in the chat can be looked at.');
  return u.href;
}

/** What the page is made of. It runs in the page. */
const FACTS = `(() => {
  const fonts = {}, colors = {}, add = (o, k, n) => { o[k] = (o[k] || 0) + n; };
  for (const e of [...document.querySelectorAll('body, body *')].slice(0, 4000)) {
    const s = getComputedStyle(e), r = e.getBoundingClientRect(), own = [...e.childNodes].filter(n => n.nodeType === 3).map(n => n.data.trim()).join('');
    if (own) add(fonts, s.fontFamily.split(',')[0].replace(/"/g, '').slice(0, 40) + ' ' + Math.round(parseFloat(s.fontSize)) + '/' + s.fontWeight, own.length);
    if (own) add(colors, 'text ' + s.color, own.length * 200);
    if (!/, 0\\)$|transparent/.test(s.backgroundColor)) add(colors, 'surface ' + s.backgroundColor, r.width * r.height);
  }
  const top = (o, n) => Object.entries(o).sort((a, b) => b[1] - a[1]).slice(0, n).map(e => e[0]);
  return { height: document.documentElement.scrollHeight, title: document.title.slice(0, 120), fonts: top(fonts, 10), colors: top(colors, 12),
    headings: [...document.querySelectorAll('h1,h2')].map(h => h.innerText.replace(/\\s+/g, ' ').trim().slice(0, 80)).filter(Boolean).slice(0, 14),
    media: { images: document.images.length, videos: document.querySelectorAll('video').length, canvases: document.querySelectorAll('canvas').length } };
})()`;

/**
 * @param {string} url one that passed `allowed`
 * @param {(network?: boolean) => Promise<import('./render.mjs').Link>} [connect]
 * @param {(host: string) => Promise<boolean>} [reach] which hosts it may ask
 */
export async function lookAt(url, connect = installedBrowser, reach = publicHost) {
  if (!await reach(new URL(url).hostname)) throw new SiteError('That site could not be found on the public internet.');
  return film(await connect(true), url, reach);
}

/** A design that is played, seen along its scroll. Nothing reaches the network. @param {string} html @param {string} policy @param {(network?: boolean) => Promise<import('./render.mjs').Link>} [connect] */
export async function watch(html, policy, connect = installedBrowser) {
  return film(await connect(false), OWN, async () => false, { html, policy });
}

/** @param {import('./render.mjs').Link} link @param {string} url @param {(host: string) => Promise<boolean>} reach @param {{ html: string, policy: string }} [own] the page itself, instead of asking for it */
async function film(link, url, reach, own) {
  /** @type {Map<number, { ok: (r: any) => void, bad: (e: Error) => void }>} */ const waiting = new Map();
  /** @type {Map<string, Promise<boolean>>} */ const hosts = new Map();
  let id = 0, session = '', loaded = () => {}, gone = '';
  const fail = (/** @type {string} */ why) => { gone ||= why; for (const w of waiting.values()) w.bad(new SiteError(`The page could not be seen: ${gone}.`)); waiting.clear(); };
  /** @param {string} method @param {any} [params] @returns {Promise<any>} */
  const send = (method, params = {}) => new Promise((ok, bad) => {
    if (gone) return bad(new SiteError(`The page could not be seen: ${gone}.`));
    waiting.set(++id, { ok, bad });
    link.send({ id, method, params, ...(session && { sessionId: session }) });
  });
  const quiet = (/** @type {Promise<any>} */ p) => { p.catch(() => {}); };
  /** @param {any} p */
  const request = async p => {
    if (own && p.request.url === OWN) return quiet(send('Fetch.fulfillRequest', { requestId: p.requestId, responseCode: 200, body: Buffer.from(own.html).toString('base64'), responseHeaders: [{ name: 'content-type', value: 'text/html; charset=utf-8' }, { name: 'content-security-policy', value: own.policy }] }));
    const u = new URL(p.request.url), web = /^https?:$/.test(u.protocol);
    if (web && !hosts.has(u.hostname)) hosts.set(u.hostname, reach(u.hostname));
    const fine = web ? await hosts.get(u.hostname) : /^(data|blob):$/.test(u.protocol);
    quiet(fine ? send('Fetch.continueRequest', { requestId: p.requestId }) : send('Fetch.failRequest', { requestId: p.requestId, errorReason: 'BlockedByClient' }));
  };
  link.onclose = why => fail(`the browser ${why}`);
  link.onmessage = m => {
    if (m.method === 'Fetch.requestPaused') return quiet(request(m.params));
    if (m.method === 'Page.loadEventFired') return loaded();
    if (m.method === 'Page.javascriptDialogOpening') return quiet(send('Page.handleJavaScriptDialog', { accept: false }));
    const w = waiting.get(m.id);
    if (!w) return;
    waiting.delete(m.id);
    if (m.error) w.bad(new SiteError(`The page could not be seen: ${m.error.message}`)); else w.ok(m.result);
  };
  const timer = setTimeout(() => fail('it took too long'), TOTAL_MS), wait = (/** @type {number} */ ms) => new Promise(r => setTimeout(r, ms));
  const run = async (/** @type {string} */ expression) => (await send('Runtime.evaluate', { expression, returnByValue: true })).result?.value;
  try {
    if (!link.isPage) {
      const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
      session = (await send('Target.attachToTarget', { targetId, flatten: true })).sessionId;
    }
    await send('Fetch.enable', { patterns: [{ urlPattern: '*' }] });
    await send('Page.enable');
    await send('Page.setDownloadBehavior', { behavior: 'deny' }).catch(() => {});
    await send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 1, mobile: false });
    const load = new Promise(r => { loaded = () => r(undefined); });
    const { errorText } = await send('Page.navigate', { url });
    if (errorText) throw new SiteError(`The page did not open (${String(errorText).slice(0, 80)}).`);
    await Promise.race([load, wait(LOAD_MS)]);
    await wait(1500);
    if (own) await wait(700);
    const facts = await run(FACTS);
    if (!facts) throw new SiteError('The page did not open.');
    const alive = facts.media.canvases + facts.media.videos > 0; // what it draws by itself takes longer to appear
    if (alive) await wait(3000);
    const far = Math.max(0, facts.height - H), count = Math.min(SHOTS, 1 + Math.ceil(far / (H * 0.8))), pictures = [];
    for (let i = 0; i < count; i++) {
      const y = count > 1 ? Math.round(far * i / (count - 1)) : 0;
      if (i) { await run(`window.scrollTo(0, ${y})`); await wait(alive || own ? 1500 : 800); } // what enters with the scroll needs a moment
      pictures.push({ y, jpeg: (await send('Page.captureScreenshot', { format: 'jpeg', quality: 72, clip: { x: 0, y: await run('scrollY') ?? y, width: W, height: H, scale: SCALE } })).data });
    }
    return { ...facts, pictures };
  } finally {
    clearTimeout(timer);
    fail('it was closed');
    await link.close();
  }
}
