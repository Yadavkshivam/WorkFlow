'use client';

import { useEffect, useRef, useState, type ComponentType } from 'react';
import { ReactFlow, MiniMap, Controls, Background, Panel, ReactFlowProvider, ConnectionLineType, useNodesInitialized, useReactFlow, type Edge, type Node, type NodeTypes } from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { useWorkflowStore } from '@/store/workflowStore';
import { isEmptyCanvas } from '@/modules/apps/assistant-spec';

import { RequestInputsNode } from './nodes/RequestInputsNode';
import { ResponseNode } from './nodes/ResponseNode';
import { GroqNode } from './nodes/GroqNode';
import { CropImageNode } from './nodes/CropImageNode';
import { TemplateNode } from './nodes/TemplateNode';
import { AiStructuredNode, ExtractNode } from './nodes/AiStructuredNode';
import { CalculateNode } from './nodes/CalculateNode';
import { ConditionNode } from './nodes/ConditionNode';
import { HttpNode } from './nodes/HttpNode';
import { HumanReviewNode } from './nodes/HumanReviewNode';
import { SaveRecordNode } from './nodes/SaveRecordNode';
import { CreateLeadNode } from './nodes/CreateLeadNode';
import { PublishDialog } from './PublishDialog';
import { AssistantPanel } from './AssistantPanel';
import { AddNodeMenu } from './canvas/AddNodeMenu';
import { CanvasToolbar } from './canvas/CanvasToolbar';
import { SaveNotice } from './canvas/SaveNotice';
import { useAutosave } from './canvas/useAutosave';
import { useCanvasShortcuts } from './canvas/useCanvasShortcuts';
import { useWorkflowRun } from './canvas/useWorkflowRun';
import { useWorkflowTransfer } from './canvas/useWorkflowTransfer';

const nodeTypes = {
  requestInputs: RequestInputsNode,
  responseNode: ResponseNode,
  groqNode: GroqNode,
  cropImageNode: CropImageNode,
  templateNode: TemplateNode,
  aiStructuredNode: AiStructuredNode,
  extractNode: ExtractNode,
  calculateNode: CalculateNode,
  conditionNode: ConditionNode,
  httpNode: HttpNode,
  humanReviewNode: HumanReviewNode,
  saveRecordNode: SaveRecordNode,
  createLeadNode: CreateLeadNode,
};

// For people who may only look: a disabled fieldset turns off everything in it.
const readOnlyNodeTypes: NodeTypes = Object.fromEntries(
  Object.entries(nodeTypes as Record<string, ComponentType<any>>).map(([type, Step]) => [
    type,
    function ReadOnlyStep(props: any) {
      return <fieldset disabled className="contents"><Step {...props} /></fieldset>;
    },
  ])
);

interface FlowCanvasProps {
  workflowId: string;
  workflowName?: string;
  initialNodes: Node[];
  initialEdges: Edge[];
  revision: string; // of these nodes and edges
  canEdit?: boolean; // Operators and up; others look at it
  activeRun?: string | null; // a run started here that is still going
}

