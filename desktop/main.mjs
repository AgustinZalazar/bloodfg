// The desktop app: the same server and pages as `npm start`, in a window of their own.
//
// The pages get no more rights than in a browser: no Node, no preload, and they cannot leave the
// server's address. What only the app can do (its menu, other folders) stays in this process.
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { BrowserWindow, Menu, app, dialog, screen, session, shell } from 'electron';
import { startServer } from '../server/src/server.mjs';
import { fixPath } from './path.mjs';
import { windowLink } from './link.mjs';
import { selfCheck } from './self-check.mjs';

/** Not 4317, which is that of `npm start`. It stays the same because what the pages remember goes with the address. */
const PORT = 4327;
const MAC = process.platform === 'darwin';
const checking = process.argv.find(a => a.startsWith('--self-check='))?.slice('--self-check='.length);
const scratch = checking ? fs.mkdtempSync(path.join(os.tmpdir(), 'bloodfg-check-')) : '';

if (scratch) app.setPath('userData', scratch);
app.setAppUserModelId('org.bloodfg.app');

/** @type {Awaited<ReturnType<typeof startServer>> | undefined} */
let server;
/** The windows of the editor; the one that draws for the AIs is not here. @type {Set<BrowserWindow>} */
const windows = new Set();
let leaving = false;

if (!checking && !app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => { const w = current(); if (!w) return; if (w.isMinimized()) w.restore(); w.focus(); });
  app.on('window-all-closed', () => {}); // see "closed" below
  app.on('before-quit', e => { if (!leaving) { e.preventDefault(); leave(); } });
  for (const s of /** @type {const} */ (['SIGINT', 'SIGTERM', 'SIGHUP'])) process.on(s, () => leave(true));
  app.whenReady().then(start).catch(e => {
    console.error(e);
    if (!checking) dialog.showErrorBox('bloodfg no pudo abrirse', String(e?.message ?? e));
    app.exit(1);
  });
}

const current = () => BrowserWindow.getFocusedWindow() ?? [...windows][0];
const dataDir = () => path.join(app.getPath('userData'), 'data');

async function start() {
  await fixPath();
  server = await startServer({ port: checking || !(await isFree(PORT)) ? 0 : PORT, dataDir: dataDir(), connect: windowLink });
  // Nothing in the pages asks for the camera, the position and so on: only copying needs a permission.
  session.defaultSession.setPermissionRequestHandler((_, what, answer) => answer(what === 'clipboard-sanitized-write'));
  Menu.setApplicationMenu(menu());
  if (checking) {
    const bad = await selfCheck(server, openWindow, checking);
    return leave(true, bad ? 1 : 0);
  }
  openWindow();
}

