import type { Edge, Node } from '@xyflow/react';
import { getExecutionNodeIds, getInitialRunnableNodeIds, withExecutionStatus } from '../execution';

const node = (id: string, data: Record<string, unknown> = {}): Node => ({ id, position: { x: 0, y: 0 }, data });
const edge = (source: string, target: string): Edge => ({ id: `${source}-${target}`, source, target });

// a → b → d, a → c → d, plus an unconnected e.
const NODES = ['a', 'b', 'c', 'd', 'e'].map((id) => node(id));
const EDGES = [edge('a', 'b'), edge('a', 'c'), edge('b', 'd'), edge('c', 'd')];

const sorted = (set: Set<string>) => [...set].sort();

describe('canvas execution helpers', () => {
  describe('getExecutionNodeIds', () => {
    it('includes every node for a full run', () => {
      expect(sorted(getExecutionNodeIds(NODES, 'full', ['b']))).toEqual(['a', 'b', 'c', 'd', 'e']);
    });

    it('falls back to every node when no targets are given', () => {
      expect(sorted(getExecutionNodeIds(NODES, 'partial', []))).toEqual(['a', 'b', 'c', 'd', 'e']);
    });

    it('keeps only targets that exist on the canvas for partial and single runs', () => {
      expect(sorted(getExecutionNodeIds(NODES, 'partial', ['b', 'd', 'ghost']))).toEqual(['b', 'd']);
      expect(sorted(getExecutionNodeIds(NODES, 'single', ['c']))).toEqual(['c']);
    });
  });

  describe('getInitialRunnableNodeIds', () => {
    it('starts with the nodes that have no inputs in a full run', () => {
      expect(sorted(getInitialRunnableNodeIds(NODES, EDGES, 'full', []))).toEqual(['a', 'e']);
    });

    it('ignores edges from nodes outside a partial run', () => {
      // b and c depend on a, which is not part of the run, so both can start.
      expect(sorted(getInitialRunnableNodeIds(NODES, EDGES, 'partial', ['b', 'c', 'd']))).toEqual(['b', 'c']);
    });

    it('runs a single node straight away', () => {
      expect(sorted(getInitialRunnableNodeIds(NODES, EDGES, 'single', ['d']))).toEqual(['d']);
    });

    it('returns nothing for an empty canvas', () => {
      expect(getInitialRunnableNodeIds([], [], 'full', []).size).toBe(0);
    });
  });

  describe('withExecutionStatus', () => {
    it('marks active nodes as running and clears their previous error', () => {
      const nodes = [node('a', { executionError: 'boom', label: 'A' }), node('b', { executionError: 'old' })];

      const result = withExecutionStatus(nodes, new Set(['a']), 'running');

      expect(result[0].data).toEqual({ label: 'A', executionStatus: 'running', executionError: undefined });
      // Inactive nodes keep their error.
      expect(result[1].data).toMatchObject({ executionError: 'old' });
    });

    it('resets stale "running" nodes that are not active to idle', () => {
      const nodes = [node('a', { executionStatus: 'running' }), node('b', { executionStatus: 'success' })];

      const result = withExecutionStatus(nodes, new Set(), 'running');

      expect(result[0].data.executionStatus).toBe('idle');
      expect(result[1].data.executionStatus).toBe('success');
    });

    it('sets active nodes to idle and keeps their error when stopping', () => {
      const nodes = [node('a', { executionStatus: 'running', executionError: 'failed' })];

      const [a] = withExecutionStatus(nodes, new Set(['a']), 'idle');

      expect(a.data).toEqual({ executionStatus: 'idle', executionError: 'failed' });
    });

    it('does not mutate the input nodes', () => {
      const nodes = [node('a', { executionStatus: 'success' })];
      withExecutionStatus(nodes, new Set(['a']), 'running');
      expect(nodes[0].data.executionStatus).toBe('success');
    });
  });
});
