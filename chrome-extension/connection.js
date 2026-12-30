// Connecting to a workspace, and disconnecting from it.
import { ApiError, endConnection, exchangeCode } from './api.js';
import { RUNS_LOCK, clearRunData } from './runs.js';
import { getSettings } from './store.js';

// Tools and results belong to one connection: another workspace must never see
// them, so they go in the same step that changes the address or key.
export async function saveSettings(baseUrl, apiKey, person = null) {
  await navigator.locks.request(RUNS_LOCK, async () => {
    const current = await getSettings();
    if (current.baseUrl === baseUrl && current.apiKey === apiKey) return;
    await chrome.storage.local.set({ baseUrl, apiKey, person, connectionId: crypto.randomUUID(), apps: null, runs: [], drafts: [], newRequest: '' });
    await clearRunData();
  });
}

// Chrome asks once whether the extension may talk to this address. Has to come
// first in a click: Chrome only asks right after one.
export async function allowAddress(baseUrl) {
  if (!(await chrome.permissions.request({ origins: [`${baseUrl}/*`] }))) {
    throw new Error('The extension needs permission to reach your NextFlow address. Try again and choose Allow.');
  }
}

// Access to an address that is no longer used is given back.
const forgetAddress = (baseUrl) => chrome.permissions.remove({ origins: [`${baseUrl}/*`] }).catch(() => {});

// Also to every website people allowed for its pictures and frames.
async function forgetSites() {
  const always = chrome.runtime.getManifest().host_permissions ?? []; // these can't be given back
  const { origins = [] } = await chrome.permissions.getAll();
  // One by one: a single refusal must not keep the others.
  for (const origin of origins) if (!always.includes(origin)) await chrome.permissions.remove({ origins: [origin] }).catch(() => {});
}

/** Connects with the person's own account, on the website. Call it from a click. */
export async function connect(baseUrl) {
  await allowAddress(baseUrl);
  // The background does the rest, so closing the panel meanwhile is fine.
  const answer = await chrome.runtime.sendMessage({ type: 'connect', baseUrl });
  if (!answer?.ok) throw new Error(answer?.error ?? 'It did not work. Try again.');
}

const base64url = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes))).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
const randomText = (length) => base64url(crypto.getRandomValues(new Uint8Array(length)));

// "Google Chrome on Windows", to tell people's browsers apart in NextFlow.
function deviceName() {
  const { brands = [], platform } = navigator.userAgentData ?? {};
  const browser = brands.map(({ brand }) => brand).find((brand) => !/not|chromium/i.test(brand)) ?? 'Chrome';
  return platform ? `${browser} on ${platform}` : browser;
}

// Runs in the background (background.js). The website sends back a one-time
// code, which only works together with the secret (verifier) that never leaves
// this browser until then.
export async function connectOnWebsite(baseUrl) {
  const verifier = randomText(32);
  const state = randomText(16);
  const page = new URL('/connect/chrome', baseUrl);
  page.search = new URLSearchParams({
    client_id: chrome.runtime.id,
    redirect_uri: chrome.identity.getRedirectURL(),
    state,
    code_challenge: base64url(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))),
  });

  let answer;
  try {
    answer = new URL(await chrome.identity.launchWebAuthFlow({ url: page.href, interactive: true })).searchParams;
  } catch (error) {
    if (/could not be loaded/i.test(error.message)) throw new Error(`${baseUrl} could not be opened. Check your connection and the address.`);
    throw new Error('Not connected: the window was closed before you pressed Connect.');
  }
  if (answer.get('state') !== state) throw new Error('The answer did not belong to this request. Press Connect again.');
  if (!answer.get('code')) throw new Error('Not connected, because you pressed Cancel.');

  const before = await getSettings();
  const { key, workspace, account } = await exchangeCode(baseUrl, { code: answer.get('code'), verifier, device: deviceName() });
  await saveSettings(baseUrl, key, { workspace, account });
  // The connection this one replaces is not left open.
  if (before.person && before.apiKey) await endConnection(before).catch(() => {});
  if (before.baseUrl && before.baseUrl !== baseUrl) await forgetAddress(before.baseUrl);
}

/** Connects with a workspace API key that already works. */
export async function connectWithKey(baseUrl, apiKey) {
  const before = await getSettings();
  await saveSettings(baseUrl, apiKey);
  if (before.baseUrl && before.baseUrl !== baseUrl) await forgetAddress(before.baseUrl);
}

/**
 * Forgets the key, tools and results in this browser, always. Returns false
 * when NextFlow could not be told, so the connection still has to be ended there.
 */
export async function disconnect() {
  const settings = await getSettings();
  let told = true;
  // An API key may be in use elsewhere. An Admin revokes those in NextFlow.
  if (settings.person && settings.apiKey) {
    told = await endConnection(settings).then(
      () => true,
      (error) => error instanceof ApiError && error.kind === 'auth' // ended already
    );
  }
  await saveSettings(settings.baseUrl, '');
  await forgetSites();
  return told;
}
