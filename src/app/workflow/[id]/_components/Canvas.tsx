'use client';

import { useEffect, useRef, useState } from 'react';
import { ReactFlow, MiniMap, Controls, Background, Panel, ReactFlowProvider, ConnectionLineType, type Edge, type Node } from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { useWorkflowStore } from '@/store/workflowStore';
import { updateWorkflow } from '@/actions/workflow';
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

interface FlowCanvasProps {
  workflowId: string;
  workflowName?: string;
  initialNodes: Node[];
  initialEdges: Edge[];
}

function FlowCanvas({ workflowId, workflowName = '', initialNodes, initialEdges }: FlowCanvasProps) {
  const {
    nodes, edges, past, future,
    onNodesChange, onEdgesChange, onConnect,
    initializeWorkflow, setNodes, setEdges, resetToInitial,
    undo, redo, deleteSelection,
  } = useWorkflowStore();

  const [isSaving, setIsSaving] = useState(false);
  const [savedOk, setSavedOk] = useState(false);
  const [publishOpen, setPublishOpen] = useState(false);
  // The assistant opens by itself on a new, empty workflow.
  const [assistantOpen, setAssistantOpen] = useState(() => isEmptyCanvas(initialNodes ?? []));
  const didHydrateRef = useRef(false);
  const skipNextAutosaveRef = useRef(false);

  const flashSaved = (ms = 2000) => {
    setSavedOk(true);
    setTimeout(() => setSavedOk(false), ms);
  };

  // Hydrate the store with the saved layout on first mount.
  useEffect(() => {
    if (initialNodes && initialNodes.length > 0) {
      initializeWorkflow(initialNodes, initialEdges ?? []);
    } else {
      skipNextAutosaveRef.current = true;
      resetToInitial();
    }
    didHydrateRef.current = true;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const { isExecuting, activeRunId, runWorkflow } = useWorkflowRun({
    workflowId, nodes, edges, setNodes, setEdges, skipNextAutosaveRef, onSaved: () => flashSaved(),
  });
  useAutosave({
    workflowId, nodes, edges, hydratedRef: didHydrateRef, paused: Boolean(activeRunId) || isExecuting, skipNextRef: skipNextAutosaveRef, onSaved: () => flashSaved(1200),
  });
  useCanvasShortcuts({ undo, redo, deleteSelection });
  const { fileInputRef, exportJson, openFilePicker, importFile } = useWorkflowTransfer({ workflowId, nodes, edges, initializeWorkflow, onSaved: () => flashSaved(200) });

  const handleSave = async () => {
    try {
      setIsSaving(true);
      await updateWorkflow(workflowId, nodes, edges);
      flashSaved();
    } catch (error) {
      console.error(error);
      alert('Failed to save workflow.');
    } finally {
      setIsSaving(false);
    }
  };

  const selectedNodeIds = nodes.filter((node) => node.selected).map((node) => node.id);

  return (
    <div className="w-full h-full relative bg-zinc-50 dark:bg-zinc-950">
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
        <MiniMap className="max-lg:hidden !bottom-6 !right-6 border border-zinc-200 dark:border-zinc-800 rounded-lg shadow-sm" />
        <Controls className="!bottom-6 !left-6" showInteractive={false} />

        <Panel position="top-right" className="!mt-20 max-w-[calc(100%-2rem)] xl:!mt-4 xl:max-w-[calc(100%-22rem)]">
          <CanvasToolbar
            assistantOpen={assistantOpen}
            onToggleAssistant={() => setAssistantOpen((open) => !open)}
            isSaving={isSaving}
            savedOk={savedOk}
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
          />
          <input ref={fileInputRef} type="file" accept="application/json,.json" className="hidden" onChange={importFile} />
        </Panel>

        <Panel position="bottom-center" className="mb-6">
          <AddNodeMenu />
        </Panel>
      </ReactFlow>
      {assistantOpen && (
        <AssistantPanel workflowId={workflowId} workflowName={workflowName} disabled={isExecuting} onClose={() => setAssistantOpen(false)} />
      )}
      {publishOpen && <PublishDialog workflowId={workflowId} nodes={nodes} edges={edges} onClose={() => setPublishOpen(false)} />}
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
