import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { CanvasToolbar, type CanvasToolbarProps } from '../CanvasToolbar';

function setup(overrides: Partial<CanvasToolbarProps> = {}) {
  const props: CanvasToolbarProps = {
    assistantOpen: false,
    onToggleAssistant: jest.fn(),
    isSaving: false,
    savedOk: false,
    onSave: jest.fn(),
    onExport: jest.fn(),
    onImport: jest.fn(),
    canUndo: true,
    canRedo: true,
    onUndo: jest.fn(),
    onRedo: jest.fn(),
    canDelete: true,
    onDelete: jest.fn(),
    isExecuting: false,
    selectedCount: 1,
    onRunSelected: jest.fn(),
    onRun: jest.fn(),
    onPublish: jest.fn(),
    ...overrides,
  };
  render(<CanvasToolbar {...props} />);
  return props;
}

describe('CanvasToolbar', () => {
  it.each([
    ['AI Assistant', 'onToggleAssistant'],
    ['Save layout', 'onSave'],
    ['Export JSON', 'onExport'],
    ['Import JSON', 'onImport'],
    ['Undo', 'onUndo'],
    ['Redo', 'onRedo'],
    ['Delete selected', 'onDelete'],
    ['Run selected', 'onRunSelected'],
    ['Run', 'onRun'],
    ['Publish', 'onPublish'],
  ] as const)('"%s" calls %s', async (name, handler) => {
    const props = setup();

    await userEvent.click(screen.getByRole('button', { name }));

    expect(props[handler]).toHaveBeenCalledTimes(1);
  });

  it('shows whether the assistant is open', () => {
    setup({ assistantOpen: true });
    expect(screen.getByRole('button', { name: 'AI Assistant' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('disables undo, redo and delete when there is nothing to act on', async () => {
    const props = setup({ canUndo: false, canRedo: false, canDelete: false });

    for (const name of ['Undo', 'Redo', 'Delete selected']) {
      expect(screen.getByRole('button', { name })).toBeDisabled();
    }
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect(props.onUndo).not.toHaveBeenCalled();
  });

  it('disables save while saving and reports the save state in the tooltip', () => {
    setup({ isSaving: true });
    expect(screen.getByRole('button', { name: 'Save layout' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Save layout' })).toHaveAttribute('title', 'Saving…');
  });

  it('shows "Saved" after a successful save', () => {
    setup({ savedOk: true });
    expect(screen.getByRole('button', { name: 'Save layout' })).toHaveAttribute('title', 'Saved');
  });

  it('labels the run-selected button with the selection size', () => {
    setup({ selectedCount: 3 });
    expect(screen.getByRole('button', { name: 'Run 3' })).toHaveAttribute('title', 'Run only the selected nodes');
    expect(screen.queryByRole('button', { name: 'Run selected' })).not.toBeInTheDocument();
  });

  it('disables run-selected when nothing is selected', () => {
    setup({ selectedCount: 0 });
    const button = screen.getByRole('button', { name: 'Run selected' });
    expect(button).toBeDisabled();
    expect(button).toHaveAttribute('title', 'Select one or more nodes to run them');
  });

  it('disables both run buttons while a run is in progress', async () => {
    const props = setup({ isExecuting: true, selectedCount: 2 });

    expect(screen.getByRole('button', { name: 'Running…' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Run 2' })).toBeDisabled();
    await userEvent.click(screen.getByRole('button', { name: 'Running…' }));
    expect(props.onRun).not.toHaveBeenCalled();
    // Publishing stays available.
    expect(screen.getByRole('button', { name: 'Publish' })).toBeEnabled();
  });
});
