// Development only, while there is no engine.wasm: node server/test/dev-fake.mjs [port]
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { startServer } from '../src/server.mjs';
import { fakeEngine } from './fake-engine.mjs';

const app = await startServer({ port: Number(process.argv[2] || 4399), createEngine: fakeEngine, dataDir: fs.mkdtempSync(path.join(os.tmpdir(), 'bloodfg-dev-')) });
console.log(`FAKE engine at ${app.url}`);
process.on('SIGINT', async () => { await app.close(); process.exit(0); });
