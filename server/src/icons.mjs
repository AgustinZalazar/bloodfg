// The icon an AI means: its name in the set, a usual name of another set, or the closest by meaning.
// A wrong name must not make a call of forty nodes fail.
import fs from 'node:fs';

/** Name -> words that describe it. @type {Record<string, string>} */
const WORDS = JSON.parse(fs.readFileSync(new URL('./icon-words.json', import.meta.url), 'utf8'));
export const ICON_NAMES = Object.keys(WORDS);
/** Names of other icon sets, and older ones of this set. @type {Record<string, string>} */
const ALIASES = {
  home: 'house', close: 'x', cancel: 'x', delete: 'trash', bin: 'trash', 'trash-2': 'trash', edit: 'pencil', 'edit-2': 'pencil', 'square-edit': 'square-pen', add: 'plus',
  'more-horizontal': 'ellipsis', 'more-vertical': 'ellipsis-vertical', 'dots-horizontal': 'ellipsis', filter: 'funnel', sliders: 'sliders-horizontal', gear: 'settings', cogs: 'settings', preferences: 'settings',
  cart: 'shopping-cart', bag: 'shopping-bag', profile: 'user', person: 'person', account: 'circle-user', 'user-circle': 'circle-user', people: 'users', team: 'users', location: 'map-pin', pin: 'map-pin', place: 'map-pin', marker: 'map-pin',
  phone: 'phone', email: 'mail', envelope: 'mail', chat: 'message-circle', comment: 'message-circle', message: 'message-square', notification: 'bell', notifications: 'bell',
  warning: 'triangle-exclamation-point', alert: 'triangle-exclamation-point', 'alert-triangle': 'triangle-exclamation-point', 'triangle-alert': 'triangle-exclamation-point', 'alert-circle': 'circle-exclamation-point', 'circle-alert': 'circle-exclamation-point', error: 'circle-x',
  help: 'circle-question-mark', 'help-circle': 'circle-question-mark', 'circle-help': 'circle-question-mark', question: 'circle-question-mark', success: 'circle-check', 'check-circle': 'circle-check', 'check-circle-2': 'circle-check', 'circle-check-big': 'circle-check', 'x-circle': 'circle-x', 'plus-circle': 'circle-plus', 'play-circle': 'circle-play',
  dashboard: 'layout-dashboard', grid: 'layout-grid', 'grid-2x2': 'layout-grid', chart: 'chart-column', 'bar-chart': 'chart-column', 'bar-chart-2': 'chart-column', 'bar-chart-3': 'chart-column', 'line-chart': 'chart-line', 'pie-chart': 'chart-pie', analytics: 'chart-line', graph: 'chart-line',
  money: 'banknote', cash: 'banknote', payment: 'credit-card', card: 'credit-card', dollar: 'dollar-sign', logout: 'log-out', login: 'log-in', unlock: 'lock-open', visibility: 'eye', 'visibility-off': 'eye-off',
  smile: 'face-slightly-smiling', frown: 'face-slightly-frowning', music: 'eighth-notes', history: 'clock', time: 'clock', 'arrow-back': 'arrow-left', back: 'arrow-left', forward: 'arrow-right', next: 'chevron-right', previous: 'chevron-left', expand: 'maximize', attach: 'paperclip', like: 'thumbs-up', favorite: 'heart',
  delivery: 'truck', shipping: 'truck', photo: 'image', picture: 'image', instagram: 'camera', facebook: 'share-2', twitter: 'share-2', whatsapp: 'message-circle', youtube: 'circle-play', linkedin: 'briefcase', github: 'git-branch', website: 'globe', bike: 'person-cycling', bicycle: 'person-cycling', plant: 'sprout', tree: 'tree-pine', tennis: 'volleyball', food: 'utensils', restaurant: 'utensils',
};

/** @param {string} wanted @returns {string} always a name of the set */
export function findIcon(wanted) {
  const name = String(wanted).trim().toLowerCase().replace(/^(lucide|icon|i)[-:_]/, '').replace(/[\s_]+/g, '-');
  if (Object.hasOwn(WORDS, name)) return name;
  if (Object.hasOwn(ALIASES, name)) return ALIASES[name];
  const parts = name.split('-').filter(p => p.length > 1);
  let best = 'circle', most = 0;
  for (const [icon, words] of Object.entries(WORDS)) {
    const own = icon.split('-'), all = ` ${words} `;
    let score = 0;
    for (const p of parts) score += own.includes(p) ? 3 : all.includes(` ${p} `) ? 2 : p.length > 3 && icon.includes(p) ? 1 : 0;
    score -= own.length * 0.01; // the plainest of the ones that match
    if (score > most) { most = score; best = icon; }
  }
  return best;
}
