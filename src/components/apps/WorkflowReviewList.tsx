'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ReviewPanel, type PendingReview } from './ReviewPanel';
import { LocalTime } from '@/components/LocalTime';

type Item = PendingReview & {
  createdAt: string;
  workflowId: string;
  workflowName: string;
  app: { name: string; slug: string } | null;
};

// Paused workflow runs on the Approvals page.
export function WorkflowReviewList({ reviews, base, canDecide }: { reviews: Item[]; base: string; canDecide: boolean }) {
  const router = useRouter();
  return (
    <ul className="space-y-4">
      {reviews.map((review) => (
        <li key={review.id} className="space-y-2">
          <p className="text-xs text-zinc-500">
            {review.app ? (
              <Link href={`${base}/apps/${review.app.slug}`} className="underline">{review.app.name}</Link>
            ) : (
              <Link href={`/workflow/${review.workflowId}`} className="underline">{review.workflowName}</Link>
            )}
            {' · '}
            <LocalTime iso={review.createdAt} style="full" />
          </p>
          <ReviewPanel review={review} canDecide={canDecide} onDecided={() => router.refresh()} />
        </li>
      ))}
    </ul>
  );
}
