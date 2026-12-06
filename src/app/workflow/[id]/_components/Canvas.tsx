'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  ReactFlow,
  MiniMap,
  Controls,
  Background,
  Panel,
  ReactFlowProvider,
  Node,
  Edge,
  ConnectionLineType,
  useReactFlow,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { useWorkflowStore } from '@/store/workflowStore';
import { updateWorkflow } from '@/actions/workflow';
import { Plus, Loader2, Save, CheckCircle, Play, Waypoints, Download, Upload, RotateCcw, RotateCw, Trash2, Rocket } from 'lucide-react';
import { workflowTransferSchema } from '@/lib/workflow-schema';
import { buildWorkflowTransferPayload, sanitizeWorkflowGraph } from '@/lib/workflow-normalize';

import { RequestInputsNode } from './nodes/RequestInputsNode';
import { ResponseNode } from './nodes/ResponseNode';
import { GroqNode } from './nodes/GroqNode';
import { CropImageNode } from './nodes/CropImageNode';
import { TemplateNode } from './nodes/TemplateNode';
import { AiStructuredNode, ExtractNode } from './nodes/AiStructuredNode';
import { ConditionNode } from './nodes/ConditionNode';
import { HttpNode } from './nodes/HttpNode';
import { HumanReviewNode } from './nodes/HumanReviewNode';
import { SaveRecordNode } from './nodes/SaveRecordNode';
import { PublishDialog } from './PublishDialog';

const nodeTypes = {
  requestInputs: RequestInputsNode,
  responseNode: ResponseNode,
  groqNode: GroqNode,
  cropImageNode: CropImageNode,
  templateNode: TemplateNode,
  aiStructuredNode: AiStructuredNode,
  extractNode: ExtractNode,
  conditionNode: ConditionNode,
  httpNode: HttpNode,
  humanReviewNode: HumanReviewNode,
  saveRecordNode: SaveRecordNode,
};

// Platform steps offered in the Add Node menu (besides Groq and Crop Image).
const PLATFORM_NODES: { type: string; label: string; data: () => Record<string, unknown> }[] = [
  { type: 'extractNode', label: 'Extract from File', data: () => ({ instruction: '', fields: [{ id: crypto.randomUUID(), name: 'title', type: 'text', description: '' }] }) },
  { type: 'conditionNode', label: 'Condition', data: () => ({ left: '', operator: 'equals', right: '' }) },
  { type: 'httpNode', label: 'HTTP Request', data: () => ({ method: 'GET', url: '', headers: '', body: '' }) },
  { type: 'humanReviewNode', label: 'Human Review', data: () => ({ title: 'Review this step', instructions: '' }) },
  { type: 'saveRecordNode', label: 'Save Record', data: () => ({ collection: 'records' }) },
];

interface FlowCanvasProps {
  workflowId: string;
  initialNodes: Node[];
  initialEdges: Edge[];
}

function getExecutionNodeIds(nodes: Node[], edges: Edge[], scope: 'full' | 'single' | 'partial', targetNodeIds: string[]) {
  if (scope === 'full' || targetNodeIds.length === 0) {
    return new Set(nodes.map((node) => node.id));
  }

  const nodeIds = new Set(nodes.map((node) => node.id));
  return new Set(targetNodeIds.filter((id) => nodeIds.has(id)));
}

function getInitialRunnableNodeIds(nodes: Node[], edges: Edge[], scope: 'full' | 'single' | 'partial', targetNodeIds: string[]) {
  const executionSet = getExecutionNodeIds(nodes, edges, scope, targetNodeIds);
  const dependencyCounts = new Map<string, number>();

  for (const nodeId of executionSet) {
    dependencyCounts.set(nodeId, 0);
  }

  for (const edge of edges) {
    if (!executionSet.has(edge.source) || !executionSet.has(edge.target)) continue;
    dependencyCounts.set(edge.target, (dependencyCounts.get(edge.target) ?? 0) + 1);
  }

  return new Set(
    [...dependencyCounts.entries()]
      .filter(([, count]) => count === 0)
      .map(([nodeId]) => nodeId)
  );
}

