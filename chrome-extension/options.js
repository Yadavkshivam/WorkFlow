import { listApps, normalizeBaseUrl } from './api.js';
import { DEFAULT_BASE_URL } from './config.js';
import { allowAddress, connect, connectWithKey, disconnect } from './connection.js';
import { $ } from './dom.js';
import { getSettings, isConnected } from './store.js';

function show(message, kind = '') {
  $('status').textContent = message;
  $('status').className = kind;
}

async function render() {
  const settings = await getSettings();
  const { baseUrl, apiKey, person } = settings;
  const connected = isConnected(settings);
  $('disconnect').hidden = !(connected && person);
  $('notConnected').hidden = connected && Boolean(person);
  $('baseUrl').value = baseUrl || DEFAULT_BASE_URL;
  $('apiKey').value = person ? '' : apiKey;
  if (connected && !person) $('otherWays').open = true;
  $('who').textContent = !connected
    ? 'Connect the extension to use your NextFlow tools on any web page.'
    : person
      ? `Connected to ${person.workspace}${person.account ? ` as ${person.account}` : ''} (${baseUrl}).`
      : `Connected to ${baseUrl} with an API key. Press Connect to use your own account instead: then all your tools appear, and you can create new ones.`;
}

// Shows what goes wrong, and lets one thing happen at a time.
let busy = false;
const handle = (work) => async (event) => {
  event.preventDefault();
  if (busy) return;
  busy = true;
  try {
    await work();
  } catch (error) {
    show(error.message, 'error');
  }
  busy = false;
};

$('connect').addEventListener('submit', handle(async () => {
  const baseUrl = normalizeBaseUrl($('baseUrl').value);
  show('Go on in the window that opens…');
  await connect(baseUrl);
  show('Connected. Click the NextFlow icon in Chrome to see your tools.', 'ok');
}));

$('settings').addEventListener('submit', handle(async () => {
  const baseUrl = normalizeBaseUrl($('baseUrl').value);
  const apiKey = $('apiKey').value.trim();
  if (!apiKey.startsWith('nfk_')) throw new Error('Workspace API keys start with nfk_.');
  await allowAddress(baseUrl);
  show('Testing…');
  const apps = await listApps({ baseUrl, apiKey });
  await connectWithKey(baseUrl, apiKey);
  show(
    apps.length
      ? `Connected. ${apps.length} app${apps.length === 1 ? '' : 's'} available.`
      : 'Connected, but no apps have API access yet. Turn it on in an app\u2019s Connect tab.',
    'ok'
  );
}));

$('disconnect').addEventListener('click', handle(async () => {
  show('Disconnecting…');
  if (await disconnect()) show('Disconnected. The key and results were removed from this browser.', 'ok');
  else show('Removed from this browser, but NextFlow could not be reached. To end the connection there too, open NextFlow, Settings, Chrome extension.', 'error');
}));

$('clear').addEventListener('click', handle(async () => {
  await disconnect();
  show('Key and results removed from this browser.', 'ok');
}));

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes.connectionId) void render();
});
await render();
