'use client';

import { CheckCircle, Download, Loader2, Play, Rocket, RotateCcw, RotateCw, Save, Sparkles, Trash2, Upload, Waypoints } from 'lucide-react';

const toolbarButton = 'h-9 px-3 rounded-lg font-medium shadow-md flex items-center gap-2 whitespace-nowrap transition-colors border';
const toolbarIdle = 'bg-white border-zinc-200 text-zinc-700 dark:bg-zinc-900 dark:border-zinc-700 dark:text-zinc-300';
const iconButton =
  'h-9 w-9 flex items-center justify-center text-zinc-600 transition-colors hover:bg-zinc-100 hover:text-purple-700 disabled:cursor-not-allowed disabled:text-zinc-300 disabled:hover:bg-transparent dark:text-zinc-300 dark:hover:bg-zinc-800 dark:hover:text-purple-300 dark:disabled:text-zinc-600';

export type CanvasToolbarProps = {
  assistantOpen: boolean;
  onToggleAssistant: () => void;
  isSaving: boolean;
  savedOk: boolean;
  unsaved?: boolean;
  onSave: () => void;
  onExport: () => void;
  onImport: () => void;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  canDelete: boolean;
  onDelete: () => void;
  isExecuting: boolean;
  selectedCount: number;
  onRunSelected: () => void;
  onRun: () => void;
  onPublish: () => void;
};

// Secondary actions are icon-only (with tooltips) so the bar stays on one line
// and never runs under the workflow title.
export function CanvasToolbar(props: CanvasToolbarProps) {
  const { assistantOpen, isSaving, savedOk, isExecuting, selectedCount } = props;
  const runSelectedDisabled = isExecuting || selectedCount === 0;

  return (
    <div className="flex flex-wrap items-center justify-end gap-2 text-sm">
      <button
        onClick={props.onToggleAssistant}
        aria-pressed={assistantOpen}
        className={`${toolbarButton} ${
          assistantOpen
            ? 'bg-pink-50 border-pink-300 text-pink-700 dark:bg-pink-500/15 dark:border-pink-500/40 dark:text-pink-300'
            : `${toolbarIdle} hover:border-pink-400 hover:text-pink-700 dark:hover:border-pink-500 dark:hover:text-pink-300`
        }`}
        title="Describe a workflow or a change in plain language"
      >
        <Sparkles className="w-4 h-4" />
        AI Assistant
      </button>

      <div className="flex items-center rounded-lg border border-zinc-200 bg-white shadow-md dark:border-zinc-700 dark:bg-zinc-900">
        <button
          disabled={isSaving}
          onClick={props.onSave}
          className={`${iconButton} relative rounded-l-lg ${savedOk ? 'text-emerald-600 dark:text-emerald-400' : ''}`}
          title={isSaving ? 'Saving…' : props.unsaved ? 'Not saved yet' : savedOk ? 'Saved' : 'Save layout'}
          aria-label="Save layout"
        >
          {isSaving ? <Loader2 className="w-4 h-4 animate-spin" /> : savedOk ? <CheckCircle className="w-4 h-4" /> : <Save className="w-4 h-4" />}
          {props.unsaved && !isSaving && <span className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full bg-amber-500" />}
        </button>
        <button onClick={props.onExport} className={iconButton} title="Export JSON" aria-label="Export JSON">
          <Download className="w-4 h-4" />
        </button>
        <button onClick={props.onImport} className={iconButton} title="Import JSON" aria-label="Import JSON">
          <Upload className="w-4 h-4" />
        </button>
        <span className="mx-0.5 h-5 w-px bg-zinc-200 dark:bg-zinc-700" />
        <button disabled={!props.canUndo} onClick={props.onUndo} className={iconButton} title="Undo (⌘Z)" aria-label="Undo">
          <RotateCcw className="w-4 h-4" />
        </button>
        <button disabled={!props.canRedo} onClick={props.onRedo} className={iconButton} title="Redo (⇧⌘Z)" aria-label="Redo">
          <RotateCw className="w-4 h-4" />
        </button>
        <button
          disabled={!props.canDelete}
          onClick={props.onDelete}
          className={`${iconButton} rounded-r-lg hover:!text-red-600`}
          title="Delete selected (Delete key)"
          aria-label="Delete selected"
        >
          <Trash2 className="w-4 h-4" />
        </button>
      </div>

      <button
        disabled={runSelectedDisabled}
        onClick={props.onRunSelected}
        className={`${toolbarButton} ${
          runSelectedDisabled
            ? 'bg-zinc-100 border-zinc-200 text-zinc-400 cursor-not-allowed dark:bg-zinc-800 dark:border-zinc-700 dark:text-zinc-500'
            : `${toolbarIdle} hover:border-purple-400 hover:text-purple-700 dark:hover:border-purple-600`
        }`}
        title={selectedCount === 0 ? 'Select one or more nodes to run them' : 'Run only the selected nodes'}
      >
        <Waypoints className="w-4 h-4" />
        {selectedCount <= 1 ? 'Run selected' : `Run ${selectedCount}`}
      </button>

      <button
        disabled={isExecuting}
        onClick={props.onRun}
        className={`${toolbarButton} border-transparent ${
          isExecuting ? 'bg-zinc-400 cursor-not-allowed text-white' : 'bg-gradient-to-r from-purple-600 to-indigo-600 hover:from-purple-700 hover:to-indigo-700 text-white'
        }`}
      >
        {isExecuting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Play className="w-4 h-4" />}
        {isExecuting ? 'Running…' : 'Run'}
      </button>

      <button
        onClick={props.onPublish}
        className={`${toolbarButton} border-transparent bg-pink-600 hover:bg-pink-500 text-white`}
        title="Publish this workflow as an app in the sidebar"
      >
        <Rocket className="w-4 h-4" />
        Publish
      </button>
    </div>
  );
}