function withExecutionStatus(nodes: Node[], activeIds: Set<string>, status: 'running' | 'idle') {
  return nodes.map((node) => ({
    ...node,
    data: {
      ...node.data,
      executionStatus: activeIds.has(node.id) ? status : node.data?.executionStatus === 'running' ? 'idle' : node.data?.executionStatus,
      executionError: activeIds.has(node.id) && status === 'running' ? undefined : node.data?.executionError,
    },
  }));
}

function FlowCanvas({ workflowId, initialNodes, initialEdges }: FlowCanvasProps) {
  const API_BASE = process.env.NEXT_PUBLIC_API_URL || '';
  const router = useRouter();
  const {
    nodes,
    edges,
    past,
    future,
    onNodesChange,
    onEdgesChange,
    onConnect,
    initializeWorkflow,
    setNodes,
    setEdges,
    resetToInitial,
    undo,
    redo,
    deleteSelection,
  } = useWorkflowStore();

  const { fitView } = useReactFlow();

  const [isExecuting, setIsExecuting] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [savedOk, setSavedOk] = useState(false);
  const [activeRunId, setActiveRunId] = useState<string | null>(null);
  const [publishOpen, setPublishOpen] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const didHydrate = useRef(false);
  const skipNextAutosave = useRef(false);
  const autosaveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Hydrate the store with the saved layout from DB on first mount
  useEffect(() => {
    if (initialNodes && initialNodes.length > 0) {
      initializeWorkflow(initialNodes, initialEdges ?? []);
    } else {
      skipNextAutosave.current = true;
      resetToInitial();
    }
    didHydrate.current = true;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!activeRunId) return;

    const interval = window.setInterval(async () => {
      try {
        const response = await fetch(`${API_BASE}/api/execute?runId=${activeRunId}`, { cache: 'no-store' });
        const contentType = response.headers.get('content-type') || '';
        if (!contentType.includes('application/json')) {
          throw new Error('Run status endpoint returned a non-JSON response.');
        }
        const data = await response.json();

        if (!data.success) {
          throw new Error(data.error || 'Failed to fetch run status');
        }

        const workflowNodes = Array.isArray(data.workflow?.nodes) ? data.workflow.nodes : [];
        const workflowEdges = Array.isArray(data.workflow?.edges) ? data.workflow.edges : [];

        if (workflowNodes.length > 0) {
          skipNextAutosave.current = true;
          setNodes(workflowNodes as Node[]);
          setEdges(workflowEdges as Edge[]);
        }

        if (data.run?.status !== 'running') {
          window.clearInterval(interval);
          setActiveRunId(null);
          setIsExecuting(false);
          router.refresh();
        }
      } catch (error) {
        console.error(error);
        window.clearInterval(interval);
        setActiveRunId(null);
        setIsExecuting(false);
      }
    }, 1200);

    return () => {
      window.clearInterval(interval);
    };
  }, [activeRunId, router, setEdges, setNodes]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const isTypingTarget = target
        ? ["INPUT", "TEXTAREA"].includes(target.tagName) || target.isContentEditable
        : false;

      if (isTypingTarget) return;

      const isMeta = event.metaKey || event.ctrlKey;

      if (isMeta && event.key.toLowerCase() === 'z') {
        event.preventDefault();
        if (event.shiftKey) {
          redo();
        } else {
          undo();
        }
        return;
      }

      if (event.key === 'Backspace' || event.key === 'Delete') {
        event.preventDefault();
        deleteSelection();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [deleteSelection, redo, undo]);

  useEffect(() => {
    if (!didHydrate.current) return;
    if (activeRunId || isExecuting) return;

    if (skipNextAutosave.current) {
      skipNextAutosave.current = false;
      return;
    }

    if (autosaveTimer.current) {
      clearTimeout(autosaveTimer.current);
    }

    autosaveTimer.current = setTimeout(async () => {
      try {
        await updateWorkflow(workflowId, nodes as any[], edges as any[]);
        setSavedOk(true);
        setTimeout(() => setSavedOk(false), 1200);
      } catch (error) {
        console.error('Autosave failed', error);
      }
    }, 1200);

    return () => {
      if (autosaveTimer.current) {
        clearTimeout(autosaveTimer.current);
      }
    };
  }, [workflowId, nodes, edges, activeRunId, isExecuting]);

  const handleSave = async () => {
    try {
      setIsSaving(true);
      await updateWorkflow(workflowId, nodes as any[], edges as any[]);
      setSavedOk(true);
      setTimeout(() => setSavedOk(false), 2000);
    } catch (e) {
      console.error(e);
      alert('Failed to save workflow.');
    } finally {
      setIsSaving(false);
    }
  };

  const selectedNodeIds = nodes
    .filter((node) => node.selected)
    .map((node) => node.id);

  const runWorkflow = async (scope: 'full' | 'single' | 'partial') => {
    let runStarted = false;
    try {
      setIsExecuting(true);

      const targetNodeIds =
        scope === 'full'
          ? []
          : selectedNodeIds;

      const initialRunnableNodeIds = getInitialRunnableNodeIds(nodes, edges, scope, targetNodeIds);
      setNodes(withExecutionStatus(nodes, initialRunnableNodeIds, 'running'));

      const res = await fetch(`${API_BASE}/api/execute`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ nodes, edges, workflowId, scope, targetNodeIds }),
      });
      const data = await res.json();

      if (data.success) {
        if (Array.isArray(data.nodes)) {
          setNodes(data.nodes as Node[]);
          setActiveRunId(null);
          setIsExecuting(false);
          setSavedOk(true);
          setTimeout(() => setSavedOk(false), 2000);
          router.refresh();
          return;
        }

        runStarted = true;
        setActiveRunId(data.runId);
        router.refresh();
        return;
      }

      alert('Execution failed: ' + data.error);
      setNodes(withExecutionStatus(nodes, initialRunnableNodeIds, 'idle'));
    } catch (error) {
      console.error(error);
      const targetNodeIds =
        scope === 'full'
          ? []
          : selectedNodeIds;
      const executionNodeIds = getExecutionNodeIds(nodes, edges, scope, targetNodeIds);
      setNodes(withExecutionStatus(nodes, executionNodeIds, 'idle'));
      alert('Execution failed — check the console for details.');
    } finally {
      if (!runStarted) {
        setIsExecuting(false);
      }
    }
  };

  const handleExport = () => {
    const payload = buildWorkflowTransferPayload('Trial Task Workflow', nodes, edges);

    const blob = new Blob([JSON.stringify(payload, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `${workflowId}.json`;
    anchor.click();
    URL.revokeObjectURL(url);
  };

  const handleImportClick = () => {
    fileInputRef.current?.click();
  };

  const handleImportFile = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;

    try {
      const text = await file.text();
      const parsedJson = JSON.parse(text);
      
      let nodesToImport: Node[] = [];
      let edgesToImport: Edge[] = [];

      // Try to parse using schema first
      const parsed = workflowTransferSchema.safeParse(parsedJson);
      if (parsed.success) {
        nodesToImport = parsed.data.nodes;
        edgesToImport = parsed.data.edges;
      } else if (parsedJson.nodes && Array.isArray(parsedJson.nodes)) {
        // Fallback for simple {nodes, edges} format
        nodesToImport = parsedJson.nodes;
        edgesToImport = Array.isArray(parsedJson.edges) ? parsedJson.edges : [];
      } else if (Array.isArray(parsedJson)) {
        // Fallback for [nodes, edges] tuple
        nodesToImport = parsedJson[0] || [];
        edgesToImport = parsedJson[1] || [];
      } else {
        throw new Error('Unrecognized workflow format. Ensure your JSON has "nodes" and "edges" properties.');
      }

      const sanitized = sanitizeWorkflowGraph(nodesToImport, edgesToImport);
      
      // Use initializeWorkflow for atomic update and history reset
      initializeWorkflow(sanitized.nodes, sanitized.edges);
      
      // Persist to DB
      await updateWorkflow(workflowId, sanitized.nodes as Node[], sanitized.edges as Edge[]);
      
      setSavedOk(true);
      setTimeout(() => {
        setSavedOk(false);
        fitView({ padding: 0.2, duration: 800 });
      }, 200);
    } catch (error: any) {
      console.error('Import Error:', error);
      alert(`Import failed: ${error.message || 'Please provide a valid workflow JSON export.'}`);
    } finally {
      event.target.value = '';
    }
  };

  return (
    <div className="w-full h-screen relative bg-zinc-50 dark:bg-zinc-950">
      <ReactFlow
        nodes={nodes}
        edges={edges}
        onNodesChange={onNodesChange}
        onEdgesChange={onEdgesChange}
        onConnect={onConnect}
        nodeTypes={nodeTypes}
        deleteKeyCode={null}
        connectionLineType={ConnectionLineType.SmoothStep}
        fitView
        proOptions={{ hideAttribution: true }}
      >
        <Background gap={16} size={1} color="#a1a1aa" />
        <MiniMap className="!bottom-6 !right-6 border border-zinc-200 dark:border-zinc-800 rounded-lg shadow-sm" />
        <Controls className="!bottom-6 !left-6" showInteractive={false} />

        {/* Top-right button panel */}
        <Panel position="top-right" className="m-4">
          <div className="flex items-center gap-2">
            {/* Save Button */}
            <button
              disabled={isSaving}
              onClick={handleSave}
              className={`px-4 py-2 rounded-lg font-medium shadow-md flex items-center gap-2 transition-all border ${
                savedOk
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-700 dark:bg-emerald-900/20 dark:border-emerald-800 dark:text-emerald-400'
                  : isSaving
                  ? 'bg-zinc-100 border-zinc-200 text-zinc-400 cursor-not-allowed dark:bg-zinc-800 dark:border-zinc-700'
                  : 'bg-white border-zinc-200 text-zinc-700 hover:border-purple-400 hover:text-purple-700 dark:bg-zinc-900 dark:border-zinc-700 dark:text-zinc-300 dark:hover:border-purple-600'
              }`}
            >
              {isSaving ? <Loader2 className="w-4 h-4 animate-spin" /> : savedOk ? <CheckCircle className="w-4 h-4" /> : <Save className="w-4 h-4" />}
              {isSaving ? 'Saving...' : savedOk ? 'Saved' : 'Save Layout'}
            </button>

            <button
              onClick={handleExport}
              className="px-4 py-2 rounded-lg font-medium shadow-md flex items-center gap-2 transition-all border bg-white border-zinc-200 text-zinc-700 hover:border-purple-400 hover:text-purple-700 dark:bg-zinc-900 dark:border-zinc-700 dark:text-zinc-300 dark:hover:border-purple-600"
            >
              <Download className="w-4 h-4" />
              Export JSON
            </button>

            <button
              onClick={handleImportClick}
              className="px-4 py-2 rounded-lg font-medium shadow-md flex items-center gap-2 transition-all border bg-white border-zinc-200 text-zinc-700 hover:border-purple-400 hover:text-purple-700 dark:bg-zinc-900 dark:border-zinc-700 dark:text-zinc-300 dark:hover:border-purple-600"
            >
              <Upload className="w-4 h-4" />
              Import JSON
            </button>

            {/* Run Button */}
            <button
              disabled={past.length === 0}
              onClick={undo}
              className={`px-3 py-2 rounded-lg font-medium shadow-md flex items-center gap-2 transition-all border ${
                past.length === 0
                  ? 'bg-zinc-100 border-zinc-200 text-zinc-400 cursor-not-allowed dark:bg-zinc-800 dark:border-zinc-700'
                  : 'bg-white border-zinc-200 text-zinc-700 hover:border-purple-400 hover:text-purple-700 dark:bg-zinc-900 dark:border-zinc-700 dark:text-zinc-300 dark:hover:border-purple-600'
              }`}
            >
              <RotateCcw className="w-4 h-4" />
              Undo
            </button>

            <button
              disabled={future.length === 0}
              onClick={redo}
              className={`px-3 py-2 rounded-lg font-medium shadow-md flex items-center gap-2 transition-all border ${
                future.length === 0
                  ? 'bg-zinc-100 border-zinc-200 text-zinc-400 cursor-not-allowed dark:bg-zinc-800 dark:border-zinc-700'
                  : 'bg-white border-zinc-200 text-zinc-700 hover:border-purple-400 hover:text-purple-700 dark:bg-zinc-900 dark:border-zinc-700 dark:text-zinc-300 dark:hover:border-purple-600'
              }`}
            >
              <RotateCw className="w-4 h-4" />
              Redo
            </button>

            <button
              disabled={!nodes.some((node) => node.selected && node.deletable !== false) && !edges.some((edge: any) => edge.selected)}
              onClick={deleteSelection}
              className={`px-3 py-2 rounded-lg font-medium shadow-md flex items-center gap-2 transition-all border ${
                !nodes.some((node) => node.selected && node.deletable !== false) && !edges.some((edge: any) => edge.selected)
                  ? 'bg-zinc-100 border-zinc-200 text-zinc-400 cursor-not-allowed dark:bg-zinc-800 dark:border-zinc-700'
                  : 'bg-white border-zinc-200 text-zinc-700 hover:border-red-400 hover:text-red-600 dark:bg-zinc-900 dark:border-zinc-700 dark:text-zinc-300 dark:hover:border-red-500'
              }`}
            >
              <Trash2 className="w-4 h-4" />
              Delete
            </button>

            <button
              disabled={isExecuting}
              onClick={() => runWorkflow('full')}
              className={`px-4 py-2 rounded-lg font-medium shadow-md flex items-center gap-2 transition-colors ${
                isExecuting
                  ? 'bg-zinc-400 cursor-not-allowed text-white'
                  : 'bg-gradient-to-r from-purple-600 to-indigo-600 hover:from-purple-700 hover:to-indigo-700 text-white'
              }`}
            >
              {isExecuting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Play className="w-4 h-4" />}
              {isExecuting ? 'Processing...' : 'Run Workflow'}
            </button>

            <button
              disabled={isExecuting || selectedNodeIds.length === 0}
              onClick={() => runWorkflow(selectedNodeIds.length === 1 ? 'single' : 'partial')}
              className={`px-4 py-2 rounded-lg font-medium shadow-md flex items-center gap-2 transition-colors ${
                isExecuting || selectedNodeIds.length === 0
                  ? 'bg-zinc-100 border border-zinc-200 text-zinc-400 cursor-not-allowed dark:bg-zinc-800 dark:border-zinc-700'
                  : 'bg-white border border-zinc-200 text-zinc-700 hover:border-purple-400 hover:text-purple-700 dark:bg-zinc-900 dark:border-zinc-700 dark:text-zinc-300 dark:hover:border-purple-600'
              }`}
              title={selectedNodeIds.length === 0 ? 'Select one or more nodes to run them' : undefined}
            >
              <Waypoints className="w-4 h-4" />
              {selectedNodeIds.length <= 1 ? 'Run Selected' : `Run ${selectedNodeIds.length} Selected`}
            </button>

            <button
              onClick={() => setPublishOpen(true)}
              className="px-4 py-2 rounded-lg font-medium shadow-md flex items-center gap-2 transition-colors bg-pink-600 hover:bg-pink-500 text-white"
              title="Publish this workflow as an app in the sidebar"
            >
              <Rocket className="w-4 h-4" />
              Publish
            </button>
          </div>
          <input
            ref={fileInputRef}
            type="file"
            accept="application/json,.json"
            className="hidden"
            onChange={handleImportFile}
          />
        </Panel>

        {/* Floating Bottom Center — Add Node Toolbar */}
        <Panel position="bottom-center" className="mb-6">
          <div className="bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 p-2 rounded-full shadow-lg flex items-center justify-center relative">
            <button className="peer bg-purple-600 hover:bg-purple-700 text-white rounded-full p-3 transition-colors flex items-center justify-center shadow-md relative z-20">
              <Plus className="w-6 h-6" />
            </button>

            <div className="absolute bottom-full mb-2 opacity-0 invisible peer-hover:opacity-100 peer-hover:visible hover:opacity-100 hover:visible transition-all duration-200 bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-xl shadow-xl w-48 overflow-hidden z-10">
              <div className="p-2 border-b border-zinc-100 dark:border-zinc-800 text-[10px] font-semibold text-zinc-400 uppercase tracking-wider">
                Add Node
              </div>
              <div className="px-3 pt-2 text-[10px] uppercase tracking-wider text-zinc-400">Others</div>
              <div className="p-1 space-y-1">
                <button
                  onClick={() =>
                    useWorkflowStore.getState().addNode({
                      id: crypto.randomUUID(),
                      type: 'groqNode',
                      position: { x: 400, y: 100 },
                      data: {},
                    })
                  }
                  className="w-full text-left px-3 py-2 text-sm hover:bg-orange-50 dark:hover:bg-orange-900/20 hover:text-orange-700 rounded-md transition-colors"
                >
                  <span className="flex items-center gap-2">Groq Llama 3</span>
                </button>
                <button
                  onClick={() =>
                    useWorkflowStore.getState().addNode({
                      id: crypto.randomUUID(),
                      type: 'cropImageNode',
                      position: { x: 400, y: 400 },
                      data: {},
                    })
                  }
                  className="w-full text-left px-3 py-2 text-sm hover:bg-pink-50 dark:hover:bg-pink-900/20 hover:text-pink-700 rounded-md transition-colors"
                >
                  <span className="flex items-center gap-2">Crop Image</span>
                </button>
                <button
                  onClick={() =>
                    useWorkflowStore.getState().addNode({
                      id: crypto.randomUUID(),
                      type: 'aiStructuredNode',
                      position: { x: 400, y: 250 },
                      data: { instruction: '', fields: [{ id: crypto.randomUUID(), name: 'summary', type: 'text', description: '' }] },
                    })
                  }
                  className="w-full text-left px-3 py-2 text-sm hover:bg-fuchsia-50 dark:hover:bg-fuchsia-900/20 hover:text-fuchsia-700 rounded-md transition-colors"
                >
                  <span className="flex items-center gap-2">AI Structured Output</span>
                </button>
                <button
                  onClick={() =>
                    useWorkflowStore.getState().addNode({
                      id: crypto.randomUUID(),
                      type: 'templateNode',
                      position: { x: 400, y: 550 },
                      data: { template: '' },
                    })
                  }
                  className="w-full text-left px-3 py-2 text-sm hover:bg-sky-50 dark:hover:bg-sky-900/20 hover:text-sky-700 rounded-md transition-colors"
                >
                  <span className="flex items-center gap-2">Template</span>
                </button>
                {PLATFORM_NODES.map((item, index) => (
                  <button
                    key={item.type}
                    onClick={() =>
                      useWorkflowStore.getState().addNode({
                        id: crypto.randomUUID(),
                        type: item.type,
                        position: { x: 700, y: 100 + index * 120 },
                        data: item.data(),
                      })
                    }
                    className="w-full text-left px-3 py-2 text-sm hover:bg-purple-50 dark:hover:bg-purple-900/20 hover:text-purple-700 rounded-md transition-colors"
                  >
                    <span className="flex items-center gap-2">{item.label}</span>
                  </button>
                ))}
              </div>
            </div>
          </div>
        </Panel>
      </ReactFlow>
      {publishOpen && (
        <PublishDialog
          workflowId={workflowId}
          nodes={nodes}
          edges={edges}
          onClose={() => setPublishOpen(false)}
        />
      )}
    </div>
  );
}

export default function CanvasWrapper({
  workflowId,
  initialNodes,
  initialEdges,
}: FlowCanvasProps) {
  return (
    <ReactFlowProvider>
      <FlowCanvas
        workflowId={workflowId}
        initialNodes={initialNodes}
        initialEdges={initialEdges}
      />
    </ReactFlowProvider>
  );
}
