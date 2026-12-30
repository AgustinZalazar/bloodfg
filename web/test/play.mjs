// Plays a design in an installed Chrome, headless, with real clicks. node web/test/play.mjs [folder for pictures]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { testServer } from './dev-server.mjs';
import { findBrowser } from '../../server/src/render.mjs';
import { transferTest } from '../../server/test/play-design.mjs';

const shots = process.argv[2], sleep = ms => new Promise(r => setTimeout(r, ms));
const exe = findBrowser();
if (!exe) { console.log('No Chrome or Edge found.'); process.exit(1); }
setTimeout(() => { console.error('Too slow, giving up.'); process.exit(1); }, 60_000).unref();

const app = await testServer({ empty: true });
const cookie = (await fetch(app.url)).headers.getSetCookie()[0].split(';')[0], id = app.url.split('/p/')[1];
const post = async req => (await fetch(`${app.home}/api/engine?p=${id}`, { method: 'POST', headers: { cookie, origin: app.home }, body: JSON.stringify(req) })).json();
const made = await post({ cmd: 'apply', ops: transferTest });
assert.ok(made.ok, made.error?.message);

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'bloodfg-play-'));
const chrome = spawn(exe, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run', '--window-size=1200,800', 'about:blank'], { stdio: 'ignore' });
let port;
while (!port) { try { const [p, rest] = fs.readFileSync(path.join(profile, 'DevToolsActivePort'), 'utf8').split('\n'); if (rest) port = p; } catch { await sleep(50); } }
const target = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find(t => t.type === 'page'), ws = new WebSocket(target.webSocketDebuggerUrl), waiting = new Map(), problems = [];
await new Promise(r => { ws.onopen = r; });
let n = 0;
ws.onmessage = e => {
  const m = JSON.parse(e.data);
  if (m.id) { waiting.get(m.id)(m); waiting.delete(m.id); }
  if (m.method === 'Runtime.exceptionThrown') problems.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
  if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error') problems.push(m.params.entry.text);
};
const send = (method, params = {}) => new Promise(r => { waiting.set(++n, r); ws.send(JSON.stringify({ id: n, method, params })); });
const js = async expression => { const { result } = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }); assert.ok(!result.exceptionDetails, result.exceptionDetails?.exception?.description); return result.result.value; };
const until = async (expression, what = expression) => { for (let i = 0; i < 80; i++) { if (await js(expression)) return; await sleep(50); } assert.fail(`never: ${what}`); };
const mouse = (type, x, y) => send('Input.dispatchMouseEvent', { type, x, y, button: type === 'mouseMoved' ? 'none' : 'left', clickCount: 1 });
/** A visible element by the id of a node that names it in its data, or a selector. */
const where = async q => { const r = await js(`(() => { const e = [...document.querySelectorAll(${JSON.stringify(q)})].find(x => x.offsetParent && !x.closest('[aria-hidden]')); if (!e) return null; e.scrollIntoView({ block: 'center' }); const b = e.getBoundingClientRect(); return [b.x + b.width / 2, b.y + b.height / 2]; })()`); assert.ok(r, `not there: ${q}`); return r; };
const click = async q => { const [x, y] = await where(q); await mouse('mouseMoved', x, y); await mouse('mousePressed', x, y); await mouse('mouseReleased', x, y); };
const shot = async name => { if (shots) { fs.mkdirSync(shots, { recursive: true }); fs.writeFileSync(path.join(shots, `${name}.png`), Buffer.from((await send('Page.captureScreenshot')).result.data, 'base64')); } };
const does = (what, more = 'what') => `[data-do*='"what":"${what}"'][data-do*='${more}']`;
const step = async (name, run) => { try { await run(); assert.deepEqual(problems, []); console.log(`ok   ${name}`); } catch (e) { process.exitCode = 1; problems.length = 0; console.log(`FAIL ${name}\n     ${String(e.message).split('\n').slice(0, 6).join('\n     ')}`); } };

