// One line per tool call for the editor's activity list.

/** Tool name without the prefix each CLI adds. @param {string} name */
export const shortName = name => String(name).replace(/^mcp__?bloodfg__?/, '');

/** @param {any} l @returns {any[]} */
const list = l => Array.isArray(l) ? l : [];

/** @param {string} tool @param {any} input */
export function summarize(tool, input) {
  const i = input && typeof input === 'object' ? input : {};
  const count = (/** @type {any} */ l, /** @type {string} */ what) => `${Array.isArray(l) ? l.length : 0} ${what}${l?.length === 1 ? '' : 's'}`;
  const names = (/** @type {any} */ l) => list(l).map(n => n?.name).filter(Boolean).slice(0, 3).join(', ');
  const s = (() => {
    switch (shortName(tool)) {
      case 'create_nodes': return `${count(i.nodes, 'node')}${names(i.nodes) ? `: ${names(i.nodes)}${i.nodes.length > 3 ? '...' : ''}` : ''}`;
      case 'update_nodes': return count(i.updates, 'node');
      case 'delete_nodes': return count(i.ids, 'node');
      case 'create_instances': return count(i.instances, 'instance');
      case 'make_components': return `${count(i.components, 'component')}${names(i.components) ? `: ${names(i.components)}${i.components.length > 3 ? '...' : ''}` : ''}`;
      case 'edit_components': return [...new Set(list(i.changes).map(c => c?.action))].join(', ');
      case 'move_node': return `${i.id} into ${i.parent || 'the page'}`;
      case 'share_work': return list(i.tasks).map(t => t?.name ?? t?.agent).filter(Boolean).join(', ');
      case 'play_design': return String(i.id ?? '');
      case 'paint_image': return String(i.name ?? '');
      case 'look_at_site': return String(i.url ?? '');
      case 'reserve_drawings': return names(i.drawings) + (list(i.drawings).length > 3 ? '...' : '');
      case 'scale_drawing': return `${i.from} into ${i.to}`;
      case 'read_skill': return String(i.name ?? '');
      case 'set_tokens': return [...list(i.set).map(t => t?.name), ...list(i.delete).map(n => `-${n}`)].join(', ');
      default: return i.id ? String(i.id) : '';
    }
  })();
  return s.slice(0, 200);
}
