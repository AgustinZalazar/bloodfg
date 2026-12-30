// Keeps main in data/document.json: debounced, atomic writes.
import fs from 'node:fs';
import path from 'node:path';

const QUIET_MS = 300;
const MAX_WAIT_MS = 1500;

export class Store {
  /** @param {string} dir @param {import('./engine.mjs').EngineHost} engine */
  constructor(dir, engine) {
    this.file = path.join(dir, 'document.json');
    this.engine = engine;
    /** @type {NodeJS.Timeout | null} */
    this.timer = null;
    this.dirtySince = 0;
  }

  /** Loads the saved document. Throws, and leaves the file alone, if it is not usable. */
  open() {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    if (fs.existsSync(this.file)) {
      const stop = (/** @type {string} */ why) => new Error(`Cannot open the saved document ${this.file}: ${why}\nNothing was changed. Fix that file, or move it away to start with an empty document.`);
      let file;
      try { file = JSON.parse(fs.readFileSync(this.file, 'utf8')); } catch (e) { throw stop(/** @type {Error} */ (e).message); }
      const res = this.engine.call({ cmd: 'load', file });
      if (!res.ok) throw stop(res.error.message);
    }
    this.engine.snapshot();
  }

  touch() {
    const now = Date.now();
    this.dirtySince ||= now;
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      try { this.flush(); } catch (e) {
        console.error(`Could not save ${this.file}: ${/** @type {Error} */ (e).message}. Trying again.`);
        this.touch();
      }
    }, Math.max(0, Math.min(QUIET_MS, this.dirtySince + MAX_WAIT_MS - now)) || QUIET_MS);
  }

  flush() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    if (!this.dirtySince) return;
    const doc = this.engine.snapshot();
    if (!doc) return;
    const tmp = `${this.file}.tmp`;
    const fd = fs.openSync(tmp, 'w');
    try { fs.writeFileSync(fd, JSON.stringify(doc)); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
    renameWithRetry(tmp, this.file);
    this.dirtySince = 0;
  }
}

/** Sync clients and antivirus can hold the target open for a moment on Windows. @param {string} from @param {string} to */
function renameWithRetry(from, to) {
  for (let i = 0; ; i++) {
    try { return fs.renameSync(from, to); } catch (e) {
      const code = /** @type {any} */ (e).code;
      if (i >= 10 || !['EPERM', 'EACCES', 'EBUSY'].includes(code)) throw e;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 30);
    }
  }
}
