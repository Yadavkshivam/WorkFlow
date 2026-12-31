import 'server-only';
import type { Prisma } from '@prisma/client';
import { z } from 'zod';
import { db } from '@/lib/db';
import { recordAudit } from '@/lib/audit';
import { NotFoundError } from '@/lib/errors';
import { validateInputs } from './fields';
import { parseInputSchema } from './graph';
import { startAppRunAs } from './service';
import { logger } from '@/lib/logger';
import { asJson } from '@/lib/json';

export const SCHEDULE_INTERVALS = ['hourly', 'daily', 'weekly'] as const;
export type ScheduleInterval = (typeof SCHEDULE_INTERVALS)[number];

const INTERVAL_MS: Record<ScheduleInterval, number> = {
  hourly: 60 * 60 * 1000,
  daily: 24 * 60 * 60 * 1000,
  weekly: 7 * 24 * 60 * 60 * 1000,
};

export function nextRunAfter(interval: ScheduleInterval, from: Date) {
  return new Date(from.getTime() + INTERVAL_MS[interval]);
}

export const triggerSettingsSchema = z.object({
  apiEnabled: z.boolean(),
  mcpEnabled: z.boolean(),
  scheduleInterval: z.enum(SCHEDULE_INTERVALS).nullable(),
  scheduleInputs: z.record(z.string(), z.unknown()).optional().default({}),
});

export type TriggerSettings = z.input<typeof triggerSettingsSchema>;

export async function getTriggerSettings(workspaceId: string, appId: string) {
  const app = await db.workflowApp.findFirst({
    where: { id: appId, workspaceId },
    select: { apiEnabled: true, mcpEnabled: true, scheduleInterval: true, scheduleInputs: true, nextScheduledAt: true, slug: true },
  });
  if (!app) throw new NotFoundError('App not found.');
  return {
    ...app,
    scheduleInputs: (app.scheduleInputs ?? {}) as Record<string, unknown>,
    nextScheduledAt: app.nextScheduledAt?.toISOString() ?? null,
  };
}

export async function updateTriggerSettings(ctx: { workspaceId: string; userId: string }, appId: string, input: TriggerSettings) {
  const settings = triggerSettingsSchema.parse(input);
  const app = await db.workflowApp.findFirst({
    where: { id: appId, workspaceId: ctx.workspaceId },
    select: { id: true, scheduleInterval: true, nextScheduledAt: true, currentVersion: { select: { inputSchema: true } } },
  });
  if (!app?.currentVersion) throw new NotFoundError('App not found.');

  let scheduleInputs: Prisma.InputJsonValue | typeof Prisma.DbNull | undefined;
  if (settings.scheduleInterval) {
    const validation = validateInputs(parseInputSchema(app.currentVersion.inputSchema), settings.scheduleInputs);
    if (!validation.ok) return { ok: false as const, fieldErrors: validation.fieldErrors };
    scheduleInputs = asJson(validation.values);
  }

  const keepTiming = settings.scheduleInterval && settings.scheduleInterval === app.scheduleInterval && app.nextScheduledAt;
  await db.workflowApp.update({
    where: { id: app.id },
    data: {
      apiEnabled: settings.apiEnabled,
      mcpEnabled: settings.mcpEnabled,
      scheduleInterval: settings.scheduleInterval,
      ...(scheduleInputs !== undefined ? { scheduleInputs } : {}),
      nextScheduledAt: settings.scheduleInterval
        ? keepTiming
          ? app.nextScheduledAt
          : nextRunAfter(settings.scheduleInterval, new Date())
        : null,
    },
  });
  await recordAudit({
    workspaceId: ctx.workspaceId,
    actorId: ctx.userId,
    action: 'app.triggers_updated',
    targetType: 'workflow_app',
    targetId: app.id,
    meta: { apiEnabled: settings.apiEnabled, mcpEnabled: settings.mcpEnabled, scheduleInterval: settings.scheduleInterval },
  });
  return { ok: true as const };
}

// Called by /api/cron/apps every few minutes. Each due app is claimed with a
// compare-and-set on nextScheduledAt, so overlapping cron calls never start it twice.
export async function processDueSchedules(now = new Date(), limit = 25) {
  const due = await db.workflowApp.findMany({
    // Closed workspaces (waiting for their purge) never start scheduled runs.
    where: { isActive: true, scheduleInterval: { not: null }, nextScheduledAt: { lte: now }, currentVersionId: { not: null }, workspace: { deletedAt: null } },
    orderBy: { nextScheduledAt: 'asc' },
    take: limit,
    select: { id: true, workspaceId: true, scheduleInterval: true, scheduleInputs: true, nextScheduledAt: true },
  });

  let started = 0;
  let skipped = 0;
  for (const app of due) {
    const interval = app.scheduleInterval as ScheduleInterval;
    if (!SCHEDULE_INTERVALS.includes(interval)) continue;
    const { count } = await db.workflowApp.updateMany({
      where: { id: app.id, nextScheduledAt: app.nextScheduledAt },
      data: { nextScheduledAt: nextRunAfter(interval, now) },
    });
    if (count === 0) continue;

    try {
      const outcome = await startAppRunAs({
        workspaceId: app.workspaceId,
        actorId: 'system:schedule',
        appId: app.id,
        submitted: app.scheduleInputs ?? {},
        source: 'schedule',
      });
      if (outcome.ok) started += 1;
      else {
        skipped += 1;
        // The inputs no longer match the published form (e.g. after a breaking change).
        await recordAudit({
          workspaceId: app.workspaceId,
          actorId: 'system:schedule',
          action: 'app.schedule_skipped',
          targetType: 'workflow_app',
          targetId: app.id,
          meta: { fields: Object.keys(outcome.fieldErrors) },
        });
      }
    } catch (error) {
      skipped += 1;
      logger.error(`Scheduled run of app ${app.id} failed to start`, error);
    }
  }
  return { due: due.length, started, skipped };
}
