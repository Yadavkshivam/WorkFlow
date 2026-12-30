// What the right-click menu shows. Kept apart from background.js so it can be
// tested: Chrome has no way to read a menu back.
import { textField } from './form.js';
import { isConnected } from './store.js';

// A longer menu has to be scrolled. The rest is one click further, in the panel.
const MAX_MENU_TOOLS = 20;
const PARENT = 'nextflow';
const TOOL_PREFIX = 'tool:';
const CONTEXTS = ['selection', 'editable'];

// In a menu title "&" underlines the next letter and "%s" is the selected text.
const menuTitle = (name) => (name.length > 60 ? `${name.slice(0, 59)}…` : name).replaceAll('&', '&&').replaceAll('%s', '% s');

export function menuItems(settings, apps) {
  const item = (id, title) => ({ id, title, parentId: PARENT, contexts: CONTEXTS });
  const parent = { id: PARENT, title: 'NextFlow', contexts: CONTEXTS };
  // No list means it never loaded, or NextFlow refused the key.
  if (!isConnected(settings) || !apps) return [parent, item('open', isConnected(settings) ? 'Open NextFlow' : 'Connect NextFlow…')];
  const tools = apps.filter(textField);
  return [
    parent,
    ...tools.slice(0, MAX_MENU_TOOLS).map((app) => item(`${TOOL_PREFIX}${app.slug}`, menuTitle(app.name))),
    ...(tools.length > 0 ? [{ id: 'line', type: 'separator', parentId: PARENT, contexts: CONTEXTS }] : []),
    item('open', tools.length > MAX_MENU_TOOLS ? `All ${tools.length} tools…` : 'Open NextFlow'),
  ];
}

// The tool a menu item stands for, or null for "Open NextFlow".
export const toolOf = (menuItemId) => (String(menuItemId).startsWith(TOOL_PREFIX) ? String(menuItemId).slice(TOOL_PREFIX.length) : null);
