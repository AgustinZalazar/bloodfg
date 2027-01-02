// The pictures that an AI paints, and the sites that the person gives it as a reference.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { colorsOf, paintJob, repaint } from '../src/painting.mjs';
import { allowed, isPublic, lookAt } from '../src/site.mjs';
import { findBrowser, installedBrowser } from '../src/render.mjs';
import { scaled } from '../src/drawings.mjs';
import { bearer, serve, session } from './helpers.mjs';

const skip = !findBrowser() && 'no Chrome or Edge here';
const post = async (app, where, token, body) => (await fetch(app.url + where, { method: 'POST', headers: { authorization: `Bearer ${token}` }, body: JSON.stringify(body) })).json();
const half = '<svg viewBox="0 0 100 50"><rect width="50" height="50" fill="#ff0000"/></svg>';

test('an SVG becomes an image of the project, in every texture', { skip }, async t => {
  const app = await serve(t, { createEngine: undefined }), s = await session(app), ids = new Set();
  for (const texture of ['none', 'grain', 'dots', 'brush', 'halftone']) {
    const r = await post(app, '/api/paint', s.token, { svg: half, w: 200, h: 100, name: 'Half', texture });
    assert.ok(r.ok, JSON.stringify(r).slice(0, 300)); ids.add(r.id); assert.ok(r.look.length > 100);
    const img = app.work.use(app.project).assets.list().find(i => i.id === r.id); assert.deepEqual([img.ext, img.w, img.h, img.name], ['webp', 300, 150, 'Half']);
  }
  assert.equal(ids.size, 5, 'each texture is another picture');
  assert.equal((await post(app, '/api/paint', s.token, { svg: half, w: 200, h: 100, texture: 'dots' })).id, [...ids][2], 'the same request, the same picture');
  assert.ok((await bearer(app, s.token, { cmd: 'apply', target: s.draft, ops: [{ op: 'create', node: { type: 'rect', image: [...ids][0] } }] })).ok);
  for (const [svg, re] of [['<svg viewBox="0 0 9 9"><path></svg>', /not valid XML/], ['<svg viewBox="0 0 9 9"></svg>', /Nothing can be seen/]]) assert.match((await post(app, '/api/paint', s.token, { svg, w: 90, h: 90 })).error.message, re);
  // Nothing in it runs nor leaves the page, and the browser goes on working.
  assert.ok((await post(app, '/api/paint', s.token, { svg: '<svg viewBox="0 0 9 9" onload="while(1);"><style>@import url(http://127.0.0.1:1/x.css);</style><rect width="9" height="9"/></svg>', w: 90, h: 90 })).ok);
  assert.equal((await post(app, '/api/paint', 'nope', { svg: half, w: 9, h: 9 })).error.code, 'unauthorized');
});

test('a picture is painted again in other colors', { skip }, async t => {
  const app = await serve(t, { createEngine: undefined }), s = await session(app), ask = body => post(app, '/api/paint', s.token, body);
  const one = await ask({ svg: half.replace('#ff0000', '#F00'), w: 200, h: 100, texture: 'dots' }); assert.deepEqual(one.colors, ['#ff0000']);
  const two = await ask({ from: one.id, colors: { '#ff0000': '#0000ff' }, add: '<circle cx="75" cy="25" r="9" fill="#00ff00"/>' });
  assert.ok(two.ok, JSON.stringify(two).slice(0, 200)); assert.notEqual(two.id, one.id); assert.deepEqual([two.w, two.colors], [200, ['#0000ff', '#00ff00']]);
  assert.match((await ask({ from: one.id, colors: { '#123456': '#0000ff' } })).error.message, /does not have #123456. Its colors are: #ff0000/);
  assert.match((await ask({ from: '../x', colors: {} })).error.message, /"from"/); assert.match(repaint({ svg: half }, { colors: { red: '#000000' } }).error.error.message, /#rrggbb/);
  assert.deepEqual(colorsOf('#abc #aabbcc #11223344'), ['#aabbcc']);
});

test('what cannot be painted says why, and the size is that of the request', () => {
  const ask = { svg: half, w: 10, h: 10 };
  for (const [more, re] of [[{ svg: 'x' }, /one <svg>/], [{ svg: '<svg><foreignObject/></svg>' }, /foreignObject/], [{ svg: '<svg><image href="a"/></svg>' }, /image/], [{ w: 1 }, /from 8/], [{ texture: 'oil' }, /"texture"/], [{ amount: 2 }, /"amount"/]]) assert.match(paintJob({ ...ask, ...more }).error.error.message, re);
  assert.match(paintJob({ svg: '<svg width="30" height="20" fill="red"><g/></svg>', w: 60, h: 40 }).job.svg, /viewBox="0 0 30 20" width="60" height="40" preserveAspectRatio="xMidYMid slice" fill="red">/);
  const big = paintJob({ ...ask, w: 3000, h: 3000 }).job; assert.ok(big.scale * 3000 < 2300);
  const f = (id, more) => ({ id, type: 'frame', name: id, parent: '', x: 0, y: 0, w: 10, h: 10, image: '', source: '', ...more });
  assert.equal(scaled([f('a', { image: 'i' }), f('b')], 'a', 'b')[0].set.image, 'i', 'a painted drawing has no layers');
});

test('an AI only looks at public sites that the person wrote', () => {
  const said = ['Como https://www.purma.app/es, dale. También stripe.com.'];
  for (const u of ['https://purma.app/', 'purma.app/x', 'http://stripe.com']) assert.match(allowed(u, said), /^https?:/);
  for (const u of ['https://evil.com', 'https://ma.app', 'https://purma.app.evil.com', 'https://xstripe.com', 'file:///c:/x', 'https://a:b@purma.app', 'http://localhost:4317', '']) assert.throws(() => allowed(u, said), u);
  assert.throws(() => allowed('https://purma.app', ['see purma.app.evil.com']));
  for (const ip of ['127.0.0.1', '10.1.1.1', '192.168.0.1', '169.254.169.254', '172.20.0.1', '0.0.0.0', '::1', 'fe80::1', 'fd00::1', '::ffff:127.0.0.1', 'x']) assert.equal(isPublic(ip), false, ip);
  for (const ip of ['1.1.1.1', '172.32.0.1', '2606:4700::1111']) assert.equal(isPublic(ip), true, ip);
});

test('a site: pictures along the scroll and what it is made of, without reaching private hosts', { skip }, async t => {
  const asked = [], web = http.createServer((q, s) => { asked.push(q.headers.host + q.url); s.end(`<title>T</title><style>body{margin:0;font:20px Georgia}</style><script>alert(1);fetch('http://localhost:${web.address().port}/secret').catch(()=>{})</script><h1>Hola</h1><div style="height:2000px;background:#ff0000"></div>`); });
  await new Promise(r => web.listen(0, '127.0.0.1', r)); t.after(() => web.close());
  const at = `http://127.0.0.1:${web.address().port}/`;
  await assert.rejects(lookAt(at), /public internet/);
  const r = await lookAt(at, installedBrowser, async h => h === '127.0.0.1');
  assert.deepEqual([r.title, r.headings, r.fonts[0]], ['T', ['Hola'], 'Georgia 40/700']); assert.ok(r.pictures.length >= 2 && r.pictures.at(-1).y > 1000);
  assert.ok(!asked.some(a => a.includes('secret')), 'the private one was not asked');
  const app = await serve(t), s = await session(app);
  assert.match((await post(app, '/api/site', s.token, { url: at })).error.message, /person wrote/);
  assert.match((await post(app, '/api/site', s.token, { url: 'https://example.com' })).error.message, /the person wrote/);
});
