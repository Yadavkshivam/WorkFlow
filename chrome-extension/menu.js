// What the right-click menu shows. Kept apart from background.js so it can be
// tested: Chrome has no way to read a menu back.
import { cut } from './dom.js';
import { pictureField, textField } from './form.js';
import { isConnected } from './store.js';

// A longer menu has to be scrolled. The rest is one click further, in the panel.
const MAX_MENU_TOOLS = 20;
const PARENT = 'nextflow';
const TOOL_PREFIX = 'tool:';
// Where the menu is opened: on text (selected, or in a box) or on a picture.
const ON_TEXT = ['selection', 'editable'];
const ON_PICTURE = ['image'];
const ANYWHERE = [...ON_TEXT, ...ON_PICTURE];

// In a menu title "&" underlines the next letter and "%s" is the selected text.
const menuTitle = (name) => (name.length > 60 ? `${cut(name, 59)}…` : name).replaceAll('&', '&&').replaceAll('%s', '% s');

export function menuItems(settings, apps) {
  const item = (id, title, contexts = ANYWHERE) => ({ id, title, parentId: PARENT, contexts });
  const parent = { id: PARENT, title: 'NextFlow', contexts: ANYWHERE };
  // No list means it never loaded, or NextFlow refused the key.
  if (!isConnected(settings) || !apps) return [parent, item('open', isConnected(settings) ? 'Open NextFlow' : 'Connect NextFlow…')];

  const lists = [
    { contexts: ON_TEXT, tools: apps.filter(textField), open: 'open' },
    { contexts: ON_PICTURE, tools: apps.filter(pictureField), open: 'open-picture' },
  ];
  const contextsOf = (app) => lists.flatMap(({ contexts, tools }) => (tools.slice(0, MAX_MENU_TOOLS).includes(app) ? contexts : []));
  const shown = apps.map((app) => ({ app, contexts: contextsOf(app) })).filter(({ contexts }) => contexts.length > 0);
  const line = lists.flatMap(({ contexts, tools }) => (tools.length > 0 ? contexts : []));
  const openTitle = ({ tools }) => (tools.length > MAX_MENU_TOOLS ? `All ${tools.length} tools…` : 'Open NextFlow');
  const same = openTitle(lists[0]) === openTitle(lists[1]);
  return [
    parent,
    ...shown.map(({ app, contexts }) => item(`${TOOL_PREFIX}${app.slug}`, menuTitle(app.name), contexts)),
    ...(line.length > 0 ? [{ id: 'line', type: 'separator', parentId: PARENT, contexts: line }] : []),
    ...(same ? [item('open', openTitle(lists[0]))] : lists.map((list) => item(list.open, openTitle(list), list.contexts))),
  ];
}

// The tool a menu item stands for, or null for "Open NextFlow".
export const toolOf = (menuItemId) => (String(menuItemId).startsWith(TOOL_PREFIX) ? String(menuItemId).slice(TOOL_PREFIX.length) : null);
