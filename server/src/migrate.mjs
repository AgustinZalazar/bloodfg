// Before there were projects, the only document was data/document.json with its pictures in
// data/assets. This makes a project of them, once.
//
//  1. A project is made with a copy, byte by byte, and appears whole or not at all.
//  2. The old files are renamed, never deleted: assets to assets.backup, then document.json to
//     document.backup.json. While document.json is there, the work is not finished.
//
// Interrupted before 1 ends, it starts again; after it, the project remembers the hash of what it was
// made of, and only the renames are left. A document that cannot be read is moved like any other:
// the start screen will say what is wrong with it.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { renameWithRetry } from './store.mjs';
import { copyFolder } from './projects.mjs';

/** @param {string} dataDir @param {import('./projects.mjs').Projects} projects already open @returns {import('./projects.mjs').Entry | null} the project, if there was something to do */
export function migrate(dataDir, projects) {
  const doc = path.join(dataDir, 'document.json'), assets = path.join(dataDir, 'assets');
  const bytes = fs.existsSync(doc) ? fs.readFileSync(doc) : null;
  const pictures = fs.existsSync(assets) ? fs.readdirSync(assets).filter(f => /^[0-9a-f]{32}\.(png|jpg|webp)$/.test(f)).sort() : [];
  if (!bytes && !pictures.length) return null;
  const from = hash(bytes ?? pictures.join());

  // With its backup already made it is not an interruption: someone put the document there again.
  const again = !!bytes && fs.readdirSync(dataDir).some(f => /^document\.backup(-\d+)?\.json$/.test(f) && hash(fs.readFileSync(path.join(dataDir, f))) === from);
  let entry = (!again && projects.list().find(e => e.from === from)) || null;
  if (!entry) {
    entry = projects.create('Mi documento', bytes ? null : undefined, dir => {
      if (bytes) {
        const copy = path.join(dir, 'document.json'), { atime, mtime } = fs.statSync(doc);
        const fd = fs.openSync(copy, 'w');
        try { fs.writeFileSync(fd, bytes); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
        if (hash(fs.readFileSync(copy)) !== from) throw new Error('The copy of the document is not equal to the original.');
        fs.utimesSync(copy, atime, mtime); // the date of its last change
      }
      copyFolder(assets, path.join(dir, 'assets'));
    }, { from });
  }
  if (fs.existsSync(assets)) renameWithRetry(assets, freePath(dataDir, 'assets.backup', ''));
  if (bytes) renameWithRetry(doc, freePath(dataDir, 'document.backup', '.json'));
  return entry;
}

const hash = (/** @type {string | Buffer} */ b) => crypto.createHash('sha256').update(b).digest('hex');

/** An earlier backup is never replaced. @param {string} dir @param {string} name @param {string} ext */
function freePath(dir, name, ext) {
  for (let i = 1; ; i++) { const p = path.join(dir, `${name}${i > 1 ? `-${i}` : ''}${ext}`); if (!fs.existsSync(p)) return p; }
}
