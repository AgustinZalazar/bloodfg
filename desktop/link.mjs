// A hidden window as the browser that draws the pictures for the AIs, so that the app does not
// need Chrome. See Link in server/src/render.mjs.
import { BrowserWindow } from 'electron';

/** @returns {Promise<import('../server/src/render.mjs').Link>} */
export async function windowLink() {
  const w = new BrowserWindow({
    show: false, width: 800, height: 600, skipTaskbar: true,
    webPreferences: { partition: 'bloodfg-view', contextIsolation: true, sandbox: true, nodeIntegration: false, backgroundThrottling: false },
  });
  const { webContents } = w, { debugger: cdp } = webContents;
  webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  // It may show a page of the web that the person gave as a reference: see server/src/site.mjs.
  webContents.setAudioMuted(true);
  webContents.session.setPermissionRequestHandler((_, what, answer) => answer(false));
  webContents.session.removeAllListeners('will-download').on('will-download', e => e.preventDefault());
  /** @type {import('../server/src/render.mjs').Link} */
  const link = {
    isPage: true, onmessage: () => {}, onclose: () => {},
    send: ({ id, method, params }) => { cdp.sendCommand(method, params).then(result => link.onmessage({ id, result }), e => link.onmessage({ id, error: { message: e.message } })); },
    close: async () => { if (!w.isDestroyed()) w.destroy(); },
  };
  cdp.on('message', (_, method, params) => link.onmessage({ method, params }));
  cdp.on('detach', () => link.onclose('closed unexpectedly'));
  await w.loadURL('about:blank'); // it takes no commands before its first page
  cdp.attach('1.3');
  return link;
}
