import { Prisma } from '@prisma/client';
import { asJson } from '@/lib/json';
import { asRecord } from '@/lib/execution/node-data';

// What the AI said a workflow does (Workflow.explanation): shown on Create, and
// the description of the tool once it is published.

export type Explanation = { text: string; published: boolean; before?: Explanation | null };

export function explanationOf(saved: unknown): Explanation | null {
  const { text, published, before } = asRecord(saved);
  if (typeof text !== 'string' || !text) return null;
  return { text, published: published === true, before: explanationOf(before) };
}

/** After a change by the AI. The one before it is kept for Undo. */
export function newExplanation(text: string, current?: unknown) {
  const old = explanationOf(current);
  const before = old && { text: old.text, published: old.published };
  if (!text) return before ? asJson({ ...before, before }) : Prisma.DbNull;
  return asJson({ text, published: false, before });
}

/** A new explanation wins; otherwise the description that was chosen for the tool stays. */
export function descriptionFrom(saved: unknown, current?: string | null) {
  const explanation = explanationOf(saved);
  return (explanation && !explanation.published ? explanation.text : current || explanation?.text) ?? '';
}
