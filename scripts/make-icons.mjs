// Development only: node scripts/make-icons.mjs <folder of the lucide-static package>
// Writes the icon set (one 24x24 path per icon) for the engine and the canvas, and the search words for the AIs.
import fs from 'node:fs';
import path from 'node:path';

const NAMES = `
house building building-complex store warehouse school hospital landmark hotel tent castle factory
search menu x plus minus check check-check ellipsis ellipsis-vertical grip-vertical sliders-horizontal funnel settings cog power
arrow-left arrow-right arrow-up arrow-down arrow-up-right arrow-down-right arrow-down-left arrow-left-right chevron-left chevron-right chevron-up chevron-down chevrons-up-down chevrons-left chevrons-right move maximize minimize external-link corner-down-right undo-2 redo-2 rotate-cw refresh-cw repeat shuffle
circle-check circle-x circle-exclamation-point circle-question-mark circle-plus circle-minus circle-play circle-user circle circle-dot square square-check square-pen triangle triangle-exclamation-point info ban octagon-exclamation-point loader badge-check shield shield-check
user users user-plus user-check user-x contact id-card baby person person-walking person-wheelchair hand heart-handshake handshake face-slightly-smiling face-slightly-frowning
mail message-circle message-square messages-square send inbox at-sign phone phone-call video mic mic-off megaphone bell bell-ring bell-off rss share share-2 link paperclip
calendar calendar-days calendar-check calendar-plus clock timer alarm-clock hourglass
heart star bookmark thumbs-up thumbs-down flag award trophy medal crown gem sparkles sparkle party-popper gift ticket
shopping-cart shopping-bag shopping-basket credit-card wallet banknote coins dollar-sign euro receipt tag tags percent package package-check truck badge-percent piggy-bank hand-coins
chart-line chart-column chart-bar chart-pie chart-area trending-up trending-down activity gauge target layout-dashboard layout-grid layout-list table kanban list list-checks list-ordered layers columns-2 panel-left
file file-text files folder folder-open clipboard clipboard-list book book-open notebook newspaper pen pencil eraser trash copy scissors archive save download upload printer
image images camera film eighth-notes headphones play pause skip-back skip-forward volume-2 volume-x tv monitor laptop smartphone tablet watch keyboard mouse gamepad-2 cpu hard-drive server database wifi bluetooth battery plug lightbulb
lock lock-open key eye eye-off fingerprint-pattern log-in log-out scan qr-code
map map-pin navigation compass globe plane car bus motorbike person-cycling train-front ship rocket fuel road footprints luggage mountain tree-pine trees anchor
sun moon cloud cloud-rain cloud-sun snowflake wind droplet droplets umbrella thermometer flame zap leaf sprout flower flower-2 clover shovel
utensils chef-hat coffee wine beer pizza apple carrot cherry salad soup cake ice-cream-cone croissant fish egg
dumbbell volleyball person-running person-swimming stethoscope pill syringe heart-pulse brain bone microscope test-tube dna
paintbrush palette brush ruler pencil-ruler pen-tool hammer wrench drill paint-roller sofa bed bath lamp armchair door-open washing-machine shirt glasses scissors-line-dashed
code terminal git-branch bug bot puzzle box blocks workflow webhook cloud-upload graduation-cap briefcase scale gavel dog cat bird paw-print recycle languages type quote hash
`.trim().split(/\s+/);

