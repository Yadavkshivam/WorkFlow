import { create } from 'zustand';
import {
  Connection,
  Edge,
  EdgeChange,
  Node,
  NodeChange,
  addEdge,
  OnNodesChange,
  OnEdgesChange,
  OnConnect,
  applyNodeChanges,
  applyEdgeChanges,
} from '@xyflow/react';

type DataType = 'text' | 'image' | 'any' | 'unknown';
type WorkflowSnapshot = {
  nodes: Node[];
  edges: Edge[];
};

type WorkflowState = {
  nodes: Node[];
  edges: Edge[];
  past: WorkflowSnapshot[];
  future: WorkflowSnapshot[];
  onNodesChange: OnNodesChange;
  onEdgesChange: OnEdgesChange;
  onConnect: OnConnect;
  initializeWorkflow: (nodes: Node[], edges: Edge[]) => void;
  setNodes: (nodes: Node[]) => void;
  setEdges: (edges: Edge[]) => void;
  // Replaces the whole graph as one undoable step (used by the AI assistant).
  replaceGraph: (nodes: Node[], edges: Edge[]) => void;
  addNode: (node: Node) => void;
  updateNodeData: (id: string, newData: any) => void;
  deleteSelection: () => void;
  undo: () => void;
  redo: () => void;
  resetToInitial: () => void;
};

function cloneSnapshot(snapshot: WorkflowSnapshot): WorkflowSnapshot {
  if (typeof structuredClone === 'function') {
    return structuredClone(snapshot);
  }

  return JSON.parse(JSON.stringify(snapshot));
}

function currentSnapshot(state: Pick<WorkflowState, 'nodes' | 'edges'>): WorkflowSnapshot {
  return cloneSnapshot({
    nodes: state.nodes,
    edges: state.edges,
  });
}

function pushHistory(state: WorkflowState) {
  return {
    past: [...state.past, currentSnapshot(state)].slice(-100),
    future: [],
  };
}

function buildAdjacency(edges: Edge[]) {
  const adjacency = new Map<string, string[]>();

  for (const edge of edges) {
    const targets = adjacency.get(edge.source) ?? [];
    targets.push(edge.target);
    adjacency.set(edge.source, targets);
  }

  return adjacency;
}

function hasPath(edges: Edge[], start: string, target: string) {
  const adjacency = buildAdjacency(edges);
  const stack = [start];
  const visited = new Set<string>();

  while (stack.length > 0) {
    const current = stack.pop();
    if (!current || visited.has(current)) continue;
    if (current === target) return true;

    visited.add(current);
    for (const next of adjacency.get(current) ?? []) {
      stack.push(next);
    }
  }

  return false;
}

// Required built-in nodes per PRD
const initialNodes: Node[] = [
  {
    id: 'request-inputs',
    type: 'requestInputs',
    position: { x: 100, y: 300 },
    deletable: false,
    data: { fields: [] }
  },
  {
    id: 'response',
    type: 'responseNode',
    position: { x: 800, y: 300 },
    deletable: false,
    data: {}
  }
];

function normalizeNodeType(type?: string) {
  const aliases: Record<string, string> = {
    'request-inputs': 'requestInputs',
    gemini: 'groqNode',
    groq: 'groqNode',
    'crop-image': 'cropImageNode',
    response: 'responseNode',
  };

  return aliases[type ?? ''] ?? type;
}

// These take and hand on any kind of value; one that a step can't use is
// explained when it runs.
const ANY_VALUE_STEPS = new Set([
  'aiStructuredNode', 'extractNode', 'templateNode', 'calculateNode', 'conditionNode', 'httpNode', 'humanReviewNode', 'saveRecordNode', 'createLeadNode',
]);

function sourceDataType(node: Node | undefined, handle?: string | null): DataType {
  if (!node) return 'unknown';
  const type = normalizeNodeType(node.type);

  if (type === 'requestInputs') {
    const fields = Array.isArray((node.data as any)?.fields)
      ? (node.data as any).fields
      : Array.isArray((node.data as any)?.variables)
        ? (node.data as any).variables
        : [];
    const field = fields.find((item: any) => item.id === handle || item.name === handle);
    if (field?.type === 'image_field' || field?.type === 'image') return 'image';
    if (field?.type === 'text_field' || field?.type === 'text') return 'text';
    if (field) return 'any'; // a number, date, list or file
  }

  if (type === 'groqNode') return 'text';
  if (type === 'cropImageNode') return 'image';
  return ANY_VALUE_STEPS.has(type ?? '') ? 'any' : 'unknown';
}

function targetDataType(node: Node | undefined, handle?: string | null): DataType {
  if (!node) return 'unknown';
  const type = normalizeNodeType(node.type);

  if (type === 'groqNode') {
    return handle === 'Image (Vision)' ? 'image' : 'text';
  }

  if (type === 'cropImageNode') return 'image';
  if (type === 'responseNode') return 'any';

  return ANY_VALUE_STEPS.has(type ?? '') ? 'any' : 'unknown';
}

