import { listApps, normalizeBaseUrl } from './api.js';
import { saveSettings } from './connection.js';
import { getSettings } from './store.js';

const form = document.getElementById('settings');
const baseUrlInput = document.getElementById('baseUrl');
const apiKeyInput = document.getElementById('apiKey');
const statusLine = document.getElementById('status');

function show(message, kind = '') {
  statusLine.textContent = message;
  statusLine.className = kind;
}

const current = await getSettings();
baseUrlInput.value = current.baseUrl;
apiKeyInput.value = current.apiKey;

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  let baseUrl;
  try {
    baseUrl = normalizeBaseUrl(baseUrlInput.value);
  } catch (error) {
    show(error.message === 'Invalid URL' || error instanceof TypeError ? 'Enter the full address, e.g. https://nextflow.example.com' : error.message, 'error');
    return;
  }
  const apiKey = apiKeyInput.value.trim();
  if (!apiKey.startsWith('nfk_')) {
    show('Workspace API keys start with nfk_.', 'error');
    return;
  }

  // Chrome asks once whether the extension may talk to this address.
  const granted = await chrome.permissions.request({ origins: [`${baseUrl}/*`] });
  if (!granted) {
    show('The extension needs permission to reach your NextFlow address.', 'error');
    return;
  }

  show('Testing…');
  try {
    const apps = await listApps({ baseUrl, apiKey });
    const before = await getSettings();
    await saveSettings(baseUrl, apiKey);
    if (before.baseUrl && before.baseUrl !== baseUrl) await forgetAddress(before.baseUrl);
    baseUrlInput.value = baseUrl;
    show(
      apps.length
        ? `Connected. ${apps.length} app${apps.length === 1 ? '' : 's'} available.`
        : 'Connected, but no apps have API access yet. Turn it on in an app\u2019s Connect tab.',
      'ok'
    );
  } catch (error) {
    show(error.message, 'error');
  }
});

// Access to an address that is no longer used is given back.
async function forgetAddress(address) {
  await chrome.permissions.remove({ origins: [`${address}/*`] }).catch(() => {});
}

document.getElementById('clear').addEventListener('click', async () => {
  const { baseUrl } = await getSettings();
  await saveSettings(baseUrl, '');
  if (baseUrl) await forgetAddress(baseUrl);
  apiKeyInput.value = '';
  show('Key and results removed from this browser.', 'ok');
});
