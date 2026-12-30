// Serves the files of one folder and nothing else.
import fs from 'node:fs';
import path from 'node:path';

/** @type {Record<string, string>} */
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.ico': 'image/x-icon',
  '.woff2': 'font/woff2', '.wasm': 'application/wasm', '.map': 'application/json',
};

/**
 * Real path of the file for a URL path, or null when it is missing or outside `root`.
 * @param {string} root @param {string} rawPath the undecoded path of the request
 */
export function resolveStatic(root, rawPath) {
  let p;
  try { p = decodeURIComponent(rawPath); } catch { return null; }
  if (/[\0\\:]/.test(p)) return null;
  if (p.endsWith('/')) p += 'index.html';
  if (p.split('/').some(s => s.startsWith('.'))) return null;
  try {
    const base = fs.realpathSync(root);
    const file = fs.realpathSync(path.join(base, p)); // also follows links, so they cannot lead outside
    if (!file.startsWith(base + path.sep) || !fs.statSync(file).isFile()) return null;
    return file;
  } catch { return null; }
}

/** @param {string} file */
export const contentType = file => TYPES[path.extname(file).toLowerCase()] ?? 'application/octet-stream';
