// Every AI step in a workflow counts against the workspace's monthly AI quota,
// like invoice extraction and lead scoring: checked before the call, counted
// (with tokens, when the provider's price is tracked) after it. Runs without a
// workspace (unit tests, local previews) are not metered.
import type { AiTokenUsage } from '@/lib/ai-usage';
import type { RuntimeContext } from './types';

export async function meteredAiCall<T>(runtime: RuntimeContext | undefined, call: () => Promise<{ value: T; tokens?: AiTokenUsage }>): Promise<T> {
  const workspaceId = runtime?.workspaceId;
  if (!workspaceId) return (await call()).value;
  const [{ assertWithinQuota }, { incrementUsage }] = await Promise.all([import('@/modules/billing/quota'), import('@/lib/usage')]);
  await assertWithinQuota(workspaceId, 'aiCalls');
  const { value, tokens } = await call();
  await incrementUsage(workspaceId, { aiCalls: 1, ...(tokens ? { tokens } : {}) });
  return value;
}
