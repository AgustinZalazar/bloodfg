// Hosts engine.wasm. Any exception out of the engine means its memory can no longer be
// trusted, so the instance is thrown away and rebuilt from the last good save.
import fs from 'node:fs';

/** @typedef {{ call(json: string): string }} RawEngine */

/**
 * Compiles the wasm once and returns a factory of independent instances.
 * @param {string} file
 * @returns {Promise<() => RawEngine>}
 */
export async function loadWasmEngine(file) {
  if (!fs.existsSync(file)) {
    throw new Error(`The engine is not built: ${file} does not exist.\nBuild it first (see engine/ and scripts/), then run "npm start" again.`);
  }
  const module = await WebAssembly.compile(fs.readFileSync(file));
  const imports = WebAssembly.Module.imports(module);
  if (imports.length) throw new Error(`${file} should have no imports but needs: ${imports.map(i => `${i.module}.${i.name}`).join(', ')}`);
  return () => {
    const ex = /** @type {any} */ (new WebAssembly.Instance(module, {}).exports);
    ex.__wasm_call_ctors?.();
    const handle = ex.eng_new();
    if (!handle) throw new Error('eng_new failed');
    const alloc = (/** @type {number} */ n) => {
      const p = ex.blood_alloc(n, 16) >>> 0;
      if (!p) throw new Error(`the engine could not allocate ${n} bytes`);
      return p;
    };
    return {
      call(json) {
        const bytes = new TextEncoder().encode(json);
        const p = alloc(bytes.length);
        // memory.buffer is read again after every call: growing the memory detaches old views.
        new Uint8Array(ex.memory.buffer, p, bytes.length).set(bytes);
        const n = ex.eng_call(handle, p, bytes.length) >>> 0;
        ex.blood_free(p, bytes.length);
        if (!n) throw new Error('the engine returned an empty response');
        const out = alloc(n);
        const got = ex.eng_read(handle, out, n) >>> 0;
        const text = new TextDecoder().decode(new Uint8Array(ex.memory.buffer, out, Math.min(got, n)));
        ex.blood_free(out, n);
        return text;
      },
    };
  };
}

export class EngineHost {
  /**
   * @param {() => RawEngine} create
   * @param {(message: string) => void} [onCrash] called after recovery
   */
  constructor(create, onCrash = () => {}) {
    this.create = create;
    this.onCrash = onCrash;
    /** @type {RawEngine | null} */
    this.raw = create();
    /** Last save known to be good. @type {any} */
    this.good = null;
  }

  /** @param {any} req @returns {any} the engine's response; never throws */
  call(req) {
    if (!this.raw) return fail('engine_down', 'The engine could not be restarted. Restart the bloodfg server; the saved document was not touched.');
    try {
      return JSON.parse(this.raw.call(JSON.stringify(req)));
    } catch (e) {
      const why = e instanceof Error ? e.message : String(e);
      this.recover();
      const message = `The engine crashed on "${String(req?.cmd).slice(0, 40)}" (${why}). ` + (this.raw
        ? 'It was restarted from the last save; open drafts were lost.'
        : 'It could not be restarted. Restart the bloodfg server; the saved document was not touched.');
      this.onCrash(message);
      return fail('engine_crash', message);
    }
  }

  recover() {
    this.raw = null;
    try {
      const raw = this.create();
      if (this.good) {
        const res = JSON.parse(raw.call(JSON.stringify({ cmd: 'load', file: this.good })));
        if (!res.ok) throw new Error(res.error?.message);
      }
      this.raw = raw;
    } catch { /* stays down; call() reports it */ }
  }

  /** Takes a save of main and remembers it as good. @returns {any | null} */
  snapshot() {
    if (!this.raw) return null;
    const res = this.call({ cmd: 'save' });
    if (!res.ok) return null;
    this.good = res.file;
    return res.file;
  }
}

/** @param {string} code @param {string} message */
export function fail(code, message) {
  return { ok: false, error: { code, message } };
}
