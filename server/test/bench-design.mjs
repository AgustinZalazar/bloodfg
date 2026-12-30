// By hand only, it uses your Claude subscription: node server/test/bench-design.mjs <output folder> [models] [cases]
// Runs the same requests on several models and saves timings, the document and an SVG of what the canvas shows.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer } from '../src/server.mjs';
import { inspect } from '../src/inspect.mjs';
import { DesignRenderer } from '../src/render.mjs';
import { ICON_PATHS } from '../../web/js/icons.js';
import { client, tmp } from './helpers.mjs';

const CASES = {
  dashboard: ['Un dashboard de ventas para una tienda online: menú lateral, indicadores, gráfico de ventas por mes y tabla de últimos pedidos.'],
  estudio: ['La página de inicio de un estudio de arquitectura de Montevideo. Que tenga personalidad, nada genérico.'],
  padel: ['App móvil para reservar canchas de pádel: pantalla de inicio y pantalla para elegir horario.', 'Pasalo a modo oscuro y hacé más grande el botón principal. No cambies nada más.'],
  plantas: ['haceme algo lindo para vender plantas'],
};
const [out, models = 'haiku,sonnet,opus', only] = process.argv.slice(2);
if (!out) { console.error('Output folder missing.'); process.exit(1); }
fs.mkdirSync(out, { recursive: true });