/** @param {string} [at] */
function openWindow(at = '/') {
  const { url } = /** @type {NonNullable<typeof server>} */ (server), area = screen.getPrimaryDisplay().workAreaSize;
  const w = new BrowserWindow({
    width: Math.min(1440, area.width), height: Math.min(900, area.height), minWidth: 720, minHeight: 480, show: !checking,
    title: 'bloodfg', autoHideMenuBar: true, backgroundColor: '#f1f1ef',
    webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: false },
  });
  windows.add(w);
  const own = (/** @type {string} */ to) => { try { return new URL(to).origin === url; } catch { return false; } };
  const outside = (/** @type {string} */ to) => { if (/^https?:\/\//i.test(to) && !own(to)) shell.openExternal(to); };
  w.webContents.setWindowOpenHandler(({ url: to }) => { if (own(to)) openWindow(to.slice(url.length)); else outside(to); return { action: 'deny' }; });
  w.webContents.on('will-navigate', e => { if (!own(e.url)) { e.preventDefault(); outside(e.url); } });
  w.on('close', e => { if (!leaving && windows.size === 1) { e.preventDefault(); leave(); } });
  w.on('closed', () => { windows.delete(w); });
  w.loadURL(url + at);
  return w;
}

/** Ends everything in order. Drafts are only in memory, so it asks first. */
async function leave(now = false, code = 0) {
  if (leaving) return;
  const drafts = server?.work.disk.list().reduce((n, e) => n + (server?.work.rooms.get(e.id)?.drafts().length ?? 0), 0) ?? 0;
  if (!now && drafts) {
    const w = current(), ask = {
      type: /** @type {const} */ ('warning'), buttons: ['Cerrar igual', 'Cancelar'], defaultId: 1, cancelId: 1, noLink: true,
      message: drafts === 1 ? 'Hay un borrador sin aceptar' : `Hay ${drafts} borradores sin aceptar`, detail: 'Los borradores se pierden al cerrar bloodfg. Lo demás ya está guardado.',
    };
    const { response } = await (w ? dialog.showMessageBox(w, ask) : dialog.showMessageBox(ask));
    if (response || leaving) return;
  }
  leaving = true;
  for (const w of windows) w.hide();
  try { await server?.close(); } catch (e) {
    code = 1;
    console.error(e);
    if (!checking) dialog.showErrorBox('Algo no se pudo guardar', String(/** @type {Error} */ (e).message));
  }
  if (scratch) try { fs.rmSync(scratch, { recursive: true, force: true }); } catch { /* the system still uses it */ }
  app.exit(code);
}

/** Copies the projects of another bloodfg folder. */
async function bring() {
  const w = current(), { filePaths: [from] } = await dialog.showOpenDialog(w, { title: 'Elige la carpeta de bloodfg o su carpeta «data»', buttonLabel: 'Traer proyectos', properties: ['openDirectory'] });
  if (!from || !server) return;
  try {
    const list = server.work.disk.bring(from);
    for (const e of list) server.work.changed(e.id);
    await dialog.showMessageBox(w, {
      type: 'info', message: list.length ? `Se ${list.length === 1 ? 'copió un proyecto' : `copiaron ${list.length} proyectos`}` : 'No hay proyectos para traer',
      detail: list.length ? `${list.slice(0, 12).map(e => e.name).join('\n')}\n\nSon copias: los cambios de aquí no llegan a la otra carpeta.` : 'En esa carpeta no hay proyectos de bloodfg, o ya están todos aquí.',
    });
  } catch (e) { dialog.showErrorBox('No se pudieron traer los proyectos', String(/** @type {Error} */ (e).message)); }
}

function menu() {
  const go = (/** @type {string} */ to) => { const w = current(); if (w && server) w.loadURL(server.url + to); };
  return Menu.buildFromTemplate([
    ...(MAC ? [{ role: /** @type {const} */ ('appMenu') }] : []),
    { label: 'Archivo', submenu: [
      { label: 'Ver proyectos', click: () => go('/') },
      { label: 'Nueva ventana', accelerator: 'CmdOrCtrl+Shift+N', click: () => { openWindow(); } },
      { type: 'separator' },
      { label: 'Traer proyectos de otra carpeta…', click: bring },
      { label: 'Abrir la carpeta de datos', click: () => { shell.openPath(dataDir()); } },
      { type: 'separator' },
      MAC ? { role: 'close', label: 'Cerrar ventana' } : { label: 'Salir', click: () => { leave(); } },
    ] },
    // Without it, copy and paste do not work on Mac. Elsewhere the pages manage alone.
    ...(MAC ? [{ role: /** @type {const} */ ('editMenu'), label: 'Edición' }] : []),
    { label: 'Ver', submenu: [
      { role: 'reload', label: 'Recargar' }, { role: 'togglefullscreen', label: 'Pantalla completa' }, { type: 'separator' }, { role: 'toggleDevTools', label: 'Herramientas de desarrollo' },
    ] },
  ]);
}

/** @param {number} port @returns {Promise<boolean>} */
const isFree = port => new Promise(ok => {
  const s = net.createServer().once('error', () => ok(false)).once('listening', () => s.close(() => ok(true)));
  s.listen(port, '127.0.0.1');
});
