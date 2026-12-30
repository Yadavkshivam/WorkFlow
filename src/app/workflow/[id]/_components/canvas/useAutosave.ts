'use client';

import { useEffect, useRef, type MutableRefObject } from 'react';
import type { Edge, Node } from '@xyflow/react';
import { updateWorkflow } from '@/actions/workflow';

const AUTOSAVE_DELAY_MS = 1200;

type Options = {
  workflowId: string;
  nodes: Node[];
  edges: Edge[];
  hydratedRef: MutableRefObject<boolean>;
  paused: boolean; // while a run is in progress the server owns node state
  skipNextRef: MutableRefObject<boolean>;
  onSaved: () => void;
};

/** Saves the canvas shortly after the last change, and at once when a run starts or the canvas closes. */
export function useAutosave({ workflowId, nodes, edges, hydratedRef, paused, skipNextRef, onSaved }: Options) {
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // The save that is still waiting, with the graph as the person left it.
  const waitingRef = useRef<(() => Promise<void>) | null>(null);
  const saveNow = () => {
    const save = waitingRef.current;
    waitingRef.current = null;
    return save?.();
  };

  useEffect(() => {
    if (!hydratedRef.current) return;
    if (paused) {
      // After the run, the canvas shows what the run used: this is the last chance.
      void saveNow();
      return;
    }
    if (skipNextRef.current) {
      skipNextRef.current = false;
      return;
    }
    if (timerRef.current) clearTimeout(timerRef.current);
    waitingRef.current = async () => {
      try {
        await updateWorkflow(workflowId, nodes, edges);
        onSaved();
      } catch (error) {
        console.error('Autosave failed', error);
      }
    };
    timerRef.current = setTimeout(saveNow, AUTOSAVE_DELAY_MS);
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
    // onSaved is a fresh closure each render; saving depends only on the graph.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workflowId, nodes, edges, paused, hydratedRef, skipNextRef]);

  useEffect(() => () => void saveNow(), []);
}