function isValidConnection(connection: Connection, nodes: Node[]) {
  const sourceType = sourceDataType(nodes.find((node) => node.id === connection.source), connection.sourceHandle);
  const targetType = targetDataType(nodes.find((node) => node.id === connection.target), connection.targetHandle);

  if (sourceType === 'any' || targetType === 'any') return true;
  if (sourceType === 'unknown' || targetType === 'unknown') return false;
  return sourceType === targetType;
}

function normalizeConnection(connection: Connection, nodes: Node[]): Connection {
  const sourceNode = nodes.find((node) => node.id === connection.source);
  const targetNode = nodes.find((node) => node.id === connection.target);
  const sourceType = sourceDataType(sourceNode, connection.sourceHandle);

  if (
    sourceType === 'image' &&
    normalizeNodeType(targetNode?.type) === 'groqNode' &&
    connection.targetHandle !== 'Image (Vision)'
  ) {
    return {
      ...connection,
      targetHandle: 'Image (Vision)',
    };
  }

  return connection;
}

export const useWorkflowStore = create<WorkflowState>((set, get) => ({
  nodes: initialNodes,
  edges: [],
  past: [],
  future: [],
  onNodesChange: (changes: NodeChange[]) => {
    // React Flow reports each node's measured size by itself after every render;
    // tracking that would add undo steps nobody made.
    const shouldTrack = changes.some((change) => change.type !== 'select' && change.type !== 'dimensions');
    const state = get();
    set({
      ...(shouldTrack ? pushHistory(state) : {}),
      nodes: applyNodeChanges(changes, state.nodes),
    });
  },
  onEdgesChange: (changes: EdgeChange[]) => {
    const shouldTrack = changes.some((change) => change.type !== 'select');
    const state = get();
    set({
      ...(shouldTrack ? pushHistory(state) : {}),
      edges: applyEdgeChanges(changes, state.edges),
    });
  },
  onConnect: (connection: Connection) => {
    const state = get();
    const nodes = state.nodes;
    const normalizedConnection = normalizeConnection(connection, nodes);

    if (!isValidConnection(normalizedConnection, nodes)) {
      console.warn('Rejected invalid connection', normalizedConnection);
      return;
    }

    if (
      normalizedConnection.source &&
      normalizedConnection.target &&
      hasPath(get().edges, normalizedConnection.target, normalizedConnection.source)
    ) {
      console.warn('Rejected cyclic connection', normalizedConnection);
      return;
    }

    set({
      ...pushHistory(state),
      edges: addEdge(
        {
          ...normalizedConnection,
          animated: true,
          style: { stroke: 'orange', strokeWidth: 2 },
        },
        get().edges
      ),
    });
  },
  initializeWorkflow: (nodes, edges) => set({ nodes, edges, past: [], future: [] }),
  setNodes: (nodes) => set({ nodes }),
  setEdges: (edges) => set({ edges }),
  replaceGraph: (nodes, edges) => {
    const state = get();
    set({ ...pushHistory(state), nodes, edges });
  },
  addNode: (node) => {
    const state = get();
    set({
      ...pushHistory(state),
      nodes: [...state.nodes, node],
    });
  },
  updateNodeData: (id, newData) => set({
    nodes: get().nodes.map(n => n.id === id ? { ...n, data: { ...n.data, ...newData } } : n)
  }),
  deleteSelection: () => {
    const state = get();
    const selectedNodeIds = new Set(
      state.nodes
        .filter((node) => node.selected && node.deletable !== false)
        .map((node) => node.id)
    );
    const hasSelectedEdges = state.edges.some((edge: any) => edge.selected);

    if (selectedNodeIds.size === 0 && !hasSelectedEdges) {
      return;
    }

    set({
      ...pushHistory(state),
      nodes: state.nodes.filter((node) => !selectedNodeIds.has(node.id)),
      edges: state.edges.filter((edge: any) => !selectedNodeIds.has(edge.source) && !selectedNodeIds.has(edge.target) && !edge.selected),
    });
  },
  undo: () => {
    const state = get();
    const previous = state.past.at(-1);
    if (!previous) return;

    set({
      nodes: previous.nodes,
      edges: previous.edges,
      past: state.past.slice(0, -1),
      future: [currentSnapshot(state), ...state.future].slice(0, 100),
    });
  },
  redo: () => {
    const state = get();
    const next = state.future[0];
    if (!next) return;

    set({
      nodes: next.nodes,
      edges: next.edges,
      past: [...state.past, currentSnapshot(state)].slice(-100),
      future: state.future.slice(1),
    });
  },
  resetToInitial: () => set({
    nodes: initialNodes,
    edges: [],
    past: [],
    future: [],
  }),
}));
