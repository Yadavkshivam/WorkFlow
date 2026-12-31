'use client';

import { useEffect, useRef, useState, type ComponentProps } from 'react';
import { History, X } from 'lucide-react';
import { HistoryPanel } from './HistoryPanel';

// The runs beside the canvas; on small screens over it, opened with a button.
export function HistorySidebar(props: ComponentProps<typeof HistoryPanel>) {
  const [open, setOpen] = useState(false);
  const openButton = useRef<HTMLButtonElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const opener = openButton.current;
    closeButton.current?.focus();
    const onKey = (event: KeyboardEvent) => event.key === 'Escape' && setOpen(false);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      opener?.focus();
    };
  }, [open]);

  return (
    <>
      <button
        ref={openButton}
        type="button"
        onClick={() => setOpen(true)}
        aria-expanded={open}
        aria-controls="workflow-history"
        className="fixed right-4 top-4 z-10 flex h-10 items-center gap-2 rounded-lg border border-zinc-200 bg-white px-3 text-sm font-medium text-zinc-700 shadow-sm lg:hidden dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-200"
      >
        <History className="h-4 w-4" /> History
      </button>
      <aside
        id="workflow-history"
        aria-label="Workflow history"
        className={`z-30 flex w-80 max-w-[90vw] flex-col border-l border-zinc-200 bg-white max-lg:fixed max-lg:inset-y-0 max-lg:right-0 max-lg:shadow-2xl dark:border-zinc-800 dark:bg-zinc-950 ${open ? '' : 'max-lg:invisible'}`}
      >
        <div className="flex items-center justify-between border-b border-zinc-200 p-4 dark:border-zinc-800">
          <h2 className="font-semibold text-zinc-900 dark:text-zinc-100">Workflow History</h2>
          <button ref={closeButton} type="button" onClick={() => setOpen(false)} aria-label="Close history" className="rounded p-1 text-zinc-500 hover:bg-zinc-100 lg:hidden dark:hover:bg-zinc-800">
            <X className="h-5 w-5" />
          </button>
        </div>
        <HistoryPanel {...props} />
      </aside>
    </>
  );
}
