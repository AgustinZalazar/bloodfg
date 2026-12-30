import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';
import { startServer } from '../src/server.mjs';
import { fakeEngine } from './fake-engine.mjs';

export const here = path.dirname(fileURLToPath(import.meta.url));
export const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'bloodfg-test-'));

/** Starts a server on a free port with a temporary data folder and one project, closed after the test. */
export async function serve(t, o = {}) {
  const dataDir = o.dataDir ?? tmp();
  const app = await startServer({ port: 0, createEngine: fakeEngine, dataDir, adapters: [], ...o });
  t.after(async () => { await app.close(); if (!o.dataDir) fs.rmSync(dataDir, { recursive: true, force: true }); });
  const page = await fetch(app.url + '/');
  const cookie = page.headers.getSetCookie()[0].split(';')[0];
  const project = firstProject(app);
  return { ...app, dataDir, cookie, project, file: path.join(dataDir, 'projects', project, 'document.json') };
}

/** The only project of a test server, made if there is none. */
export const firstProject = app => (app.work.disk.list()[0] ?? app.work.disk.create('Prueba')).id;

/** Raw request: fetch does not let a test choose Host, nor send ".." in a path. */
export const raw = (port, { method = 'GET', path: p = '/', headers = {}, body } = {}) => new Promise((resolve, reject) => {
  const r = http.request({ host: '127.0.0.1', port, method, path: p, headers }, res => {
    let text = ''; res.on('data', d => text += d); res.on('end', () => resolve({ status: res.statusCode, text, headers: res.headers }));
  });
  r.on('error', reject); r.end(body);
});

export const bearer = async (app, token, req) => {
  const r = await fetch(app.url + '/api/engine', { method: 'POST', headers: { authorization: `Bearer ${token}` }, body: JSON.stringify(req) });
  return { status: r.status, ...await r.json() };
};
export const session = async app => (await fetch(app.url + '/api/mcp-session', { method: 'POST', headers: { cookie: app.cookie, origin: app.url } })).json();

/** An editor. `project`: "" for the start screen. */
export async function client(t, app, project = app.project ?? firstProject(app)) {
  const ws = new WebSocket(app.url.replace('http', 'ws') + `/ws${project && `?p=${project}`}`, { headers: { cookie: app.cookie, origin: app.url } });
  const seen = [], waiting = new Set();
  let rid = 0;
  ws.on('message', d => { seen.push(JSON.parse(d)); for (const w of waiting) w(); });
  await new Promise((r, j) => { ws.once('open', r); ws.once('error', j); });
  t.after(() => ws.terminate());
  const until = (test, ms = 15000) => new Promise((resolve, reject) => {
    const check = () => { const m = seen.find(test); if (m) { waiting.delete(check); clearTimeout(timer); resolve(m); } };
    const timer = setTimeout(() => { waiting.delete(check); reject(new Error('timeout; seen: ' + JSON.stringify(seen).slice(0, 2000))); }, ms);
    waiting.add(check); check();
  });
  const send = async m => { const id = ++rid; ws.send(JSON.stringify({ rid: id, ...m })); return (await until(x => x.t === 'res' && x.rid === id)).res; };
  const ended = run => until(m => m.t === 'agent' && m.run === run && ['done', 'error'].includes(m.ev.k));
  return { ws, seen, until, send, ended, cmd: req => send({ t: 'cmd', req }), manage: req => send({ t: 'projects', req }) };
}
export const alive = pid => { try { process.kill(pid, 0); return true; } catch { return false; } };
export const gone = async (pids, ms = 8000) => { const end = Date.now() + ms; while (pids.some(alive)) { if (Date.now() > end) return false; await new Promise(r => setTimeout(r, 50)); } return true; };
