'use server';

import { revalidatePath } from 'next/cache';
import type { Edge, Node } from '@xyflow/react';
import { db } from '@/lib/db';
import { requireWorkspace } from '@/lib/auth/workspace';
import { actionError, type ActionResult } from '@/lib/action-result';
import { InputError } from '@/lib/errors';
import { recordAudit } from '@/lib/audit';
import { getPublishState, publishApp, unpublishApp, type PublishOutcome, type PublishSettings } from '@/modules/apps/service';
import { findTemplate } from '@/modules/apps/templates';
import { deleteAppRecord, listAppRecords } from '@/modules/apps/records';
import { createTestCase, deleteTestCase, listTestCases, runTestCases } from '@/modules/apps/tests';
import { getTriggerSettings, updateTriggerSettings, type TriggerSettings } from '@/modules/apps/triggers';
import { createApiKey, listApiKeys, revokeApiKey } from '@/modules/apps/api-keys';
import type { Expectation } from '@/modules/apps/test-checks';
import { logger } from '@/lib/logger';

async function appInWorkspace(workspaceId: string, appId: string) {
  const app = await db.workflowApp.findFirst({ where: { id: appId, workspaceId }, select: { id: true, workflowId: true } });
  if (!app) throw new InputError('App not found.');
  return app;
}

function revalidateApps(workflowId: string) {
  revalidatePath(`/workflow/${workflowId}`);
  revalidatePath('/w', 'layout');
}

export async function loadPublishState(workflowId: string) {
  try {
    const { workspace } = await requireWorkspace('VIEWER');
    const state = await getPublishState(workspace.id, workflowId);
    return {
      ok: true as const,
      data: {
        workflowName: state.workflowName,
        workspaceSlug: workspace.slug,
        app: state.app
          ? {
              slug: state.app.slug,
              name: state.app.name,
              description: state.app.description ?? '',
              icon: state.app.icon,
              layout: state.app.layout,
              isActive: state.app.isActive,
              version: state.app.currentVersion?.version ?? null,
              publishedAt: state.app.currentVersion?.createdAt.toISOString() ?? null,
            }
          : null,
      },
    };
  } catch (error) {
    return actionError(error, 'Load publish state failed');
  }
}

export async function publishWorkflowApp(
  workflowId: string,
  settings: PublishSettings
): Promise<PublishOutcome | { ok: false; error: string }> {
  try {
    const ctx = await requireWorkspace('OPERATOR');
    const outcome = await publishApp(ctx, workflowId, settings);
    if (outcome.ok) {
      revalidateApps(workflowId);
      // Test cases run against every new version.
      // The new version is live already; a problem starting tests must not report the publish as failed.
      try {
        const app = await db.workflowApp.findUnique({ where: { workflowId }, select: { id: true } });
        if (app) await runTestCases({ workspaceId: ctx.workspace.id, userId: ctx.userId }, app.id);
      } catch (error) {
        logger.error('Starting test cases after publish failed', error);
      }
    }
    return outcome;
  } catch (error) {
    return actionError(error, 'Publish app failed');
  }
}

export async function unpublishWorkflowApp(workflowId: string): Promise<ActionResult> {
  try {
    const ctx = await requireWorkspace('OPERATOR');
    await unpublishApp(ctx, workflowId);
    revalidateApps(workflowId);
    return { ok: true };
  } catch (error) {
    return actionError(error, 'Unpublish app failed');
  }
}

export async function createWorkflowFromTemplate(templateId: string): Promise<ActionResult<{ workflowId: string }>> {
  try {
    const { userId, workspace } = await requireWorkspace('OPERATOR');
    const template = findTemplate(templateId);
    if (!template) throw new InputError('Unknown template.');
    const { nodes, edges } = template.build();

    const workflow = await db.workflow.create({
      data: {
        workspaceId: workspace.id,
        userId,
        name: template.name,
        nodes: nodes as Node[] as any,
        edges: edges as Edge[] as any,
      },
      select: { id: true },
    });
    await recordAudit({
      workspaceId: workspace.id,
      actorId: userId,
      action: 'workflow.created_from_template',
      targetType: 'workflow',
      targetId: workflow.id,
      meta: { templateId },
    });

    revalidatePath('/w', 'layout');
    return { ok: true, data: { workflowId: workflow.id } };
  } catch (error) {
    return actionError(error, 'Create from template failed');
  }
}