function FlowCanvas({ workflowId, workflowName = '', initialNodes, initialEdges, revision, canEdit = true, activeRun }: FlowCanvasProps) {
  const {
    nodes, edges, past, future,
    onNodesChange, onEdgesChange, onConnect,
    initializeWorkflow, replaceGraph, resetToInitial,
    undo, redo, deleteSelection,
  } = useWorkflowStore();

  const [savedOk, setSavedOk] = useState(false);
  const [publishOpen, setPublishOpen] = useState(false);
  // The assistant opens by itself on a new, empty workflow.
  const [assistantOpen, setAssistantOpen] = useState(() => canEdit && isEmptyCanvas(initialNodes ?? []));
  const [ready, setReady] = useState(false);

  const flashSaved = (ms = 2000) => {
    setSavedOk(true);
    setTimeout(() => setSavedOk(false), ms);
  };

  // Hydrate the store with the saved layout on first mount.
  useEffect(() => {
    if (initialNodes && initialNodes.length > 0) {
      initializeWorkflow(initialNodes, initialEdges ?? []);
    } else {
      resetToInitial();
    }
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setReady(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Shows the whole workflow once every step has its size. React Flow's own
  // `fitView` runs when the first step has one, and shows only that step.
  const { fitView } = useReactFlow();
  const measured = useNodesInitialized();
  const fitted = useRef(false);
  useEffect(() => {
    if (!ready || !measured || fitted.current) return;
    fitted.current = true;
    void fitView({ padding: 0.1, maxZoom: 1 });
  }, [ready, measured, fitView]);

  const { isExecuting, notice, runWorkflow } = useWorkflowRun({ workflowId, activeRun, ready });
  const { status, save, saveRevision, keepMine, loadTheirs } = useAutosave({
    workflowId, revision, nodes, edges, ready: ready && canEdit, restore: (graph) => initializeWorkflow(graph.nodes, graph.edges), onSaved: () => flashSaved(1200),
  });
  useCanvasShortcuts({ enabled: canEdit, undo, redo, deleteSelection });
  const { fileInputRef, exportJson, openFilePicker, importFile } = useWorkflowTransfer({ workflowId, nodes, edges, replaceGraph });

  const handleSave = async () => {
    if (await save()) flashSaved();
  };

  const selectedNodeIds = nodes.filter((node) => node.selected).map((node) => node.id);

  // Not before this workflow is in the store: it still holds the one opened before.
  if (!ready) return <div className="h-full w-full bg-zinc-50 dark:bg-zinc-950" />;

  return (
    <div className="w-full h-full relative bg-zinc-50 dark:bg-zinc-950">
      <ReactFlow
        nodes={nodes}
        edges={edges}
        onNodesChange={onNodesChange}
        onEdgesChange={onEdgesChange}
        onConnect={onConnect}
        nodeTypes={canEdit ? nodeTypes : readOnlyNodeTypes}
        nodesDraggable={canEdit}
        nodesConnectable={canEdit}
        deleteKeyCode={null}
        connectionLineType={ConnectionLineType.SmoothStep}
        minZoom={0.1}
        proOptions={{ hideAttribution: true }}
      >
        <Background gap={16} size={1} color="#a1a1aa" />
        <MiniMap className="max-lg:hidden !bottom-6 !right-6 border border-zinc-200 dark:border-zinc-800 rounded-lg shadow-sm" />
        <Controls className="!bottom-6 !left-6" showInteractive={false} />

        <Panel position="top-right" className="!mt-20 max-w-[calc(100%-2rem)] xl:!mt-4 xl:max-w-[calc(100%-22rem)]">
          {!canEdit && (
            <p role="note" className="rounded-lg border border-zinc-200 bg-white px-3 py-2 text-sm text-zinc-700 shadow-md dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300">
              You can look at this workflow. Your role can&apos;t change or run it; ask an Admin for access.
            </p>
          )}
          {canEdit && <CanvasToolbar
            assistantOpen={assistantOpen}
            onToggleAssistant={() => setAssistantOpen((open) => !open)}
            isSaving={status.state === 'saving'}
            savedOk={savedOk}
            unsaved={status.state !== 'saved' && status.state !== 'saving'}
            onSave={handleSave}
            onExport={exportJson}
            onImport={openFilePicker}
            canUndo={past.length > 0}
            canRedo={future.length > 0}
            onUndo={undo}
            onRedo={redo}
            canDelete={nodes.some((node) => node.selected && node.deletable !== false) || edges.some((edge) => edge.selected)}
            onDelete={deleteSelection}
            isExecuting={isExecuting}
            selectedCount={selectedNodeIds.length}
            onRunSelected={() => runWorkflow(selectedNodeIds.length === 1 ? 'single' : 'partial', selectedNodeIds)}
            onRun={() => runWorkflow('full', selectedNodeIds)}
            onPublish={() => setPublishOpen(true)}
          />}
          <div className="mt-2 flex flex-col items-end gap-2">
            <SaveNotice status={status} onSave={handleSave} onKeepMine={keepMine} onLoadTheirs={loadTheirs} />
            {notice && <p role="alert" className="max-w-lg rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 shadow-lg dark:border-amber-500/40 dark:bg-amber-950 dark:text-amber-100">{notice}</p>}
          </div>
          <input ref={fileInputRef} type="file" accept="application/json,.json" className="hidden" onChange={importFile} />
        </Panel>

        {canEdit && (
          <Panel position="bottom-center" className="mb-6">
            <AddNodeMenu />
          </Panel>
        )}
      </ReactFlow>
      {assistantOpen && (
        <AssistantPanel workflowId={workflowId} workflowName={workflowName} disabled={isExecuting} onClose={() => setAssistantOpen(false)} />
      )}
      {publishOpen && <PublishDialog workflowId={workflowId} save={saveRevision} onClose={() => setPublishOpen(false)} />}
    </div>
  );
}

export default function CanvasWrapper(props: FlowCanvasProps) {
  return (
    <ReactFlowProvider>
      <FlowCanvas {...props} />
    </ReactFlowProvider>
  );
}
