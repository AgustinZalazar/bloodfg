// Draws the icons of the desktop app from web/favicon.svg: electron scripts/make-app-icon.mjs
import fs from 'node:fs';
import { BrowserWindow, app } from 'electron';

const svg = fs.readFileSync(new URL('../web/favicon.svg', import.meta.url), 'utf8'), out = new URL('../desktop/build/', import.meta.url);
app.whenReady().then(async () => {
  const w = new BrowserWindow({ show: false });
  await w.loadURL('about:blank');
  fs.mkdirSync(out, { recursive: true });
  // Mac leaves air around the tile; the others use the whole square.
  for (const [name, margin] of [['icon', 0], ['icon-mac', 100]]) {
    const data = await w.webContents.executeJavaScript(`new Promise((ok, bad) => {
      const c = document.createElement('canvas'), x = c.getContext('2d'), m = ${margin}, s = 1024 - 2 * m, i = new Image();
      c.width = c.height = 1024;
      x.fillStyle = '#f7f6f2'; x.beginPath(); x.roundRect(m, m, s, s, s * 0.22); x.fill();
      i.onload = () => { x.drawImage(i, m + s * 0.17, m + s * 0.17, s * 0.66, s * 0.66); ok(c.toDataURL('image/png').split(',')[1]); };
      i.onerror = bad; i.width = i.height = 1024;
      i.src = 'data:image/svg+xml,' + encodeURIComponent(${JSON.stringify(svg)});
    })`);
    fs.writeFileSync(new URL(`${name}.png`, out), Buffer.from(data, 'base64'));
  }
  app.exit(0);
});
