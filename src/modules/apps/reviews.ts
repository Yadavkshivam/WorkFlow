import 'server-only';
import type { Prisma } from '@prisma/client';
import { z } from 'zod';
import { db } from '@/lib/db';
import { recordAudit } from '@/lib/audit';
import { ConflictError, InputError, NotFoundError } from '@/lib/errors';
import { dispatchOrMarkFailed } from '@/lib/execution/runner';

export const reviewDecisionSchema = z.object({
  approved: z.boolean(),
  // The reviewer may correct the value before it continues.
  value: z.unknown().optional(),
  note: z.string().trim().max(1_000).optional(),
});

export type ReviewDecisionInput = z.infer<typeof reviewDecisionSchema>;

export async function listPendingReviews(workspaceId: string, take = 100) {
  const reviews = await db.workflowReview.findMany({
    where: { workspaceId, status: 'PENDING' },
    orderBy: { createdAt: 'asc' },
    take,
    select: {
      id: true,
      title: true,
      instructions: true,
      value: true,
      createdAt: true,
      run: {
        select: {
          id: true,
          workflowId: true,
          workflow: { select: { name: true } },
          appVersion: { select: { app: { select: { name: true, slug: true, isActive: true } } } },
        },
      },
    },
  });
  return reviews.map((review) => ({
    id: review.id,
    title: review.title,
    instructions: review.instructions,
    value: review.value,
    createdAt: review.createdAt.toISOString(),
    runId: review.run.id,
    workflowId: review.run.workflowId,
    workflowName: review.run.workflow.name,
    app: review.run.appVersion?.app.isActive ? { name: review.run.appVersion.app.name, slug: review.run.appVersion.app.slug } : null,
  }));
}

// Records the decision and, when no other review is pending on the run,
// resumes the run from where it stopped.
export async function decideReview(
  ctx: { workspaceId: string; userId: string },
  reviewId: string,
  input: ReviewDecisionInput
) {
  const decision = reviewDecisionSchema.parse(input);
  const review = await db.workflowReview.findFirst({
    where: { id: reviewId, workspaceId: ctx.workspaceId },
    select: { id: true, runId: true, status: true, value: true, run: { select: { workflowId: true, scope: true } } },
  });
  if (!review) throw new NotFoundError('Review not found.');
  if (review.status !== 'PENDING') throw new ConflictError('This review was already decided.');

  const edited = decision.value !== undefined && JSON.stringify(decision.value) !== JSON.stringify(review.value);
  if (edited && JSON.stringify(decision.value).length > 200_000) throw new InputError('The edited value is too large.');

  const resume = await db.$transaction(async (tx) => {
    // Decisions on one run take turns: otherwise two reviewers approving the
    // last two reviews at once each still see the other's as pending, and
    // neither resumes the run.
    await tx.$queryRaw`SELECT id FROM "WorkflowRun" WHERE id = ${review.runId} FOR UPDATE`;
    const { count } = await tx.workflowReview.updateMany({
      where: { id: review.id, workspaceId: ctx.workspaceId, status: 'PENDING' },
      data: {
        status: decision.approved ? 'APPROVED' : 'REJECTED',
        decidedById: ctx.userId,
        decidedAt: new Date(),
        note: decision.note || null,
        ...(edited ? { value: decision.value as Prisma.InputJsonValue } : {}),
      },
    });
    if (count === 0) throw new ConflictError('This review was already decided.');

    await recordAudit(
      {
        workspaceId: ctx.workspaceId,
        actorId: ctx.userId,
        action: decision.approved ? 'workflow_review.approved' : 'workflow_review.rejected',
        targetType: 'workflow_review',
        targetId: review.id,
        meta: { runId: review.runId, edited },
      },
      tx
    );

    const stillPending = await tx.workflowReview.count({ where: { runId: review.runId, status: 'PENDING' } });
    if (stillPending > 0) return false;
    const { count: moved } = await tx.workflowRun.updateMany({
      where: { id: review.runId, workspaceId: ctx.workspaceId, status: 'waiting' },
      data: { status: 'running' },
    });
    return moved > 0;
  });

  if (resume) {
    // If this fails the run is marked failed; "Retry" then continues with this decision.
    await dispatchOrMarkFailed({
      runId: review.runId,
      workspaceId: ctx.workspaceId,
      workflowId: review.run.workflowId,
      scope: review.run.scope,
      targetNodeIds: [],
      resume: true,
    });
  }
  return { runId: review.runId, resumed: resume };
}