const esc = s => String(s).replace(/[&<>"]/g, c => `&#${c.charCodeAt(0)};`);
function svg(nodes) {
  const roots = nodes.filter(n => !n.parent), x = Math.min(...roots.map(n => n.x)) - 40, y = Math.min(...roots.map(n => n.y)) - 40;
  const w = Math.max(...roots.map(n => n.x + n.w)) + 40 - x, h = Math.max(...roots.map(n => n.y + n.h)) + 40 - y;
  let defs = '', body = '';
  nodes.forEach((n, i) => {
    // Like the canvas: inside every ancestor's rounded box, strokes inside the node's own box.
    n.clips.forEach(([cx, cy, cw, ch, r], k) => { defs += `<clipPath id="c${i}-${k}"><rect x="${cx}" y="${cy}" width="${cw}" height="${ch}" rx="${r}"/></clipPath>`; body += `<g clip-path="url(#c${i}-${k})">`; });
    const a = `opacity="${n.opacity}"`;
    const shape = (d, paint) => n.type === 'ellipse' ? `<ellipse cx="${n.x + n.w / 2}" cy="${n.y + n.h / 2}" rx="${n.w / 2 - d}" ry="${n.h / 2 - d}" ${a} ${paint}/>`
      : `<rect x="${n.x + d}" y="${n.y + d}" width="${n.w - 2 * d}" height="${n.h - 2 * d}" rx="${Math.max(0, Math.min(n.radius, n.w / 2, n.h / 2) - d)}" ${a} ${paint}/>`;
    if (n.type === 'text') body += n.lines.map(l => `<text ${a} x="${l.x}" y="${l.y}" fill="${n.fill || 'none'}" font-size="${n.fontSize}" font-weight="${n.fontWeight}" xml:space="preserve">${esc(l.text)}</text>`).join('');
    else if (n.type === 'icon') body += `<g ${a}><svg x="${n.x}" y="${n.y}" width="${n.w}" height="${n.h}" viewBox="0 0 24 24" fill="none" stroke="${n.fill || 'none'}" stroke-width="${n.strokeW}" stroke-linecap="round" stroke-linejoin="round"><path d="${ICON_PATHS[n.icon]}"/></svg></g>`;
    else {
      if (n.fill) body += shape(0, `fill="${n.fill}"`);
      const s = Math.min(n.strokeW, n.w, n.h);
      if (n.stroke && s > 0) body += shape(s / 2, `fill="none" stroke="${n.stroke}" stroke-width="${s}"`);
    }
    body += '</g>'.repeat(n.clips.length);
  });
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${x} ${y} ${w} ${h}" width="${w}" height="${h}" font-family="Arial, Helvetica, sans-serif" style="font-kerning:none;background:#b4b6b3"><defs>${defs}</defs>${body}</svg>`;
}

const cleanup = [], t = { after: f => cleanup.push(f) }, dataDir = tmp(), results = [];
const pictures = new DesignRenderer(fileURLToPath(new URL('../../web', import.meta.url)));
const app = await startServer({ port: 0, dataDir, runTimeoutMs: 10 * 60_000 });
try {
  const cookie = (await fetch(app.url + '/')).headers.getSetCookie()[0].split(';')[0];
  await Promise.all(models.split(',').map(async model => {
    const c = await client(t, { ...app, cookie });
    const log = [];
    c.ws.on('message', d => { const m = JSON.parse(d); if (m.t === 'agent' || m.t === 'changed') log.push({ at: performance.now(), ...m }); });
    for (const [name, prompts] of Object.entries(CASES)) {
      if (only && !only.split(',').includes(name)) continue;
      let draft, before;
      for (const [step, prompt] of prompts.entries()) {
        const t0 = performance.now(), id = `${name}-${model}${step ? '-ajuste' : ''}`;
        const r = await c.send({ t: 'agent_run', provider: 'claude', model, prompt, draft });
        if (!r.ok) { results.push({ id, error: r.error.message }); continue; }
        draft = r.draft;
        const end = await c.until(m => m.t === 'agent' && m.run === r.run && ['done', 'error'].includes(m.ev.k), 11 * 60_000);
        const sec = ms => Math.round((ms - t0) / 100) / 10;
        const mine = log.filter(m => m.at >= t0 && (m.run === r.run || m.target === draft)), all = mine.filter(m => m.t === 'agent' && m.ev.k !== 'start'), ev = all.filter(m => m.ev.k !== 'progress');
        // firstSeen: the first node on screen, even if its call is still being written. silence: longest time without a change or an activity line.
        const seen = all.find(m => m.ev.k === 'progress' ? m.ev.name === 'create_nodes' && m.ev.count > 0 : /create/.test(m.ev.name));
        const { nodes, tokens } = await c.cmd({ cmd: 'doc', target: draft }), res = (await c.cmd({ cmd: 'resolve', target: draft })).nodes;
        let last = t0, silence = 0;
        for (const m of mine.filter(m => m.t === 'changed' || !['start', 'progress'].includes(m.ev.k))) { silence = Math.max(silence, m.at - last); last = m.at; }
        const create = mine.find(m => m.t === 'agent' && m.ev.k === 'tool' && /create/.test(m.ev.name));
        const row = {
          id, end: end.ev.k === 'done' ? 'ok' : end.ev.message, total: sec(last), firstSign: ev[0] && sec(ev[0].at), firstSeen: seen && sec(seen.at), firstNodes: create && sec(create.at), silence: Math.round(silence / 100) / 10,
          tools: ev.filter(m => m.ev.k === 'tool').map(m => `${sec(m.at)}s ${m.ev.name}`).join(', '), nodes: nodes.length, tokens: Object.keys(tokens).length,
          warnings: inspect(nodes, res).warnings, text: ev.filter(m => m.ev.k === 'text').map(m => m.ev.text).join('\n'),
        };
        if (before) {
          const old = new Map(before.map(n => [n.id, n])), fields = {};
          for (const n of nodes) for (const k in n) if (old.has(n.id) && old.get(n.id)[k] !== n[k]) (fields[k] ??= []).push(n.id);
          row.added = nodes.filter(n => !old.has(n.id)).length; row.removed = before.filter(n => !nodes.some(m => m.id === n.id)).length; row.changedFields = fields;
        }
        before = nodes;
        results.push(row);
        console.log(JSON.stringify(row));
        fs.writeFileSync(path.join(out, `${id}.json`), JSON.stringify({ row, tokens, nodes }));
        if (res.length) fs.writeFileSync(path.join(out, `${id}.svg`), svg(res));
        if (res.length) for (const [i, p] of (await pictures.render(nodes, res)).entries()) fs.writeFileSync(path.join(out, `${id}${i ? `-${i + 1}` : ''}.png`), Buffer.from(p.png, 'base64'));
        fs.writeFileSync(path.join(out, `${id}.log.json`), JSON.stringify(mine.map(({ at, ...m }) => ({ s: sec(at), ...m }))));
        for (const f of nodes.filter(n => !n.parent && n.type === 'frame').slice(0, 1)) fs.writeFileSync(path.join(out, `${id}.html`), (await c.cmd({ cmd: 'export_html', target: draft, id: f.id })).html);
      }
    }
  }));
} finally {
  for (const f of cleanup) f();
  await app.close();
  await pictures.close();
  fs.rmSync(dataDir, { recursive: true, force: true });
  fs.writeFileSync(path.join(out, 'results.json'), JSON.stringify(results, null, 1));
}
