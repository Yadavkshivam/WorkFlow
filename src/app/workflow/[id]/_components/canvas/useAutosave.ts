'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import type { Edge, Node } from '@xyflow/react';
import { CanvasSaver, takeLeftover, type Graph, type SaveStatus } from './canvasSaver';

type Options = {
  workflowId: string;
  revision: string; // of the graph the page was opened with
  nodes: Node[];
  edges: Edge[];
  ready: boolean; // the store holds this workflow
  restore: (graph: Graph) => void; // puts back work that was not saved when this tab left
  onSaved: () => void;
};

/**
 * Keeps the workflow saved while it is edited: shortly after the last change,
 * at once when the canvas or the page closes, and again when the connection is
 * back. `status` says where it stands (see CanvasSaver).
 */
export function useAutosave({ workflowId, revision, nodes, edges, ready, restore, onSaved }: Options) {
  const router = useRouter();
  const saverRef = useRef<CanvasSaver | null>(null);
  const [status, setStatus] = useState<SaveStatus>({ state: 'saved' });
  const callbacks = useRef({ onSaved, restore });
  useEffect(() => {
    callbacks.current = { onSaved, restore };
  });

  useEffect(() => {
    if (!ready) return;
    let open = true;
    let saved = false;
    const leftover = takeLeftover(workflowId, revision);
    const saver = new CanvasSaver({
      workflowId,
      revision,
      saved: { nodes, edges },
      replaces: leftover ? [...leftover.replaces, leftover.revision].filter(Boolean) : undefined,
      onStatus: (next) => open && setStatus(next),
      onSaved: () => {
        saved = true;
        if (open) callbacks.current.onSaved();
      },
    });
    saverRef.current = saver;
    if (leftover) callbacks.current.restore(leftover);

    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      if (saver.leave()) event.preventDefault();
    };
    const onPageHide = () => void saver.leave();
    const onVisible = () => (document.visibilityState === 'hidden' ? void saver.leave() : saver.wake());
    const onOnline = () => saver.wake();
    window.addEventListener('beforeunload', onBeforeUnload);
    window.addEventListener('pagehide', onPageHide);
    window.addEventListener('online', onOnline);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      open = false;
      saverRef.current = null;
      window.removeEventListener('beforeunload', onBeforeUnload);
      window.removeEventListener('pagehide', onPageHide);
      window.removeEventListener('online', onOnline);
      document.removeEventListener('visibilitychange', onVisible);
      void saver.close().then((fine) => {
        // Pages opened earlier would show the old version again. Not after each
        // save: that loads the whole canvas again, with its pictures (R-10).
        if (saved) router.refresh();
        if (!fine) alert('Your last change to this workflow was not saved: it was changed somewhere else in the meantime.');
      });
    };
    // Once per opened canvas: nodes and edges are where it starts from.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, workflowId]);

  useEffect(() => {
    saverRef.current?.change({ nodes, edges });
  }, [nodes, edges]);

  /** Saves now. True when everything is saved. */
  const save = useCallback(async (graph?: Graph) => {
    if (graph) saverRef.current?.change(graph);
    return (await saverRef.current?.save()) ?? false;
  }, []);
  /** Saves now, and says which revision that is; null when it could not be saved. */
  const saveRevision = useCallback(async () => ((await save()) ? (saverRef.current?.savedRevision ?? null) : null), [save]);
  const keepMine = useCallback(() => void saverRef.current?.overwrite(), []);
  const loadTheirs = useCallback(() => {
    saverRef.current?.giveUp();
    window.location.reload();
  }, []);

  return { status, save, saveRevision, keepMine, loadTheirs };
}
