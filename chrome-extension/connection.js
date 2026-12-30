// Connecting to a workspace, and disconnecting from it.
import { RUNS_LOCK, clearRunData } from './runs.js';
import { getSettings } from './store.js';

// Tools and results belong to one connection: another workspace must never see
// them, so they go in the same step that changes the address or key.
export async function saveSettings(baseUrl, apiKey) {
  await navigator.locks.request(RUNS_LOCK, async () => {
    const current = await getSettings();
    if (current.baseUrl === baseUrl && current.apiKey === apiKey) return;
    await chrome.storage.local.set({ baseUrl, apiKey, connectionId: crypto.randomUUID(), apps: null, runs: [] });
    await clearRunData();
  });
}
