'use client';

import { useEffect } from 'react';

/** ⌘Z / ⇧⌘Z for undo/redo and Delete/Backspace for the selection, outside text fields. */
export function useCanvasShortcuts({ enabled = true, undo, redo, deleteSelection }: { enabled?: boolean; undo: () => void; redo: () => void; deleteSelection: () => void }) {
  useEffect(() => {
    if (!enabled) return;
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target && (['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName) || target.isContentEditable)) return;

      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'z') {
        event.preventDefault();
        if (event.shiftKey) redo();
        else undo();
        return;
      }
      if (event.key === 'Backspace' || event.key === 'Delete') {
        event.preventDefault();
        deleteSelection();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [enabled, deleteSelection, redo, undo]);
}
