// Minimal host for engine.wasm: the same calls the server makes.
import fs from 'node:fs';

export async function load(file) {
  const module = await WebAssembly.compile(fs.readFileSync(file));
  const imports = WebAssembly.Module.imports(module);
  const x = (await WebAssembly.instantiate(module, {})).exports;
  x.__wasm_call_ctors?.();
  const enc = new TextEncoder(), dec = new TextDecoder('utf-8', { fatal: true });

  /** A new engine; `raw(bytes)` returns the response text, `call(object)` the parsed response. */
  function engine() {
    const h = x.eng_new();
    if (h === 0n) throw new Error('eng_new returned 0');
    const raw = (bytes) => {
      const p = x.blood_alloc(bytes.length, 16) >>> 0;
      new Uint8Array(x.memory.buffer, p, bytes.length).set(bytes);
      const n = x.eng_call(h, p, bytes.length) >>> 0;
      x.blood_free(p, bytes.length);
      const o = x.blood_alloc(n, 16) >>> 0;
      const m = x.eng_read(h, o, n) >>> 0;
      const text = dec.decode(new Uint8Array(x.memory.buffer, o, m));
      x.blood_free(o, n);
      return text;
    };
    const call = (req) => JSON.parse(raw(typeof req === 'string' ? enc.encode(req) : enc.encode(JSON.stringify(req))));
    return { h, raw, call };
  }
  return { x, imports, engine };
}
