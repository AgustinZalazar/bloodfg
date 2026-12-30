// See guardRun in proc.mjs. Reads "+pid" and "-pid" lines; when the server goes away the
// pipe closes and the runs still listed are stopped.
import readline from 'node:readline';
import { killPid } from './proc.mjs';

for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGBREAK']) process.on(s, () => {}); // Ctrl+C reaches the whole console
/** @type {Set<number>} */
const pids = new Set();
readline.createInterface({ input: process.stdin })
  .on('line', l => { const pid = Number(l.slice(1)); if (l[0] === '+') pids.add(pid); else pids.delete(pid); })
  .on('close', () => { for (const p of pids) killPid(p); process.exit(0); });
