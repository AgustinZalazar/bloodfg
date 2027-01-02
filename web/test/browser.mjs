// Drives the editor in an installed Chrome or Edge, headless, with a temporary profile.
// node web/test/browser.mjs [folder for screenshots]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { testServer } from './dev-server.mjs';

const shots = process.argv[2];
const exe = ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', '/usr/bin/google-chrome', '/usr/bin/chromium', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find(p => fs.existsSync(p));
if (!exe) { console.log('No Chrome or Edge found.'); process.exit(1); }
const sleep = ms => new Promise(r => setTimeout(r, ms));
const started = [];
const kill = c => { process.platform === 'win32' ? spawnSync('taskkill', ['/pid', String(c.pid), '/t', '/f']) : c.kill('SIGKILL'); };
process.on('exit', () => started.forEach(s => kill(s.chrome)));
setTimeout(() => { console.error('Too slow, giving up.'); process.exit(1); }, 80_000).unref();

// One browser per page: a tab in the background neither paints nor takes screenshots.
async function launch() {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'bloodfg-chrome-'));
  const chrome = spawn(exe, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run', '--window-size=1400,1040', 'about:blank'], { stdio: 'ignore' });
  started.push({ chrome, profile });
  const file = path.join(profile, 'DevToolsActivePort');
  for (;;) { // Chrome may still be writing it
    try { const [port, rest] = fs.readFileSync(file, 'utf8').split('\n'); if (rest) return port; } catch { /* not yet */ }
    await sleep(50);
  }
}

