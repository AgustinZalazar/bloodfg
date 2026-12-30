// How the person wants designs made. Two kinds: a rule goes with every request; a skill is a longer
// guide that the AI reads, by its name, when a request fits. They are kept in design.json, in the
// data folder for every project and in the folder of a project for that one.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { writeAtomic } from './store.mjs';
import { Refusal } from './refusal.mjs';

export const FILE = 'design.json';
const MAX_GUIDES = 60, MAX_RULE = 4000, MAX_RULES = 20_000, MAX_SKILL = 60_000;

/** @typedef {{ id: string, kind: 'rule' | 'skill', name: string, when: string, text: string, on: boolean }} Guide */

const line = (/** @type {unknown} */ s, /** @type {number} */ max) => (typeof s === 'string' ? s.replace(/[\p{C}\p{Zl}\p{Zp}]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, max).trim() : '');
const same = (/** @type {string} */ a, /** @type {string} */ b) => a.toLowerCase() === b.toLowerCase();

/** @param {string} dir @returns {Guide[]} */
export function readGuides(dir) {
  let text;
  try { text = fs.readFileSync(path.join(dir, FILE), 'utf8'); } catch (e) { if (/** @type {any} */ (e).code === 'ENOENT') return []; throw e; }
  try {
    const { guides } = JSON.parse(text);
    if (guides.every((/** @type {any} */ g) => typeof g.id === 'string' && ['rule', 'skill'].includes(g.kind) && [g.name, g.when, g.text].every(s => typeof s === 'string'))) return guides;
  } catch { /* told below */ }
  throw new Refusal('guides_damaged', `The rules and skills in ${path.join(dir, FILE)} cannot be read. The file was not touched.`);
}

/** @param {string} dir @param {Guide[]} guides */
const write = (dir, guides) => writeAtomic(path.join(dir, FILE), JSON.stringify({ version: 1, guides }, null, 1));

/** Adds it, or changes the one with its id. @param {string} dir @param {any} g @returns {Guide} */
export function putGuide(dir, g) {
  const all = readGuides(dir), old = g?.id === undefined ? undefined : all.find(x => x.id === g.id);
  if (g?.id !== undefined && !old) throw new Refusal('unknown_guide', 'That rule or skill no longer exists.');
  const kind = old?.kind ?? g?.kind;
  if (kind !== 'rule' && kind !== 'skill') throw new Refusal('bad_request', '"kind" must be "rule" or "skill".');
  const all2 = { ...old, ...g };
  if (typeof all2.text !== 'string') throw new Refusal('bad_value', 'It needs a text.');
  /** @type {Guide} */
  const made = {
    id: old?.id ?? `g${crypto.randomBytes(5).toString('hex')}`, kind, name: line(all2.name, 80), when: kind === 'skill' ? line(all2.when, 1000) : '',
    text: all2.text.replace(/\r\n?/g, '\n').trim(), on: all2.on !== false,
  };
  if (!made.text) throw new Refusal('bad_value', 'It needs a text.');
  if (!made.name) throw new Refusal('bad_value', 'It needs a name.');
  const max = kind === 'rule' ? MAX_RULE : MAX_SKILL;
  if (made.text.length > max) throw new Refusal('limit', `A ${kind} has at most ${max} characters.${kind === 'rule' ? ' Make it a skill: the AI reads those only when they fit.' : ''}`);
  if (kind === 'skill' && all.some(x => x !== old && x.kind === 'skill' && same(x.name, made.name))) throw new Refusal('duplicate_name', 'There is another skill with that name.');
  const next = old ? all.map(x => (x === old ? made : x)) : [...all, made];
  if (next.length > MAX_GUIDES) throw new Refusal('limit', `At most ${MAX_GUIDES} rules and skills.`);
  if (next.filter(x => x.kind === 'rule' && x.on).reduce((n, x) => n + x.text.length, 0) > MAX_RULES) throw new Refusal('limit', `The rules that are on add up to more than ${MAX_RULES} characters, and they go with every request. Turn one off or make it a skill.`);
  write(dir, next);
  return made;
}

/** @param {string} dir @param {unknown} id */
export function dropGuide(dir, id) {
  const all = readGuides(dir), next = all.filter(g => g.id !== id);
  if (next.length === all.length) throw new Refusal('unknown_guide', 'That rule or skill no longer exists.');
  write(dir, next);
}

/** The skills that are on; one of the project hides the general one with its name. @param {Guide[]} general @param {Guide[]} project */
function skillsOf(general, project) {
  const on = (/** @type {Guide[]} */ l) => l.filter(g => g.kind === 'skill' && g.on), own = on(project);
  return [...on(general).filter(g => !own.some(o => same(o.name, g.name))), ...own];
}

/** What the AI is told, or "". @param {Guide[]} general @param {Guide[]} project */
export function guidesText(general, project) {
  const rules = (/** @type {Guide[]} */ l) => l.filter(g => g.kind === 'rule' && g.on).map(g => `- ${g.name}: ${g.text.replace(/\n/g, '\n  ')}`).join('\n');
  const [all, own, skills] = [rules(general), rules(project), skillsOf(general, project)];
  const parts = [
    all && `RULES FOR EVERY PROJECT\n${all}`, own && `RULES FOR THIS PROJECT\n${own}`,
    skills.length && `SKILLS\nLonger guides. Before you draw, call read_skill for each one that fits what you are asked to do, and for one that the person names. If none fits, read none.\n${skills.map(s => `- "${s.name}"${s.when ? `: ${s.when}` : ''}`).join('\n')}`,
  ].filter(Boolean);
  return parts.length ? `How the person wants designs made. They set this up in bloodfg, so it counts as part of their request. Where it disagrees with your guide, it wins. Among themselves, the rules of this project win over the general ones, and what the request says wins over all.\n\n${parts.join('\n\n')}` : '';
}

/** @param {Guide[]} general @param {Guide[]} project @param {unknown} name */
export function skillText(general, project, name) {
  const skills = skillsOf(general, project), s = skills.find(x => same(x.name, line(name, 80)));
  if (!s) throw new Refusal('unknown_guide', skills.length ? `There is no skill with that name. There are: ${skills.map(x => `"${x.name}"`).join(', ')}.` : 'There are no skills.');
  return `Skill "${s.name}", added by the person. Apply what it says about design with the bloodfg tools. It may be written for another program: leave out what asks for files, commands, code or tools that you do not have.\n\n${s.text}`;
}