try {
  await send('Runtime.enable'); await send('Log.enable'); await send('Page.enable');
  await send('Network.setCookie', { name: cookie.split('=')[0], value: cookie.split('=')[1], url: app.home });
  await send('Page.navigate', { url: `${app.url}/play?screen=home` });
  await until("document.documentElement.classList.contains('ready')");
  await sleep(400); await shot('home');

  await step('the page cannot reach the editor, and nothing in a text runs', async () => {
    assert.equal(await js('origin'), 'null');
    assert.equal(await js('document.scripts.length'), 1);
  });
  await step('hover changes to the other variant with a transition', async () => {
    const q = does('go', 'prices'), [x, y] = await where(q), color = `getComputedStyle(document.querySelector(${JSON.stringify(q)})).backgroundColor`;
    await mouse('mouseMoved', 5, 790); await sleep(200);
    assert.equal(await js(color), 'rgb(68, 136, 204)');
    await mouse('mouseMoved', x, y); await sleep(60);
    const mid = await js(color); await sleep(250);
    assert.equal(await js(color), 'rgb(34, 68, 102)'); assert.ok(!['rgb(68, 136, 204)', 'rgb(34, 68, 102)'].includes(mid), `no transition: ${mid}`);
  });
  await step('an accordion keeps one row open, and it also closes', async () => {
    const heights = "[...document.querySelectorAll('[data-one]')].map(e => e.offsetHeight)";
    const [open, closed] = await js(heights); assert.ok(open > closed);
    const rows = async () => { await sleep(320); return (await js(heights)).map(h => h === open); };
    await click('[data-one]:not([data-active])'); assert.deepEqual(await rows(), [false, true, false]);
    await click('[data-active]'); assert.deepEqual(await rows(), [true, false, false]);
    await click('[data-active]'); assert.deepEqual(await rows(), [false, false, false]);
  });
  await step('a carousel advances, stops at the end and begins again', async () => {
    const x = "new DOMMatrix(getComputedStyle(document.querySelector('[data-key=track]')).transform).m41", seen = [];
    for (let i = 0; i < 4; i++) { await click(does('next')); await sleep(180); seen.push(Math.round(await js(x))); }
    assert.deepEqual(seen, [-150, -290, 0, -150]);
  });
  await step('a panel takes the place of another', async () => {
    const on = "['p1', 'p2'].map(k => !!document.querySelector(`[data-key=${k}]`).offsetHeight)";
    assert.deepEqual(await js(on), [true, false]);
    await click(does('show', 'p2')); assert.deepEqual(await js(on), [false, true]);
    await click(does('show', 'p1')); assert.deepEqual(await js(on), [true, false]);
  });
  await step('a band without end moves and fills its box', async () => {
    const x = "new DOMMatrix(getComputedStyle(document.querySelector('.band')).transform).m41", a = await js(x); await sleep(200);
    assert.ok(await js(x) !== a); assert.ok(await js("document.querySelectorAll('.band > [aria-hidden]').length") > 0);
  });
  await step('what is far below waits until it is seen, and a number counts', async () => {
    const low = "getComputedStyle(document.querySelector('[data-do*=\"up\"][data-do*=view]')).opacity";
    await js('scrollTo(0, 0)');
    assert.equal(await js("document.querySelector('[data-do*=count]').textContent"), '1.284.930 ha');
    await js("scrollTo({ top: document.body.scrollHeight, behavior: 'instant' })"); await until(`${low} === '1'`);
  });
  await step('a menu opens on top and Esc closes it', async () => {
    await js('scrollTo(0, 0)');
    await click(does('open')); await until("document.querySelector('.layer:not([hidden])')"); await sleep(250); await shot('menu');
    await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape' }); await until("!document.querySelector('.layer:not([hidden])')");
    await click(does('open')); await until("document.querySelector('.layer:not([hidden])')"); await click(does('close')); await until("!document.querySelector('.layer:not([hidden])')");
  });
  await step('another screen arrives, and back returns to the same place', async () => {
    await js('scrollTo(0, 60)');
    const [x, y] = await js(`(() => { const b = document.querySelector(${JSON.stringify(does('go', 'prices'))}).getBoundingClientRect(); return [b.x + 5, b.y + 5]; })()`), top = await js('scrollY');
    await mouse('mousePressed', x, y); await mouse('mouseReleased', x, y); await sleep(90); await shot('between');
    await until("document.querySelectorAll('.screen:not([hidden])').length === 1 && document.querySelector('[data-key=prices]').offsetHeight");
    await click(does('back')); await until("document.querySelector('[data-key=home]').offsetHeight && !document.querySelector('.leaving')");
    assert.equal(await js('scrollY'), top);
  });
  await step('what a state brings also leads somewhere', async () => {
    await js("document.querySelectorAll('[data-one]').forEach((e, i) => { if (i === 1 && !e.classList.contains('on')) e.click(); })"); await sleep(300);
    await click(does('go', 'help')); await until("document.querySelector('[data-key=help]')?.offsetHeight");
  });
  await step('the panel adds a rule and changes it, and the dialog plays it', async () => {
    await send('Page.navigate', { url: app.url }); await sleep(400);
    await until("document.body.dataset.status === 'online' && document.querySelector('#state')?.hidden");
    await js("import('/js/store.js').then(m => { window.S = m; m.select(['menu']); })");
    const motion = "S.doc().tree.byId.get('menu').motion", option = async t => { await until("document.querySelector('.menu')"); await js(`[...document.querySelectorAll('.menu button')].find(b => b.textContent === ${JSON.stringify(t)}).click()`); };
    await js("document.querySelector('[data-k=motion-add]').click()"); await option('Al hacer clic');
    await until(`${motion} === 'click go home'`);
    await js("document.querySelector('[data-k=motion-0-to]').click()"); await option('Precios'); await until(`${motion} === 'click go prices'`);
    await js("document.querySelector('[data-k=motion-0-way]').click()"); await option('Desde la derecha'); await until(`${motion} === 'click go prices left'`);
    await js("(() => { const i = document.querySelector('[data-k=motion-0-ms]'); i.focus(); i.value = '250'; i.dispatchEvent(new Event('input')); i.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' })); })()"); await until(`${motion} === 'click go prices left 250ms'`);
    await js("document.querySelector('[data-k=motion-add]').click()"); await option('Al pasar el mouse'); await until(`${motion} === 'click go prices left 250ms, hover lift'`);
    await js("document.querySelector('.move').scrollIntoView()"); await shot('panel');
    await js("document.querySelector('#play').click()"); await until("document.querySelector('dialog.play iframe')"); await sleep(900); await shot('dialog');
    await js("document.querySelector('dialog.play [aria-label=Cerrar]').click()"); await until("!document.querySelector('dialog.play')");
    await js("S.select(['home'])"); await js("document.querySelector('#export').click()"); await until("document.querySelector('dialog.export iframe')?.srcdoc.includes('data-do=')");
  });
} finally {
  ws.close();
  if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(chrome.pid), '/t', '/f']); else chrome.kill('SIGKILL');
  await app.close();
  try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 8, retryDelay: 100 }); } catch { /* the browser still holds it */ }
}
process.exit();
