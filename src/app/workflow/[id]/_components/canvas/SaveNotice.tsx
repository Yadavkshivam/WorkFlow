'use client';

import type { SaveStatus } from './canvasSaver';

const button = 'rounded-md border border-current px-3 py-1.5 text-xs font-semibold hover:bg-black/5 dark:hover:bg-white/10';

/** Says that work is not saved, why, and what can be done. Shows nothing while saving works. */
export function SaveNotice({ status, onSave, onKeepMine, onLoadTheirs }: { status: SaveStatus; onSave: () => void; onKeepMine: () => void; onLoadTheirs: () => void }) {
  const conflict = status.state === 'conflict';
  if (!conflict && status.state !== 'failed' && status.state !== 'refused') return null;
  return (
    <div role="alert" className="max-w-lg rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 shadow-lg dark:border-amber-500/40 dark:bg-amber-950 dark:text-amber-100">
      <p>
        <strong className="font-semibold">Not saved.</strong>{' '}
        {conflict
          ? 'This workflow was changed somewhere else since you opened it: in another tab, on Create, in the Chrome extension or by somebody in your team.'
          : `${status.error ?? ''}${status.state === 'failed' ? ' Your changes stay here, and saving is tried again by itself.' : ''}`}
      </p>
      <div className="mt-2 flex flex-wrap gap-2">
        {conflict ? (
          <>
            <button type="button" className={button} onClick={onLoadTheirs}>Load the newer version</button>
            <button type="button" className={button} onClick={() => confirm('Replace the newer version with what you see here?') && onKeepMine()}>Keep mine</button>
          </>
        ) : (
          <button type="button" className={button} onClick={onSave}>Save now</button>
        )}
      </div>
    </div>
  );
}
