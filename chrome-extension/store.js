// The connection (address and key) and the list of tools, kept in
// chrome.storage.local on this computer only.
import { ApiError, listApps } from './api.js';

// `person` is { workspace, account } when someone connected with the Connect
// button, and null for a pasted workspace API key.
export async function getSettings() {
  const { baseUrl = '', apiKey = '', connectionId = '', person = null } = await chrome.storage.local.get(['baseUrl', 'apiKey', 'connectionId', 'person']);
  return { baseUrl, apiKey, connectionId, person };
}

export const isConnected = (settings) => Boolean(settings.baseUrl && settings.apiKey);

// The tools as last seen (null: not loaded yet), shown while a fresh list loads.
export async function getApps() {
  return (await chrome.storage.local.get('apps')).apps ?? null;
}

// Saving the list also updates the right-click menu (background.js).
export async function refreshApps() {
  const settings = await getSettings();
  let apps;
  try {
    apps = await listApps(settings);
  } catch (error) {
    if (!(error instanceof ApiError) || error.kind !== 'auth') throw error;
    await saveApps(settings, null);
    throw error;
  }
  await saveApps(settings, apps);
  return apps;
}

async function saveApps(settings, apps) {
  // The person may have connected to another workspace while this was loading.
  if ((await getSettings()).connectionId === settings.connectionId) await chrome.storage.local.set({ apps });
}