// ── Records ────────────────────────────────────────────────────────────────
export async function loadAppRecords(appId: string) {
  try {
    const { workspace } = await requireWorkspace('VIEWER');
    const app = await appInWorkspace(workspace.id, appId);
    return { ok: true as const, data: await listAppRecords(workspace.id, app.workflowId) };
  } catch (error) {
    return actionError(error, 'Load records failed');
  }
}

export async function removeAppRecord(appId: string, recordId: string): Promise<ActionResult> {
  try {
    const { workspace, userId } = await requireWorkspace('OPERATOR');
    const app = await appInWorkspace(workspace.id, appId);
    if (!(await deleteAppRecord(workspace.id, app.workflowId, recordId))) throw new InputError('Record not found.');
    await recordAudit({ workspaceId: workspace.id, actorId: userId, action: 'app_record.deleted', targetType: 'app_record', targetId: recordId });
    return { ok: true };
  } catch (error) {
    return actionError(error, 'Delete record failed');
  }
}

// ── Test cases ─────────────────────────────────────────────────────────────
export async function loadTestCases(appId: string) {
  try {
    const { workspace } = await requireWorkspace('VIEWER');
    await appInWorkspace(workspace.id, appId);
    return { ok: true as const, data: await listTestCases(workspace.id, appId) };
  } catch (error) {
    return actionError(error, 'Load test cases failed');
  }
}

export async function addTestCase(appId: string, input: { name: string; inputs: Record<string, unknown>; expectations: Expectation[] }) {
  try {
    const { workspace, userId } = await requireWorkspace('OPERATOR');
    await appInWorkspace(workspace.id, appId);
    return await createTestCase({ workspaceId: workspace.id, userId }, appId, input);
  } catch (error) {
    return actionError(error, 'Add test case failed');
  }
}

export async function removeTestCase(appId: string, testCaseId: string): Promise<ActionResult> {
  try {
    const { workspace } = await requireWorkspace('OPERATOR');
    await deleteTestCase(workspace.id, appId, testCaseId);
    return { ok: true };
  } catch (error) {
    return actionError(error, 'Delete test case failed');
  }
}

export async function runAppTests(appId: string): Promise<ActionResult<{ started: number; total: number }>> {
  try {
    const { workspace, userId } = await requireWorkspace('OPERATOR');
    await appInWorkspace(workspace.id, appId);
    return { ok: true, data: await runTestCases({ workspaceId: workspace.id, userId }, appId) };
  } catch (error) {
    return actionError(error, 'Run tests failed');
  }
}

// ── Triggers: API / webhook, MCP, schedule ─────────────────────────────────
export async function loadTriggerSettings(appId: string) {
  try {
    const { workspace } = await requireWorkspace('VIEWER');
    return { ok: true as const, data: await getTriggerSettings(workspace.id, appId) };
  } catch (error) {
    return actionError(error, 'Load triggers failed');
  }
}

// Exposing an app outside the workspace is an admin decision.
export async function saveTriggerSettings(appId: string, settings: TriggerSettings) {
  try {
    const { workspace, userId } = await requireWorkspace('ADMIN');
    const result = await updateTriggerSettings({ workspaceId: workspace.id, userId }, appId, settings);
    revalidatePath('/w', 'layout');
    return result;
  } catch (error) {
    return actionError(error, 'Save triggers failed');
  }
}

export async function loadApiKeys() {
  try {
    const { workspace } = await requireWorkspace('ADMIN');
    return { ok: true as const, data: await listApiKeys(workspace.id) };
  } catch (error) {
    return actionError(error, 'Load API keys failed');
  }
}

export async function addApiKey(name: string): Promise<ActionResult<{ id: string; key: string }>> {
  try {
    const { workspace, userId } = await requireWorkspace('ADMIN');
    return { ok: true, data: await createApiKey({ workspaceId: workspace.id, userId }, name) };
  } catch (error) {
    return actionError(error, 'Create API key failed');
  }
}

export async function removeApiKey(keyId: string): Promise<ActionResult> {
  try {
    const { workspace, userId } = await requireWorkspace('ADMIN');
    await revokeApiKey({ workspaceId: workspace.id, userId }, keyId);
    return { ok: true };
  } catch (error) {
    return actionError(error, 'Revoke API key failed');
  }
}
