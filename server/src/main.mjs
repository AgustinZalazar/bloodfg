import { startServer } from './server.mjs';

const port = Number(process.env.PORT || 4317);
try {
  const app = await startServer({ port, dataDir: process.env.BLOODFG_DATA || undefined });
  console.log(`bloodfg is running at ${app.url}`);
  const quit = async (/** @type {number} */ code) => {
    try { await app.close(); } catch (e) { console.error(e); code = 1; }
    process.exit(code);
  };
  for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGBREAK']) process.on(s, () => quit(0));
  process.on('uncaughtException', e => { console.error(e); quit(1); });
} catch (e) {
  const err = /** @type {any} */ (e);
  console.error(err.code === 'EADDRINUSE'
    ? `Port ${port} is already in use. Is bloodfg already running? Otherwise choose another one with the PORT variable.`
    : err.message);
  process.exit(1);
}
