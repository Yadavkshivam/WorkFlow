// Runs in the background, only while there is something to do.
import { connectOnWebsite } from './connection.js';
import { pictureField } from './form.js';
import { menuItems, toolOf } from './menu.js';
import { readClickedText } from './page.js';
import { getApps, getSettings, isConnected, refreshApps } from './store.js';

// open() has to be called right here, in the click itself. Clicking the icon
// also gives the extension access to the page in front (activeTab), which
// Chrome's own "open the panel on click" setting would not.
function openPanel(tab) {
  chrome.sidePanel.open({ windowId: tab.windowId }).catch((error) => console.error('Could not open the panel', error));
}

chrome.action.onClicked.addListener(openPanel);

// ── Connecting ─────────────────────────────────────────────────────────────
// One window at a time, also when Connect is pressed twice.
let connecting = null;
chrome.runtime.onMessage.addListener((message, _sender, respond) => {
  if (message?.type !== 'connect') return;
  connecting ??= connectOnWebsite(message.baseUrl)
    .then(
      () => ({ ok: true }),
      (error) => ({ ok: false, error: error.message })
    )
    .finally(() => (connecting = null));
  connecting.then(respond);
  return true; // the answer comes later
});

// ── Right-click menu ───────────────────────────────────────────────────────
// One rebuild at a time: two at once would both create the same items.
let rebuilding = Promise.resolve();
function rebuildMenu() {
  rebuilding = rebuilding
    .then(async () => {
      const items = menuItems(await getSettings(), await getApps());
      await chrome.contextMenus.removeAll();
      await Promise.all(items.map((item) => new Promise((resolve) => chrome.contextMenus.create(item, () => resolve(chrome.runtime.lastError)))));
    })
    .catch((error) => console.error('Could not update the menu', error));
  return rebuilding;
}

// Tools may have changed while Chrome was closed.
async function refreshMenu() {
  await rebuildMenu();
  if (isConnected(await getSettings())) await refreshApps().catch(() => {}); // a new list rebuilds the menu
}
chrome.runtime.onInstalled.addListener(refreshMenu);
chrome.runtime.onStartup.addListener(refreshMenu);
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local') return;
  // Just connected: the menu is right before the panel is opened for the first time.
  if (changes.connectionId) void refreshMenu();
  else if (changes.apps) void rebuildMenu();
});

chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (tab?.windowId >= 0) openPanel(tab);
  void handOver(info, tab);
});

// A picture inside selected text shows the tools for both.
async function isAboutPicture(info, slug) {
  if (info.mediaType !== 'image' || !info.srcUrl) return false;
  const app = slug && (await getApps())?.find((item) => item.slug === slug);
  return !app || Boolean(pictureField(app));
}

// Leaves the text, or where the picture is, for the panel of this window (takePick in panel.js), which
// may be open already or still be opening.
async function handOver(info, tab) {
  const slug = toolOf(info.menuItemId);
  const picked = (await isAboutPicture(info, slug))
    ? { text: '', target: null, picture: { url: info.srcUrl, tabId: tab?.id, frameId: info.frameId ?? 0 } }
    : await readClickedText(info, tab);
  const windowId = tab?.windowId >= 0 ? tab.windowId : (await chrome.windows.getLastFocused()).id;
  await chrome.storage.session.set({ [`pick:${windowId}`]: { ...picked, slug, at: Date.now() } });
}