const opened = {};
async function openPage(url, name, { home = false } = {}) {
  const port = await launch();
  const target = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find(t => t.type === 'page');
  const ws = new WebSocket(target.webSocketDebuggerUrl), waiting = new Map(), problems = [];
  await new Promise(r => { ws.onopen = r; });
  let n = 0;
  ws.onmessage = e => {
    const m = JSON.parse(e.data);
    if (m.id) { waiting.get(m.id)(m); waiting.delete(m.id); }
    if (m.method === 'Runtime.exceptionThrown') problems.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
    if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') problems.push(m.params.args.map(a => a.value).join(' '));
  };
  const send = (method, params = {}) => new Promise((r, bad) => { const id = ++n; waiting.set(id, r); ws.send(JSON.stringify({ id, method, params })); setTimeout(() => bad(new Error(`No answer: ${method} ${params.expression || params.type || ''}`)), 12_000).unref(); });
  await send('Runtime.enable'); await send('Page.enable'); await send('Page.navigate', { url }); await sleep(300);
  const js = async code => {
    const r = await send('Runtime.evaluate', { expression: `(async () => { const S = await import('/js/store.js'); const { state } = S, doc = S.doc; ${code} })()`, awaitPromise: true, returnByValue: true });
    if (r.result.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description);
    return r.result.result.value;
  };
  const until = async (code, what = code, ms = 5000) => { for (const end = Date.now() + ms; Date.now() < end; await sleep(30)) if (await js(`return !!(${code})`)) return; throw new Error(`Timed out: ${what}`); };
  const MOD = { alt: 1, ctrl: 2, shift: 8 }, mods = l => l.reduce((a, m) => a | MOD[m], 0);
  const mouse = (type, x, y, o = {}) => send('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1, ...o });
  const page = opened[name] = {
    send, js, until, problems,
    async click(x, y, ...m) { const modifiers = mods(m); await mouse('mouseMoved', x, y, { button: 'none', buttons: 0, modifiers }); await mouse('mousePressed', x, y, { modifiers }); await mouse('mouseReleased', x, y, { modifiers }); await sleep(30); },
    async dbl(x, y) { await page.click(x, y); await mouse('mousePressed', x, y, { clickCount: 2 }); await mouse('mouseReleased', x, y, { clickCount: 2 }); await sleep(40); },
    async drag(x0, y0, x1, y1, { mod = [], hold } = {}) {
      const modifiers = mods(mod);
      await mouse('mouseMoved', x0, y0, { button: 'none', buttons: 0 }); await mouse('mousePressed', x0, y0, { modifiers });
      for (let i = 1; i <= 8; i++) await mouse('mouseMoved', x0 + (x1 - x0) * i / 8, y0 + (y1 - y0) * i / 8, { modifiers });
      if (hold) await hold();
      await mouse('mouseReleased', x1, y1, { modifiers }); await sleep(80);
    },
    async key(key, ...m) {
      const code = { z: 'KeyZ', d: 'KeyD', ' ': 'Space' }[key] || (key.length === 1 ? `Key${key.toUpperCase()}` : key);
      const vk = { Escape: 27, Enter: 13, Delete: 46, ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40, F2: 113, Tab: 9 }[key] || key.toUpperCase().charCodeAt(0);
      const o = { key, code, windowsVirtualKeyCode: vk, modifiers: mods(m) };
      await send('Input.dispatchKeyEvent', { type: 'keyDown', ...(key.length === 1 && !m.length ? { text: key } : {}), ...o });
      await send('Input.dispatchKeyEvent', { type: 'keyUp', ...o }); await sleep(30);
    },
    type: text => send('Input.insertText', { text }),
    wheel: (x, y, deltaX, deltaY, ...m) => send('Input.dispatchMouseEvent', { type: 'mouseWheel', x, y, deltaX, deltaY, modifiers: mods(m) }),
    /** Screen position of a world point. */
    at: (x, y) => js(`const c = document.querySelector('#canvas').getBoundingClientRect(), v = state.viewport; return [${x} * v.z + v.x + c.left, ${y} * v.z + v.y + c.top]`),
    /** Screen centre of an element. */
    async on(selector) { const p = await js(`const e = document.querySelector(${JSON.stringify(selector)}); if (!e) return null; e.scrollIntoView({ block: 'nearest' }); const r = e.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]`); assert.ok(p, `missing ${selector}`); return p; },
    async press(selector) { await page.click(...await page.on(selector)); },
    async button(text, inside = 'body') { const p = await js(`const b = [...document.querySelector(${JSON.stringify(inside)}).querySelectorAll('button')].find(b => b.offsetParent && b.textContent.trim().startsWith(${JSON.stringify(text)})); if (!b) return null; const r = b.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]`); assert.ok(p, `missing button ${text}`); await page.click(...p); },
    async shot(name) { if (!shots) return; const r = await send('Page.captureScreenshot', { format: 'png' }); fs.mkdirSync(shots, { recursive: true }); fs.writeFileSync(path.join(shots, `${name}.png`), Buffer.from(r.result.data, 'base64')); },
    node: id => js(`return doc().tree.byId.get(${JSON.stringify(id)}) || null`),
    main: id => js(`return state.docs.main.tree.byId.get(${JSON.stringify(id)}) || null`),
    selected: () => js('return [...state.selection]'),
    close: () => ws.close(),
  };
  if (home) await until("state.projectsReady && document.querySelector('#places button')", 'start screen', 10_000);
  else { await until('S.doc() && Array.isArray(state.providers)', 'document open', 10_000); await js('await S.setViewport({ x: 120, y: 60, z: 1 })'); }
  return page;
}

const groups = {
  async editing() {
    const server = await testServer(), p = await openPage(server.url, 'editing');
    const same = async (id, want) => { const n = await p.node(id); for (const k in want) assert.equal(n[k], want[k], `${id}.${k}`); };
    // create by dragging, snapped to nothing (Alt), then undo and redo
    await p.key('r');
    await p.drag(...await p.at(500, 40), ...await p.at(620, 120), { mod: ['alt'] });
    await p.until('state.selection.size === 1');
    const [rect] = await p.selected();
    await same(rect, { type: 'rect', x: 500, y: 40, w: 120, h: 80, parent: '' });
    await p.key('z', 'ctrl'); await p.until(`!doc().tree.byId.has('${rect}')`, 'undo create');
    await p.key('z', 'ctrl', 'shift'); await p.until(`doc().tree.byId.has('${rect}')`, 'redo create');
    // move: preview only until release, one op
    const rev = await p.js('return doc().rev');
    await p.drag(...await p.at(560, 80), ...await p.at(590, 200), { mod: ['alt'], hold: async () => { assert.equal(await p.js('return doc().rev'), rev); assert.ok(await p.js('return state.preview.size')); await p.shot('move'); } });
    await p.until(`doc().rev > ${rev} && !state.preview.size`, 'move sent');
    await same(rect, { x: 530, y: 160 });
    assert.equal(await p.js('return doc().rev'), rev + 1);
    // resize from the corner, then arrows
    await p.drag(...await p.at(650, 240), ...await p.at(680, 300), { mod: [] , hold: () => p.shot('resize') });
    const big = await p.node(rect); assert.ok(Math.abs(big.w - 150) <= 6 && Math.abs(big.h - 140) <= 6, JSON.stringify(big));
    await p.key('ArrowRight'); await p.key('ArrowDown', 'shift');
    await p.until(`doc().tree.byId.get('${rect}').x === 531 && doc().tree.byId.get('${rect}').y === 170`, 'arrows');
    await p.key('z', 'ctrl'); await p.until(`doc().tree.byId.get('${rect}').x === 530 && doc().tree.byId.get('${rect}').y === 160`, 'both arrows are one step');
    // snapping to another layer's edge
    await p.drag(...await p.at(600, 200), ...await p.at(600, 204), { hold: async () => {} });
    // duplicate, delete
    await p.key('d', 'ctrl'); await p.until(`state.selection.size === 1 && !state.selection.has('${rect}')`);
    await p.key('Delete'); await p.until('!state.selection.size');
    // text: create, edit in place
    await p.key('t'); await p.click(...await p.at(500, 420)); await p.type('Hola <b>tú</b>'); await p.shot('typing'); await p.key('Escape');
    await p.until('state.selection.size === 1');
    const [text] = await p.selected(); await same(text, { type: 'text', text: 'Hola <b>tú</b>', x: 500, y: 420, sizeW: 'hug' });
    await p.dbl(...await p.at(520, 430)); await p.until('state.editing', 'editing'); await p.type('Otra cosa'); await p.key('Enter', 'ctrl');
    await p.until(`doc().tree.byId.get('${text}').text === 'Otra cosa'`);
    // copy, cut and paste
    const clip = type => `document.dispatchEvent(new ClipboardEvent('${type}', { clipboardData: window.clip ||= new DataTransfer(), bubbles: true, cancelable: true }));`;
    const count = await p.js('return doc().nodes.length');
    await p.js(`S.select(['row']); document.querySelector('#canvas').focus(); ${clip('copy')} ${clip('paste')}`); await p.until(`doc().nodes.length === ${count + 7}`, 'pasted');
    await p.until("!state.selection.has('row')"); const [copy] = await p.selected(); await same(copy, { parent: 'screen', x: 40, y: 136, layout: 'row' });
    await p.js(clip('cut')); await p.until(`doc().nodes.length === ${count}`, 'cut');
    await p.js(`S.select([], ''); window.clip = new DataTransfer(); window.clip.setData('text/plain', 'Solo <i>texto</i>'); ${clip('paste')}`); await p.until('S.selected()[0]?.text === "Solo <i>texto</i>"', 'plain text'); await p.key('Delete');
    // go into frames; reorder inside auto-layout by dragging
    await p.key('Escape'); await p.dbl(...await p.at(60, 140)); await p.until("state.scope === 'screen' && state.selection.has('row')", 'inside the frame');
    await p.dbl(...await p.at(60, 150)); await p.until("state.selection.has('h0')", 'inside the row');
    await p.drag(...await p.at(60, 150), ...await p.at(300, 150), { hold: () => p.shot('reorder') });
    await p.until("doc().tree.kids.get('row').join() === 'h1,h2,h0'", 'reordered');
    await p.key('ArrowLeft'); await p.until("doc().tree.kids.get('row').join() === 'h1,h0,h2'", 'arrows reorder');
    // out of the auto-layout, onto the page
    await p.drag(...await p.at(140, 150), ...await p.at(560, 520), { mod: ['alt'] });
    await p.until("doc().tree.byId.get('h0').parent === ''", 'moved to the page');
    await p.key('z', 'ctrl'); await p.until("doc().tree.byId.get('h0').parent === 'row'");
    // Escape in the middle of a drag changes nothing
    const before = await p.js('return doc().rev');
    await p.drag(...await p.at(300, 520), ...await p.at(200, 420), { hold: () => p.key('Escape') });
    assert.equal(await p.js('return doc().rev'), before);
    // marquee and shift
    await p.key('Escape'); await p.key('Escape'); await p.key('Escape');
    await p.drag(...await p.at(450, 20), ...await p.at(760, 460)); assert.equal((await p.selected()).length, 2);
    await p.click(...await p.at(600, 200), 'shift'); assert.equal((await p.selected()).length, 1);
    // zoom keeps the point under the cursor
    const [x, y] = await p.at(200, 200);
    await p.wheel(x, y, 0, -100, 'ctrl'); await sleep(60);
    const [x2, y2] = await p.at(200, 200); assert.ok(Math.hypot(x - x2, y - y2) < 0.01); assert.ok(await p.js('return state.viewport.z > 1.1'));
    return [p, server];
  },

  async panels() {
    const server = await testServer(), p = await openPage(server.url, 'panels');
    const field = async (k, v) => { await p.press(`#props [data-k="${k}"]`); await p.js(`document.querySelector('#props [data-k="${k}"]').select()`); await p.type(v); await p.key('Enter'); };
    const has = (id, k, v) => p.until(`doc().tree.byId.get('${id}').${k} === ${JSON.stringify(v)}`, `${id}.${k} = ${v}`);
    await p.press('#layer-box'); await p.until("state.selection.has('box')");
    await field('x', '40,5'); await has('box', 'x', 40.5);
    await field('w', '220'); await has('box', 'w', 220);
    await field('opacity', '50'); await has('box', 'opacity', 0.5);
    await field('radius', '12'); await has('box', 'radius', 12);
    // token as fill
    await p.press('#props [data-k=fill]'); await p.shot('picker'); await p.button('vino', '.picker'); await has('box', 'fill', '$vino');
    // tried colour: Escape throws it away, hex + Enter keeps it
    await p.press('#props [data-k=fill]'); await p.type('#00aa00'); await p.until('state.preview.size'); await p.key('Escape');
    await sleep(80); await has('box', 'fill', '$vino'); assert.equal(await p.js('return state.preview.size'), 0);
    await p.press('#props [data-k=fill]'); await p.type('#00aa00'); await p.key('Enter'); await has('box', 'fill', '#00aa00');
    // auto-layout
    await p.press('#layer-row'); await p.until("state.selection.has('row')");
    for (const [k, v] of [['gap', 20], ['padX', 16], ['padY', 8]]) { await field(k, String(v)); await has('row', k, v); }
    await p.press('[data-k=justify-between]'); await has('row', 'justify', 'between');
    await p.press('[data-k=align-end]'); await has('row', 'align', 'end');
    await p.press('[data-k=sizeW-hug]'); await has('row', 'sizeW', 'hug');
    await p.shot('layout');
    const where = await p.js("return doc().resById.get('h2').x");
    await p.press('[data-k=layout-none]'); await has('row', 'layout', 'none');
    assert.equal(await p.js("return doc().resById.get('h2').x"), where, 'children stay in place');
    // text
    await p.press('#layer-title'); await p.until("state.selection.has('title')");
    await field('fontSize', '32'); await has('title', 'fontSize', 32);
    await p.press('[data-k=fontWeight]'); await p.button('Normal', '.menu'); await has('title', 'fontWeight', 400);
    await p.press('[data-k=textAlign-center]'); await has('title', 'textAlign', 'center');
    // fonts
    await p.js("S.select(['title'])"); const wide = await p.js("return doc().resById.get('title').w");
    await p.press('#props [data-k=font]'); await p.button('Playfair Display', '.menu'); await has('title', 'font', 'Playfair Display'); assert.notEqual(await p.js("return doc().resById.get('title').w"), wide);
    await p.until("[...document.fonts].filter(f => /Playfair/.test(f.family) && f.status === 'loaded').length === 4"); await p.shot('fonts');
    // effects
    await p.js("S.select(['box'])"); await p.press('#props [data-k=shadow]'); await p.button('Media', '.menu'); await p.until("doc().tree.byId.get('box').shadow.includes(', ')");
    await field('shadow-1', '12'); await has('box', 'shadow', '0 1 3 0 #0f172a14, 0 12 24 -6 #0f172a29');
    await p.press('#props [data-k=gradient]'); await p.button('En diagonal', '.menu'); await has('box', 'gradient', '135 #00aa00 #0ea5e9');
    await p.press('#props [data-k=gradient-1]'); await p.button('vino', '.picker'); await has('box', 'gradient', '135 #00aa00 $vino'); await field('gradient-angle', '90'); await has('box', 'gradient', '90 #00aa00 $vino'); await p.shot('effects');
    await p.press('#props [data-k=gradient-angle]'); await p.type('45'); await p.js("S.select(['dot'])"); await sleep(120); assert.equal((await p.node('dot')).gradient, '', 'an unfinished value never lands in another layer'); await has('box', 'gradient', '90 #00aa00 $vino');
    // images: dropped on the canvas, then its menu
    const kids = await p.js('return doc().nodes.length');
    await p.js(`const c = document.createElement('canvas'); c.width = 600; c.height = 400; const x = c.getContext('2d'); x.fillStyle = '#2255aa'; x.fillRect(0, 0, 600, 400); x.fillStyle = '#ffcc33'; x.fillRect(200, 100, 200, 200);
      const t = new DataTransfer(), r = document.querySelector('#canvas').getBoundingClientRect(); t.items.add(new File([await new Promise(ok => c.toBlob(ok))], 'patio.png', { type: 'image/png' }));
      for (const type of ['dragover', 'drop']) document.querySelector('#canvas').dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: t, clientX: r.right - 260, clientY: r.top + 260 }))`);
    await p.until(`doc().nodes.length === ${kids + 1} && doc().nodes.find(n => n.name === 'patio')?.w === 480`, 'a dropped image');
    const photo = await p.js("return doc().nodes.find(n => n.name === 'patio').id"); await p.until(`state.selection.has('${photo}')`); await sleep(150); await has(photo, 'gradient', ''); await p.shot('image');
    await p.press('#props [data-k=image]'); await p.button('Mostrar entera', '.menu'); await has(photo, 'fit', 'contain');
    await p.press('#props [data-k=image]'); await p.button('Quitar imagen', '.menu'); await has(photo, 'image', ''); await p.key('Delete'); await p.until(`doc().nodes.length === ${kids}`);
    // icons
    await p.js("await S.apply([{ op: 'create', node: { id: 'ic', type: 'icon', icon: 'house', x: 420, y: 20 } }], 'x')"); await p.js("S.select(['ic'])");
    await p.press('#props [data-k=icon]'); await p.type('cart'); await p.until("document.querySelectorAll('.picker [role=option]').length < 5"); await p.shot('icon'); await p.key('Enter'); await has('ic', 'icon', 'shopping-cart');
    await field('strokeW', '1,5'); await has('ic', 'strokeW', 1.5); await p.key('z', 'ctrl'); await p.press('#layer-title'); await p.until("state.selection.has('title')");
    // several at once: mixed values and one change for all
    await p.click(...await p.on('#layer-box'), 'ctrl'); await p.until('state.selection.size === 2');
    assert.equal(await p.js('return document.querySelector("#props [data-k=x]").placeholder'), 'Varios');
    await field('x', '30'); await has('title', 'x', 30); await has('box', 'x', 30); await p.shot('multi');
    await p.key('Escape'); await p.key('z', 'ctrl'); await has('box', 'x', 40.5);
    // rename, hide, reorder and reparent from the layers panel
    await p.dbl(...await p.on('#layer-dot .layer-name')); await p.until("document.querySelector('.rename')", 'renaming');
    await p.type('Lacre'); await p.key('Enter'); await has('dot', 'name', 'Lacre');
    await p.press('#layer-dot .see'); await has('dot', 'visible', false);
    const [lx, ly] = await p.on('#layer-dot'), [, ty] = await p.on('#layer-title');
    await p.drag(lx, ly, lx, ty + 9, { hold: () => p.shot('layer-drag') }); await p.until("doc().tree.kids.get('screen')[0] === 'dot'", 'dot at the bottom');
    const [bx, by] = await p.on('#layer-box'), [, ry] = await p.on('#layer-row');
    await p.drag(bx, by, bx, ry); await has('box', 'parent', 'row');
    // tokens of the document
    await p.key('Escape'); await p.key('Escape'); await p.js('S.select([], "")');
    await p.press('[data-k=token-name]'); await p.type('acento'); await p.button('Elegir color', '#props'); await p.type('#123456'); await p.key('Enter');
    await p.until("doc().tokens.acento === '#123456'"); await p.shot('tokens');
    await p.press('[aria-label="Borrar el token vino"]'); await p.until("!document.querySelector('#toast').hidden", 'a token in use is refused'); await p.shot('error');
    assert.ok(await p.js("return 'vino' in doc().tokens"));
    // export
    await p.js("S.select(['screen'])"); await p.press('#export'); await p.until("document.querySelector('dialog iframe')");
    assert.equal(await p.js("return document.querySelector('dialog iframe').getAttribute('sandbox')"), '');
    await sleep(300); await p.shot('export');
    return [p, server];
  },

  async agent() {
    const server = await testServer(), p = await openPage(server.url, 'agent');
    const ask = async text => { await p.press('#agent .composer textarea'); await p.type(text); await p.key('Enter'); };
    const quiet = () => p.until("state.view !== 'main' && !state.talks.get(state.view)?.run && state.talks.get(state.view)?.finished?.size", 'the agent ends', 15_000);
    await p.shot('agent-start');
    const rev = await p.js('return state.docs.main.rev');
    await ask('Añade un aviso');
    await p.until("state.talks.get(state.view)?.run && doc()?.tree.byId.has('aviso') && doc().nodes.length === state.docs.main.nodes.length + 1", 'a node shows before the call is sent');
    await p.until("/Dibujando 1 capa: Aviso/.test(document.querySelector('.now').textContent)", 'progress'); await p.shot('writing');
    await quiet(); assert.ok(await p.js("return document.querySelector('.now').hidden")); await p.until("doc().tree.byId.has('aviso') && state.diffs[state.view].added.length === 3");
    assert.equal(await p.js('return state.docs.main.rev'), rev, 'main untouched'); assert.equal(await p.main('aviso'), null);
    await p.js('(await import("/js/canvas.js")).fit()'); await sleep(80); await p.shot('draft-added');
    // continue the same draft
    const draft = await p.js('return state.view');
    await ask('cambia el título'); await sleep(100); await quiet(); await p.until('state.diffs[state.view].removed.length === 1 && state.diffs[state.view].changed.length >= 1');
    assert.equal(await p.js('return state.view'), draft); await p.js("document.querySelector('.changes').open = true"); await p.shot('draft-all');
    assert.equal(await p.js('return window.pwned'), undefined); assert.equal(await p.js("return document.querySelectorAll('.log img').length"), 0);
    // read only, and switching
    await p.drag(...await p.at(500, 100), ...await p.at(560, 160)); assert.equal((await p.node('aviso')).x, 480);
    await p.js("document.querySelector('#canvas').focus()"); await p.key('b'); await p.until("state.view === 'main'"); await p.shot('main-with-draft'); await p.key('b'); await p.until(`state.view === '${draft}'`);
    await p.button('Aceptar', '#agent'); await p.until("state.view === 'main' && doc().tree.byId.has('aviso') && !doc().tree.byId.has('dot')", 'accepted');
    // What was said stays in the chat, also after loading the page again.
    const said = "[...document.querySelectorAll('.log .user .body')].map(x => x.textContent).join()", told = "document.querySelector('.log .past .end')?.textContent.startsWith('Aceptado')";
    await p.until(`${told} && ${said} === 'Añade un aviso,cambia el título'`, 'the chat is kept'); assert.match(await p.js("return document.querySelector('.log').textContent"), /He agrandado el título/); await p.shot('chat-kept');
    await p.send('Page.reload'); await sleep(500); await p.until(`${told} && ${said} === 'Añade un aviso,cambia el título'`, 'and comes back');
    await p.js("document.querySelector('#canvas').focus()"); await p.key('z', 'ctrl'); await p.until("!doc().tree.byId.has('aviso') && doc().tree.byId.has('dot')", 'one undo takes it all back');
    // Layers added to the chat: from the canvas, with the keyboard and from the chat itself.
    const names = "[...document.querySelectorAll('.composer .chip')].map(x => x.textContent).join()";
    await p.js("await S.setViewport({ x: 120, y: 60, z: 1 }); S.select(['title'])"); await p.until("document.querySelector('#attach')?.offsetWidth", 'the button beside the selection'); await p.shot('attach');
    await p.press('#attach'); await p.until(`${names} === 'Título' && document.querySelector('#attach').hidden && document.activeElement.matches('.composer textarea')`, 'in the chat');
    await p.js("S.select(['row']); document.querySelector('#canvas').focus()"); await p.key('A', 'shift'); await p.until(`${names} === '1Título,2Horas'`, 'two, with numbers');
    await p.js("S.select(['dot'])"); await p.press('.composer .chip-add'); await p.until(`${names} === '1Título,2Horas,3Sello'`); await sleep(80); await p.shot('attached');
    await p.press('.composer .chip[data-id=dot] .chip-off'); await p.press('.composer .chip[data-id=row] .chip-name'); await p.until("state.selection.has('row')", 'goes to its layer');
    await p.js("S.select([])"); await p.press('#agent .composer textarea'); await p.type('cambia el título'); await p.key('Enter'); await quiet();
    const sent = "[...document.querySelectorAll('.log > .user .chip')].map(x => x.textContent).join()"; assert.equal(await p.js(`return ${sent}`), '1Título,2Horas'); assert.equal(await p.js(`return ${names}`), ''); await sleep(80); await p.shot('attached-sent');
    await p.send('Page.reload'); await sleep(500); await p.until('state.drafts.length'); await p.js('await S.setView(state.drafts[0].id)'); await p.until(`${sent} === '1Título,2Horas'`, 'they come back');
    await p.button('Descartar', '#agent'); await p.button('Descartar', '.ask'); await p.until("state.view === 'main' && !state.drafts.length");
    // stop, then discard
    await ask('lento'); await p.until("state.view !== 'main' && doc()?.nodes.length > 14", 'live drawing', 8000); await p.shot('working');
    await p.button('Detener', '#agent'); await quiet(); assert.match(await p.js("return document.querySelector('.log').textContent"), /Detenido/);
    await p.button('Descartar', '#agent'); await p.shot('discard'); await p.button('Descartar', '.ask'); await p.until("state.view === 'main' && !state.drafts.length", 'discarded');
    // failure
    await ask('falla'); await quiet(); assert.match(await p.js("return document.querySelector('.log').textContent"), /Límite de uso/); await p.shot('failed');
    await p.button('Descartar', '#agent'); await p.button('Descartar', '.ask'); await p.until("state.view === 'main'");
    // conflict: main loses what the draft changes
    await ask('cambia'); await quiet(); await p.until('state.diffs[state.view]?.changed.length');
    await p.js("await S.cmd({ cmd: 'apply', label: 'x', ops: [{ op: 'delete', id: 'title' }] })");
    await p.until("!state.docs.main.tree.byId.has('title')"); const mainRev = await p.js('return state.docs.main.rev');
    await p.button('Aceptar', '#agent'); await p.until("document.querySelector('.conflict')", 'conflict explained'); await p.shot('conflict');
    assert.equal(await p.js('return state.docs.main.rev'), mainRev); assert.notEqual(await p.js('return state.view'), 'main');
    return [p, server];
  },

  async team() {
    const server = await testServer(), p = await openPage(server.url, 'team');
    const ask = async text => { await p.press('#agent .composer textarea'); await p.type(text); await p.key('Enter'); };
    const states = () => p.js("return [...document.querySelectorAll('.member .dim')].map(x => x.textContent)");
    await ask('reparte cinco pantallas'); await p.until("document.querySelectorAll('.member').length === 6", 'the agents show', 8000);
    await p.until("[...document.querySelectorAll('.member .dim')].filter(x => x.textContent === 'Dibujando').length >= 3", 'several draw at once', 10_000); await p.shot('team-working');
    assert.ok(await p.js("return document.querySelector('.review [data-k=accept]')?.disabled"), 'nothing to accept yet');
    await p.until("document.querySelector('.log .done')?.textContent.includes('Repartido')", 'the main one ended', 10_000);
    // The conversation of one of them.
    await p.press('.member[data-agent=a2]'); await p.until("document.querySelector('.log .task .peek')?.textContent.includes('La carta')", 'what it was asked');
    assert.match(await p.js("return document.querySelector('#agent textarea').placeholder"), /cambio a La carta/); await sleep(150); await p.shot('team-one');
    await p.until("S.atWork(state.view) === 0", 'all ended', 15_000); assert.deepEqual(await states(), ['Listo', 'Listo', 'Listo', 'Listo', 'Listo', 'Con error']);
    const draft = await p.js('return state.view'), n = await p.js('return doc().nodes.length');
    await ask('agrega algo'); await p.until("doc().nodes.some(x => x.name === 'Extra' && x.parent === 'carta')", 'only its screen changes', 8000); await p.until("S.atWork(state.view) === 0");
    assert.equal(await p.js('return doc().nodes.length'), n + 1); assert.equal(await p.js("return [...document.querySelectorAll('.log .user .body')].map(x => x.textContent).join()"), 'agrega algo');
    // A layer of another screen offers the agent that made it.
    await p.js("S.select(['reservas'])"); await p.button('Pedírselo a Reservas', '#agent'); assert.equal(await p.js("return document.querySelector('.member[aria-current=true]').dataset.agent"), 'a3');
    // It is all there after loading the page again.
    await p.send('Page.reload'); await sleep(500); await p.until('state.drafts.length'); await p.js('await S.setView(state.drafts[0].id)'); assert.equal(await p.js('return state.view'), draft);
    await p.until("document.querySelectorAll('.member').length === 6"); await p.press('.member[data-agent=a2]'); await p.until("document.querySelectorAll('.log .user, .log .task').length === 2", 'with its conversation'); await p.shot('team-back');
    assert.deepEqual(await states(), ['Listo', 'Listo', 'Listo', 'Listo', 'Listo', 'Con error']);
    await p.button('Aceptar', '#agent'); await p.until("state.view === 'main' && doc().tree.byId.has('contacto')", 'accepted'); assert.ok(await p.js("return document.querySelector('.team').hidden")); await p.until("/^Lo que dijeron \\d agentes$/.test(document.querySelector('.past .parts summary')?.textContent) && [...document.querySelectorAll('.past .parts .user .body')].some(x => x.textContent === 'La carta: agrega algo')", 'what each one said is kept');
    // Stopping all of them.
    await ask('reparte otra vez, lo mismo'); await p.until("state.view !== 'main'"); await p.until("state.talks.get(state.view)?.result === 'error'", 'the ids are taken: it is told');
    await p.button('Descartar', '#agent').catch(() => {});
    return [p, server];
  },

  async guides() {
    const server = await testServer(), p = await openPage(server.url, 'guides');
    const fill = async (sel, text) => { await p.press(sel); await p.js(`document.querySelector('${sel}').select()`); await p.type(text); };
    await p.until("document.querySelector('.guides-open')"); await p.button('Reglas', '#agent'); await p.until("document.querySelector('dialog.guides[open]')"); await sleep(250); await p.shot('guides-empty');
    await p.button('Regla', '.guide-tools'); await fill('.guide-field input', 'Tono'); await fill('.guide-text', 'Hablar de vos.'); await p.button('Guardar', '.guides');
    await p.until("document.querySelectorAll('.guide-row').length === 1", 'saved');
    // Leaving one keeps it; a skill comes from a file, with its name and when to use it.
    await p.button('Skill', '.guide-tools'); await fill('.guide-field input', 'Tablas'); await fill('.guide-text', 'Filas de 40.');
    await p.js(`const f = new File(['---\\nname: formularios\\ndescription: >\\n  Cuando hay\\n  campos\\n---\\n# Formularios\\n\\nVer [más](references/campos.md).'], 'SKILL.md'), t = new DataTransfer(); t.items.add(f);
      document.querySelector('dialog.guides').dispatchEvent(new DragEvent('drop', { dataTransfer: t, bubbles: true, cancelable: true }))`);
    await p.until("document.querySelectorAll('.guide-row').length === 3 && document.querySelector('.guide-field textarea')?.value === 'Cuando hay campos'", 'both'); assert.match(await p.js("return document.querySelector('.guide-foot .note').textContent"), /otros archivos/); await p.shot('guides');
    // To all the projects, off, and out and back.
    await p.button('Todos los proyectos', '.guides'); await p.until("document.querySelectorAll('.guide-list ul').length === 2", 'moved');
    await p.js("document.querySelector('[aria-label=\"Usar «Tablas»\"]').click()"); await p.until("document.querySelector('.guides-open').textContent === 'Reglas · 2'", 'the count');
    await p.button('Quitar', '.guides'); await p.until("document.querySelectorAll('.guide-row').length === 2"); await p.button('Deshacer', '.guides'); await p.until("document.querySelectorAll('.guide-row').length === 3");
    await p.key('Escape'); await p.until("!document.querySelector('dialog')", 'closed');
    await p.press('#agent .composer textarea'); await p.type('Añade un aviso'); await p.key('Enter'); await p.until("/CONOCE 2 reglas/.test(document.querySelector('.log').textContent)", 'the AI gets them', 8000);
    const h = await openPage(server.home, 'guides-home', { home: true }); await h.until("state.projectsReady"); await h.press('#guides'); await h.until("document.querySelectorAll('.guide-row').length === 1", 'only the general ones'); await sleep(250); await h.shot('guides-home');
    assert.deepEqual(h.problems, []); await h.close();
    return [p, server];
  },

  async parts() {
    const server = await testServer(), p = await openPage(server.url, 'parts');
    const pick = async (...ids) => { await p.js(`S.select(${JSON.stringify(ids)})`); await sleep(40); };
    const has = (code, what) => p.until(code, what), kids = id => `doc().nodes.filter(n => n.parent === '${id}')`, toast = () => p.js("return document.querySelector('#toast').textContent");
    const act = (ops) => p.js(`const r = await S.apply(${JSON.stringify(ops)}, 'x'); if (!r.ok) throw new Error(r.error.message); return r.ids`);
    const labels = "[...document.querySelectorAll('.part-row .part-name')].map(x => x.textContent).join()";
    // from a frame, with the keyboard; then the panel
    await pick('h1'); await p.js("document.querySelector('#canvas').focus()"); await p.key('k', 'ctrl', 'alt'); await has("doc().tree.byId.get('h1').component === 'main'", 'a component');
    await p.press('#tab-parts'); await has(`${labels} === 'Hora 20:30'`, 'it is listed'); await p.js("window.bloodfgTheme.set('light')"); await p.shot('parts-one');
    // a click inserts, a drag drops it in a frame
    await pick(); await p.press('.part-item'); await has("S.selected()[0]?.source === 'h1' && S.selected()[0].parent === ''", 'inserted');
    const [free] = await p.selected();
    const from = await p.on('.part-item'); await p.drag(...from, ...await p.at(120, 480), { hold: () => p.shot('parts-drag') }); await has(`S.selected()[0]?.source === 'h1' && S.selected()[0].id !== '${free}'`, 'dropped');
    const [dropped] = await p.selected(); assert.deepEqual(await p.js(`const n = doc().tree.byId.get('${dropped}'); return [n.parent, n.x, n.y]`), ['screen', 80, 460]);
    assert.equal(await p.js(`return ${kids(dropped)}[0].text`), '20:30');
    // own changes survive those of the component, and are forgotten with a button
    const label = await p.js(`return ${kids(free)}[0].id`);
    await act([{ op: 'update', id: label, set: { text: 'Propio' } }]); await pick('h1'); await p.press('#props [data-k=radius]'); await p.js("document.querySelector('#props [data-k=radius]').select()"); await p.type('19'); await p.key('Enter');
    await act([{ op: 'update', id: 't1', set: { text: '22:00', fontSize: 20 } }]);
    assert.deepEqual(await p.js(`return ['${free}', '${dropped}'].map(id => [doc().tree.byId.get(id).radius, ${kids('ID').replace("'ID'", 'id')}[0].text, ${kids('ID').replace("'ID'", 'id')}[0].fontSize])`), [[19, 'Propio', 20], [19, '22:00', 20]]);
    await pick(free); await p.shot('parts-instance'); await p.press('.part-props [data-k=reset]'); await has(`doc().tree.byId.get('${label}').text === '22:00'`, 'reset');
    await p.press('.part-props [data-k=go-main]'); await has("state.selection.has('h1')", 'go to the component');
    // rename in the panel
    await p.press('.part-item'); await sleep(150); await p.key('z', 'ctrl'); await p.js("document.querySelector('.part-item').focus()"); await p.key('F2'); await has("document.querySelector('.part-rename')", 'rename'); await p.type('Botón hora'); await p.key('Enter');
    await has(`${labels} === 'Botón hora' && doc().tree.byId.get('${free}').name === 'Botón hora'`, 'renamed, and its instances');
    // a layer of an instance cannot be deleted, so it hides; and nothing can be dropped in it
    await pick(label); await p.js("document.querySelector('#canvas').focus()"); await p.key('Delete'); await has(`doc().tree.byId.get('${label}').visible === false`, 'hidden'); assert.match(await toast(), /no se borran/); await p.key('z', 'ctrl');
    // copy and paste of a component is an instance; duplicate too
    await pick('h1'); await p.key('d', 'ctrl'); await has("S.selected()[0]?.source === 'h1'", 'duplicate is an instance'); await p.key('z', 'ctrl'); await has("!S.selected()[0] || S.selected()[0].id === 'h1'");
    const clip = type => `document.dispatchEvent(new ClipboardEvent('${type}', { clipboardData: window.clip ||= new DataTransfer(), bubbles: true, cancelable: true }));`;
    await p.js(`S.select(['row']); document.querySelector('#canvas').focus(); ${clip('copy')} ${clip('paste')}`); await has("S.selected()[0] && S.selected()[0].id !== 'row' && S.selected()[0].parent === 'screen'", 'pasted');
    assert.deepEqual(await p.js("const id = S.selected()[0].id; return doc().nodes.filter(n => n.parent === id).map(n => [n.component, n.source])"), [['', ''], ['', 'h1'], ['', '']]); await p.key('Delete');
    // several layers of other types
    await pick('box', 'dot'); await p.press('.part-props [data-k=make]'); await has("S.selected()[0]?.component === 'main' && doc().nodes.filter(n => n.parent === S.selected()[0].id).length === 2", 'wrapped');
    const [wrap] = await p.selected(); assert.deepEqual(await p.js("return ['box', 'dot'].map(id => { const r = doc().resById.get(id); return [r.x, r.y, r.w, r.h]; })"), [[24, 220, 200, 90], [270, 440, 160, 160]], 'nothing moves');
    // another component in its place, and back
    await pick(free); await p.press('.part-props [data-k=swap]'); await p.button('Componente', '.menu'); await has(`doc().tree.byId.get('${free}').source === '${wrap}'`, 'swapped'); await p.key('z', 'ctrl'); await has(`doc().tree.byId.get('${free}').source === 'h1'`);
    // deleting it with instances asks first
    const n = await p.js('return doc().nodes.length');
    await pick('h1'); await p.js("document.querySelector('#canvas').focus()"); await p.key('Delete'); await has("document.querySelector('dialog.ask-box')", 'asks'); await p.shot('parts-delete'); await p.button('Cancelar', '.ask-box'); assert.equal(await p.js('return doc().nodes.length'), n);
    await p.key('Delete'); await p.button('Separar y borrar', '.ask-box'); await has(`!doc().tree.byId.has('h1') && doc().tree.byId.get('${free}').source === ''`, 'detached and deleted'); await p.js("document.querySelector('#canvas').focus()"); await p.key('z', 'ctrl'); await has("doc().tree.byId.has('h1')");
    // detach
    await pick(dropped); await p.press('.part-props [data-k=detach]'); await has(`doc().tree.byId.get('${dropped}').source === ''`, 'detached');
    // a component of light texts without a background is seen in the panel, and a dark one too
    await act([['pale', '#fafafa'], ['inky', '#111111']].flatMap(([id, fill]) => [{ op: 'create', node: { id, type: 'frame', name: id, x: 900, w: 80, h: 40, fill: '' } }, { op: 'create', node: { type: 'text', parent: id, text: 'Hola', fill } }, { op: 'component', id }]));
    await p.press('#tab-parts');
    const behind = name => p.js(`return [...document.querySelectorAll('.parts .thumb')].find(c => c.parentElement.textContent.includes('${name}'))?.style.background || ''`);
    await p.until("document.querySelector('.parts').textContent.includes('inky')", 'both listed'); await p.shot('parts-thumbs');
    assert.deepEqual([await behind('pale'), await behind('inky')], ['rgb(27, 29, 33)', 'rgb(255, 255, 255)']); await act([{ op: 'delete', id: 'pale' }, { op: 'delete', id: 'inky' }]); await p.press('#tab-layers');
    // the agent finds what is repeated
    await p.js("S.select(['row'])"); await act([{ op: 'detach', id: free }]); await act([{ op: 'detach', id: 'h1' }]);
    await p.press('#tab-parts'); await p.button('Armar componentes', '.parts'); await has("state.view !== 'main' && !state.talks.get(state.view)?.run && state.diffs[state.view]?.changed.length", 'the draft');
    assert.ok(!(await p.js("return document.querySelector('.log').textContent")).includes('FALTA')); await p.shot('parts-agent');
    await p.button('Aceptar', '#agent'); await has("state.view === 'main' && doc().tree.byId.get('h0').source === 'h1'", 'accepted'); assert.equal(await p.js("return doc().tree.byId.get('h0').overrides.includes('fill')"), true);
    return [p, server];
  },

  async variants() {
    const server = await testServer(), p = await openPage(server.url, 'variants');
    const pick = async (...ids) => { await p.js(`S.select(${JSON.stringify(ids)})`); await sleep(40); };
    const has = (code, what) => p.until(code, what), node = id => `doc().tree.byId.get('${id}')`, toast = () => p.js("return document.querySelector('#toast').textContent");
    const write = async (k, v) => { await p.press(`.part-props [data-k="${k}"]`); await p.js(`document.querySelector('.part-props [data-k="${k}"]').select()`); await p.type(v); await p.key('Enter'); };
    const act = ops => p.js(`const r = await S.apply(${JSON.stringify(ops)}, 'x'); if (!r.ok) throw new Error(r.error.message); return r.ids`);
    const before = await p.js("return ['h0', 'h2', 'dot'].map(id => doc().resById.get(id).x)");
    await act([{ op: 'component', id: 'h1', name: 'Hora' }, { op: 'convert', id: 'h2', component: 'h1' }]);
    // a copy to edit; the design keeps an instance where the component was
    await pick('h1'); await p.press('.part-props [data-k=variant]'); await has("S.selected()[0]?.variant === 'Estado=activo'", 'the new variant'); assert.match(await toast(), /quedó una instancia/);
    const [active] = await p.selected(), set = await p.js("return S.selected()[0].parent");
    assert.deepEqual(await p.js("return ['h0', 'h2', 'dot'].map(id => doc().resById.get(id).x)"), before); assert.equal(await p.js("return doc().tree.kids.get('row').length"), 3);
    await act([{ op: 'update', id: active, set: { fill: '$vino' } }]); await act([{ op: 'update', id: await p.js(`return doc().tree.kids.get('${active}')[0]`), set: { fill: '#ffffff' } }]);
    // choose it on an instance: its text stays
    await pick('h2'); await p.press('[data-k="variant-Estado"]'); await p.button('activo', '.menu'); await has(`${node('h2')}.source === '${active}'`, 'variant chosen'); assert.equal((await p.node('t2')).text, '21:00'); assert.equal((await p.node('t2')).fill, '#ffffff');
    // properties and values of the group
    await pick(set); await p.press('.part-props [data-k=property]'); await has(`${node(active)}.variant === 'Estado=activo, Tamaño=normal'`, 'a property'); await write('prop-Tamaño', 'Medida'); await has(`${node(active)}.variant.includes('Medida=normal')`, 'renamed');
    await write('value-Estado-activo', 'elegida'); await has(`${node(active)}.variant.startsWith('Estado=elegida')`, 'value renamed');
    await p.press('.part-props [data-k=variant]'); await has("S.selected()[0]?.variant.startsWith('Estado=activo')", 'one more'); await write('value-Medida', 'grande'); await has("S.selected()[0].variant === 'Estado=activo, Medida=grande'", 'a new value');
    // one that is not there: the nearest, and it says so; twice the same: refused
    await pick('h2'); await p.press('[data-k="variant-Medida"]'); await p.button('grande', '.menu'); await has(`${node('h2')}.source !== '${active}'`); await sleep(100); assert.match(await toast(), /No hay una variante con Medida «grande»/);
    await pick(active); await write('value-Estado', 'normal'); await has("document.querySelector('#toast.bad')", 'refused'); assert.match(await toast(), /Ya hay una variante «normal · normal»/); assert.equal((await p.node(active)).variant, 'Estado=elegida, Medida=normal');
    // the panel, and the group on the canvas
    await p.press('#tab-parts'); await p.press('.part-row .twist'); await has("document.querySelectorAll('.part-row.sub').length === 3", 'its variants'); await pick(set); await p.js("(await import('/js/canvas.js')).fit()"); await p.js("window.bloodfgTheme.set('light')"); await sleep(150); await p.shot('variants-light');
    await p.js("window.bloodfgTheme.set('dark')"); await sleep(150); await p.shot('variants-dark'); await pick('h2'); await p.press('#tab-layers'); await p.shot('variants-instance-dark'); await p.js("window.bloodfgTheme.set('light')");
    // a value in use is not deleted silently
    await pick(set); await p.press('.part-props [data-k="drop-Medida-grande"]'); await has("document.querySelector('dialog.ask-box')", 'asks'); await p.button('Separar y borrar', '.ask-box'); await has(`${node('h2')}.source === '' && doc().tree.kids.get('${set}').length === 2`, 'value deleted');
    await p.js("document.querySelector('#canvas').focus()"); await pick(active); await p.key('d', 'ctrl'); await has(`doc().tree.kids.get('${set}').length === 3`, 'the copy of a variant is another one');
    await pick(set); await p.press('.part-props [data-k=ungroup]'); await has(`!doc().tree.byId.has('${set}') && ${node(active)}.component === 'main'`, 'ungrouped');
    return [p, server];
  },

  async painting() {
    const server = await testServer({ empty: true }), p = await openPage(server.url, 'painting');
    const node = (id, parent, more) => ({ op: 'create', node: { id, parent, type: 'frame', x: 0, y: 0, ...more } });
    await p.js(`await S.cmd({ cmd: 'apply', label: 'x', ops: ${JSON.stringify([
      node('phone', '', { w: 200, h: 200, radius: 60, fill: '#ffffff' }), node('bar', 'phone', { y: 100, w: 200, h: 100, fill: '#ff0000' }),
      node('tight', '', { x: 300, w: 120, h: 40, fill: '#ffffff' }), node('pill', 'tight', { w: 120, h: 40, fill: '#ffffff', stroke: '#0000ff', strokeW: 4 }),
    ])} }); S.select([])`);
    await p.until('doc().nodes.length === 4'); await sleep(100); await p.shot('clips');
    const read = () => p.js(`const c = document.querySelector('#canvas'), k = c.width / c.getBoundingClientRect().width, v = state.viewport;
      return [[4, 196], [196, 196], [100, 196], [30, 170], [360, 1], [360, 3], [360, 6], [301, 20], [419, 20], [360, 39]].map(([x, y]) => [...c.getContext('2d').getImageData((x * v.z + v.x) * k, (y * v.z + v.y) * k, 1, 1).data].slice(0, 3).join())`);
    let pixels = await read(); // a busy computer paints later
    for (let i = 0; i < 30 && pixels[3] !== '255,0,0'; i++) { await sleep(100); pixels = await read(); }
    const [left, right, ...rest] = pixels, red = '255,0,0', blue = '0,0,255';
    // Behind them is the desk, grey and shaded by the sheets, so both corners need not be equal.
    for (const c of [left, right]) { const v = c.split(',').map(Number); assert.ok(Math.max(...v) - Math.min(...v) < 20, 'the round parent cuts the corners of its child: ' + c); }
    assert.deepEqual(rest, [red, red, blue, blue, '255,255,255', blue, blue, blue], 'the whole stroke is inside its box');
    return [p, server];
  },

  async projects() {
    const server = await testServer(), p = await openPage(server.home, 'projects', { home: true });
    // While a page is being replaced there is nothing to ask.
    const arrive = async (want, what) => { for (const end = Date.now() + 8000; Date.now() < end; await sleep(40)) try { if (await p.js(`return !!(document.readyState === 'complete' && (${want}))`)) return; } catch { /* leaving */ } throw new Error('Timed out: ' + what); };
    const editor = name => arrive(`location.pathname.startsWith('/p/') && S.doc() && document.querySelector('#project').textContent.includes(${JSON.stringify(name)})`, 'editor of ' + name);
    const start = () => arrive("location.pathname === '/' && state.projectsReady && document.querySelector('#grid').children.length", 'start screen');
    const names = () => p.js("return [...document.querySelectorAll('#grid .card-name')].map(e => e.textContent)");
    const card = name => p.js(`return [...document.querySelectorAll('#grid .project')].find(c => c.querySelector('.card-name').textContent === ${JSON.stringify(name)})?.dataset.id || ''`);
    const option = async (name, item) => { await p.press(`[data-id="${await card(name)}"] [aria-haspopup]`); await p.button(item, '.menu'); };
    const said = (text, inside, on = p) => on.until(`document.querySelector(${JSON.stringify(inside)})?.textContent.includes(${JSON.stringify(text)})`, text);
    const retype = async text => { await p.key('a', 'ctrl'); await p.type(text); };

    // the card, with its picture, and the names
    assert.deepEqual(await names(), ['La Taberna']);
    await p.until("document.querySelector('#grid img')?.naturalWidth > 100", 'thumbnail drawn'); await p.shot('home');
    for (const end = Date.now() + 5000; !server.work.disk.list()[0].thumb && Date.now() < end;) await sleep(30);
    assert.ok(server.work.disk.list()[0].thumb, 'and kept');
    await p.js("document.querySelector('#grid a').focus()"); await p.key('F2'); await p.until("document.querySelector('dialog input')"); await retype('Casa <b>Pepe</b>'); await p.key('Enter');
    await p.until("document.querySelector('.card-name').textContent === 'Casa <b>Pepe</b>'", 'renamed with the keyboard');
    // create, and come back
    await p.press('#new'); await p.until("document.querySelector('dialog input')"); await retype('Web nueva'); await p.key('Enter');
    await editor('Web nueva'); const fresh = await p.js('return S.project'); assert.equal(await p.js('return doc().nodes.length'), 0);
    await p.js("await S.cmd({ cmd: 'apply', label: 'x', ops: [{ op: 'token_set', name: 'vino', value: '#0044cc' }, { op: 'create', node: { id: 'hoja', type: 'frame', name: 'Hoja', w: 200, h: 200, fill: '$vino' } }] })");
    await p.send('Page.reload'); await editor('Web nueva'); await arrive("doc().tree.byId.has('hoja')", 'the same project after reloading');
    await p.press('#project'); await p.shot('project-menu'); await p.button('Casa <b>Pepe', '.menu'); await editor('Casa <b>Pepe'); await arrive("doc().tree.byId.has('title')", 'switched');
    await p.js('history.back()'); await editor('Web nueva'); assert.equal(await p.js('return S.project'), fresh, 'back works');
    // two pages with different projects at once
    const q = await openPage(server.url, 'projects-2');
    await p.js("await S.cmd({ cmd: 'apply', label: 'x', ops: [{ op: 'create', node: { id: 'solo', type: 'rect' } }] })"); await p.until("doc().tree.byId.has('solo')");
    assert.equal(await q.main('solo'), null); assert.ok(await q.main('title'));
    // send a screen: a color with the same name and another value keeps the look
    const wine = await q.js("return doc().tokens.vino");
    await q.js("S.select(['screen'])"); await q.press('[data-k=send-out]'); await q.until("document.querySelector('dialog.send')"); await sleep(100); await q.shot('send');
    await q.js(`document.querySelector('.targets input[value="${fresh}"]').click()`); await q.button('Mover', 'dialog footer');
    await q.until("!document.querySelector('dialog') && !doc().tree.byId.has('screen')", 'gone from here'); await p.until("doc().tree.byId.has('screen')", 'and there at once');
    assert.equal(await p.js("return doc().tokens['vino-2']"), wine); assert.equal(await p.js("return doc().res.find(n => n.id === 'h0').fill"), wine); assert.equal(await p.js("return doc().tokens.vino"), '#0044cc');
    await said('movido a «Web nueva»', '#toast', q);
    await q.js("document.querySelector('#canvas').focus()"); await q.key('z', 'ctrl'); await q.until("doc().tree.byId.has('title')", 'undo brings it back');
    // an AI goes on while the person is in another project
    await q.js("document.querySelector('#agent textarea').focus()"); await q.type('lento'); await q.key('Enter'); await q.until("state.view !== 'main' && doc()?.nodes.length > 14", 'drawing');
    const draft = await q.js('return state.view');
    await p.js("location.href = '/'"); await start(); await said('IA trabajando', '#grid'); await p.shot('home-working');
    await q.js("location.href = '/'"); await sleep(400);
    await p.js(`document.querySelector('[data-id="${server.url.split('/').at(-1)}"] a').click()`); await editor('Casa <b>Pepe');
    await arrive(`state.drafts.length && (S.setView('${draft}'), document.querySelector('.log')?.textContent.includes('lento'))`, 'the conversation is back');
    await p.until(`state.view === '${draft}' && doc()`, 'the draft'); const steps = await p.js('return doc().nodes.length'); await p.until(`doc().nodes.length > ${steps}`, 'and it goes on'); await p.shot('talk-back');
    await p.button('Detener', '#agent'); await p.until('!state.talks.get(state.view)?.run', 'stopped');
    await p.send('Page.reload'); await arrive(`state.drafts.length && (S.setView('${draft}'), document.querySelector('.log')?.textContent.includes('lento'))`, 'an ended conversation is back too');
    // the trash: it says what happens, gives back, and erases only after asking again
    await p.js("location.href = '/'"); await start(); await option('Casa <b>Pepe</b>', 'Mover a la papelera'); await said('con sus borradores', 'dialog'); await p.shot('trash-ask');
    await p.button('Cancelar', 'dialog'); assert.equal((await names()).length, 2);
    await option('Casa <b>Pepe</b>', 'Duplicar'); await p.until("document.querySelectorAll('#grid .project').length === 3", 'duplicated');
    await option('Casa <b>Pepe</b> (copia)', 'Mover a la papelera'); await p.button('Mover', 'dialog'); await p.until("document.querySelectorAll('#grid .project').length === 2");
    const inTrash = () => server.work.disk.list().filter(e => e.trashed).length; assert.equal(inTrash(), 1);
    await p.button('Papelera', '#places'); await p.button('Restaurar', '#grid'); await p.until("!document.querySelector('#grid .project')"); assert.equal(inTrash(), 0); await p.shot('trash-empty');
    await p.button('Proyectos', '#places'); await option('Casa <b>Pepe</b> (copia)', 'Mover a la papelera'); await p.button('Mover', 'dialog'); await p.until("document.querySelectorAll('#grid .project').length === 2");
    await p.button('Papelera', '#places'); await p.button('Eliminar', '#grid'); await said('No se puede deshacer', 'dialog'); assert.equal(server.work.disk.entries.size, 3, 'not yet');
    await p.button('Eliminar para siempre', 'dialog'); await p.until("!document.querySelector('#grid .project')"); assert.equal(server.work.disk.entries.size, 2);
    // split: one project for each design
    await p.button('Proyectos', '#places'); await option('Web nueva', 'Dividir'); await p.until("document.querySelectorAll('.group-card').length === 3", 'proposed groups'); await p.shot('split');
    await p.button('Crear 2 proyectos', 'dialog'); await p.until("!document.querySelector('dialog') && document.querySelectorAll('#grid .project').length === 4", 'split');
    assert.deepEqual(new Set(await names()), new Set(['Casa <b>Pepe</b>', 'Web nueva', 'Reserva', 'solo'].map(n => (n === 'solo' ? 'rect' : n))));
    // looking for one, and an address that is not a project
    await p.key('/'); await p.type('RESÉR'); await p.until("document.querySelectorAll('#grid .project').length === 1"); assert.deepEqual(await names(), ['Reserva']); await p.key('Escape');
    await p.js("location.href = '/p/p0000000000ff'"); await start(); await said('ya no existe', '#toast');
    await q.close(); p.problems.push(...q.problems);
    return [p, server];
  },

  async states() {
    const server = await testServer({ empty: true }), p = await openPage(server.url, 'states');
    await p.shot('empty'); await p.press('#help'); await p.until("document.querySelector('dialog.help')"); await p.shot('help'); assert.ok(!(await p.js('return document.body.textContent')).includes('[object')); await p.key('Escape');
    // menus, theme (remembered) and panels
    await p.press('#zoom'); await p.button('200 %', '.menu'); await p.until('state.viewport.z === 2', 'zoom from its menu');
    await p.press('#theme'); await p.button('Oscuro', '.menu'); await p.until("document.documentElement.dataset.theme === 'dark'"); assert.equal(await p.js("return localStorage.getItem('bloodfg.theme')"), 'dark');
    await p.press('#theme'); await p.button('Claro', '.menu'); await p.until("document.documentElement.dataset.theme === 'light'"); await p.shot('light');
    const width = () => p.js("return document.querySelector('#stage').clientWidth"), narrow = await width();
    await p.press('#panels'); assert.ok(await width() > narrow + 400, 'the canvas takes the room of the panels');
    await p.js("document.querySelector('#canvas').focus()"); await p.key('a'); assert.ok(await p.js("return document.activeElement.matches('#agent textarea')"), 'A opens the agent'); await p.press('#right'); assert.equal(await width(), narrow);
    await p.js("state.providers = state.providers.map(x => ({ ...x, installed: false })); S.emit('providers')"); await p.shot('no-agents');
    assert.match(await p.js("return document.querySelector('.setup').textContent"), /fake login.*otro login/); assert.ok(await p.js("return document.querySelector('.go').disabled"));
    await server.close(); await p.until("state.status === 'offline'"); await sleep(100); await p.shot('offline');
    const again = await testServer({ port: server.port });
    await p.until("state.status === 'online' && doc().nodes.length > 5", 'reconnected by itself', 15_000);
    // big document
    const big = await testServer({ layers: 2000 }), q = await openPage(big.url);
    // Slow drawing is slow every time; something else running on the computer is not.
    let ms = [0, Infinity];
    for (let round = 0; round < 3 && ms[1] >= 40; round++) ms = await q.js(`const C = await import('/js/canvas.js'); C.fit(); const times = []; let last = performance.now();
      for (let i = 0; i < 60; i++) { S.setViewport({ ...state.viewport, x: state.viewport.x + 3 }); await new Promise(requestAnimationFrame); const t = performance.now(); times.push(t - last); last = t; }
      times.sort((a, b) => a - b); return [times[30], times[57]]`);
    console.log(`  2000 layers in view, frame time: median ${ms[0].toFixed(1)} ms, p95 ${ms[1].toFixed(1)} ms`);
    assert.ok(ms[1] < 40); await q.shot('big');
    await q.close(); await big.close(); p.problems.push(...q.problems);
    p.problems.splice(0, p.problems.length, ...p.problems.filter(x => !/WebSocket|Failed to/.test(x)));
    return [p, again];
  },
};

const only = process.argv[3];
if (!only) { // each group in its own process: servers share one guard for their AI processes
  // Four at a time: with more, the computer is too busy for the time limits. The slowest go first.
  const codes = [], left = Object.keys(groups).sort((x, y) => String(groups[y]).length - String(groups[x]).length);
  await Promise.all([1, 2, 3, 4].map(async () => {
    for (let g; (g = left.shift());) codes.push(await new Promise(done => spawn(process.execPath, [process.argv[1], shots || '', g], { stdio: 'inherit' }).on('close', done)));
  }));
  process.exit(codes.some(Boolean) ? 1 : 0);
}
await Promise.all(Object.entries(groups).filter(([n]) => !only || n === only).map(async ([name, run]) => {
  try {
    const [p, server] = await run();
    assert.deepEqual(p.problems, [], 'errors in the page');
    await p.close(); await server.close();
    console.log(`ok   ${name}`);
  } catch (e) { process.exitCode = 1; await opened[name]?.shot(`FAIL-${name}`).catch(() => {}); console.log(`FAIL ${name}: ${e.stack.split('\n').slice(0, 6).join("\n")}`); }
}));
for (const { chrome, profile } of started.splice(0)) {
  kill(chrome); await sleep(150);
  try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 8, retryDelay: 150 }); } catch { /* still closing */ }
}
process.exit();
