// What was said in the drafts that are closed, so that the chat of a project goes on after one is
// accepted or discarded. One file, history.json: { version, past: [Past] }, the oldest first.
// Only what was asked and answered: the steps of the work are of no use once it is done.
import fs from 'node:fs';
import path from 'node:path';
import { writeAtomic } from './store.mjs';

const MAX_PAST = 100;
export const HISTORY = 'history.json';

/** @typedef {{ draft: string, at: number, accepted: boolean, agents: import('./drafts.mjs').Agent[], items: import('./drafts.mjs').Talk[] }} Past */

export class History {
  /** @param {string} dir of the project */
  constructor(dir) {
    this.file = path.join(dir, HISTORY);
    /** @type {Past[]} */
    this.past = [];
    try { this.past = JSON.parse(fs.readFileSync(this.file, 'utf8')).past.filter((/** @type {any} */ p) => Array.isArray(p?.items) && Array.isArray(p.agents)); } catch (e) {
      if (/** @type {any} */ (e).code === 'ENOENT') return;
      this.complain(e);
      try { fs.copyFileSync(this.file, `${this.file}.bad`); } catch { /* it stays until the next one is written */ }
    }
  }

  /**
   * @param {string} draft @param {boolean} accepted @param {import('./drafts.mjs').Talk[]} talk @param {import('./drafts.mjs').Agent[]} agents
   * @returns {Past | null} null if nobody said anything
   */
  add(draft, accepted, talk, agents) {
    const items = talk.filter(t => t.prompt !== undefined || ['start', 'task', 'text', 'error'].includes(t.ev?.k));
    if (!items.some(t => t.prompt !== undefined)) return null;
    const one = { draft, at: Date.now(), accepted, agents, items };
    // A draft that came back, because bloodfg was killed while accepting it, is told once.
    this.past = [...this.past.filter(p => p.draft !== draft), one].slice(-MAX_PAST);
    try { writeAtomic(this.file, JSON.stringify({ version: 1, past: this.past })); } catch (e) { this.complain(e); } // the next one writes it too
    return one;
  }

  /** For an AI that begins a new draft: the last things that were accepted. */
  recent() {
    return this.past.filter(p => p.accepted).slice(-3).map(p => {
      const mine = p.items.filter(t => !t.agent), cut = (/** @type {string} */ s) => s.replace(/\s+/g, ' ').slice(0, 400);
      return { asked: cut(mine.flatMap(t => t.prompt ?? []).join(' / ')), answered: cut(mine.findLast(t => t.ev?.k === 'text')?.ev.text ?? '') };
    });
  }

  /** @param {unknown} e */
  complain(e) { console.error(`History in ${this.file}: ${/** @type {Error} */ (e).message}`); }
}