const dir = process.argv[2], root = path.resolve(import.meta.dirname, '..');
const nodes = JSON.parse(fs.readFileSync(path.join(dir, 'icon-nodes.json'), 'utf8')), tags = JSON.parse(fs.readFileSync(path.join(dir, 'tags.json'), 'utf8'));
const { version } = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'));
const n = v => String(Math.round(Number(v) * 1000) / 1000);
const oval = (cx, cy, rx, ry) => `M${n(cx - rx)} ${n(cy)}a${n(rx)} ${n(ry)} 0 1 0 ${n(2 * rx)} 0a${n(rx)} ${n(ry)} 0 1 0 ${n(-2 * rx)} 0`;
const points = s => s.trim().split(/[\s,]+/).map(n).reduce((d, v, i) => d + (i ? (i % 2 ? ' ' : 'L') : 'M') + v, '');
const shapes = {
  path: a => a.d,
  circle: a => oval(+a.cx, +a.cy, +a.r, +a.r),
  ellipse: a => oval(+a.cx, +a.cy, +a.rx, +a.ry),
  line: a => `M${n(a.x1)} ${n(a.y1)}L${n(a.x2)} ${n(a.y2)}`,
  polyline: a => points(a.points),
  polygon: a => points(a.points) + 'z',
  rect: a => {
    const x = +(a.x ?? 0), y = +(a.y ?? 0), w = +a.width, h = +a.height, r = Math.min(+(a.rx ?? a.ry ?? 0), w / 2, h / 2);
    if (!r) return `M${n(x)} ${n(y)}h${n(w)}v${n(h)}h${n(-w)}z`;
    const c = (dx, dy) => `a${n(r)} ${n(r)} 0 0 1 ${n(dx)} ${n(dy)}`;
    return `M${n(x + r)} ${n(y)}h${n(w - 2 * r)}${c(r, r)}v${n(h - 2 * r)}${c(-r, r)}h${n(2 * r - w)}${c(-r, -r)}v${n(2 * r - h)}${c(r, -r)}z`;
  },
};
// A path that starts with "m" cannot simply follow another one: its first point would become relative.
const absolute = d => d.replace(/^m\s*(-?(?:\d*\.)?\d+)[\s,]*(-?(?:\d*\.)?\d+)\s*(?=(\S?))/, (_, x, y, next) => `M${x} ${y}${/[-.\d]/.test(next) ? 'l' : ''}`);
const missing = NAMES.filter(x => !nodes[x]);
if (missing.length) { console.error('Not in the package:', missing.join(' ')); process.exitCode = 1; }
const names = [...new Set(NAMES)].filter(x => nodes[x]).sort();
const icons = names.map(name => {
  const d = nodes[name].map(([tag, a]) => shapes[tag](a)).map(absolute).join('');
  if (!/^[\w .,-]+$/.test(d)) throw new Error(`${name}: ${d}`);
  return [name, d];
});
const from = `Generated by scripts/make-icons.mjs from Lucide ${version} (ISC and MIT licenses: see licenses/lucide.txt).`;
fs.writeFileSync(path.join(root, 'engine/icons.blood'), `// ${from}
namespace bloodfg

/// One icon per line: its name, a space and its path on a 24x24 grid.
priv const ICONS: str = """

${icons.map(i => i.join(' ')).join('\n')}
"""

/// The path of an icon, \`""\` if there is none with that name.
pub fn icon_path(name: str) -> str {
    if !valid_name(name, 64) { return "" }
    let key = "\\n$name "
    let at = ICONS.find(key) ?? std.u64.MAX
    if at == std.u64.MAX { return "" }
    let from = at + key.len()
    let end = ICONS.find_from("\\n", from) ?? ICONS.len()
    ICONS[from..end]
}
`);
fs.writeFileSync(path.join(root, 'web/js/icons.js'), `// ${from}\n// Name -> path on a 24x24 grid, drawn as a line.\nexport const ICON_PATHS = {\n${icons.map(([k, d]) => `  '${k}': '${d}',`).join('\n')}\n};\n`);
fs.writeFileSync(path.join(root, 'server/src/icon-words.json'), `{\n${icons.map(([k]) => `${JSON.stringify(k)}:${JSON.stringify((tags[k] ?? []).join(' ').toLowerCase())}`).join(',\n')}\n}\n`);
fs.mkdirSync(path.join(root, 'licenses'), { recursive: true });
fs.copyFileSync(path.join(dir, 'LICENSE'), path.join(root, 'licenses/lucide.txt'));
console.log(`${icons.length} icons, ${icons.reduce((a, i) => a + i[1].length, 0)} characters of paths`);
