import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ApprovalPanel, type ApprovalState } from '@/components/invoices/ApprovalPanel';
import { approveInvoiceAction, rejectInvoiceAction, reopenInvoiceAction } from '@/actions/invoices';

const refresh = jest.fn();
jest.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }));
jest.mock('@/actions/invoices', () => ({
  approveInvoiceAction: jest.fn(),
  rejectInvoiceAction: jest.fn(),
  reopenInvoiceAction: jest.fn(),
}));

const approve = approveInvoiceAction as jest.Mock;
const reject = rejectInvoiceAction as jest.Mock;
const reopen = reopenInvoiceAction as jest.Mock;

function makeState(overrides: Partial<ApprovalState> = {}): ApprovalState {
  return {
    status: 'NEEDS_REVIEW',
    version: 4,
    errors: 0,
    approvedAt: null,
    approvedBy: null,
    approvalOverride: false,
    approvalNote: null,
    rejectedAt: null,
    rejectedBy: null,
    rejectionReason: null,
    exportedAt: null,
    ...overrides,
  };
}

function renderPanel(state: Partial<ApprovalState> = {}, { canOperate = true, isAdmin = false } = {}) {
  return render(<ApprovalPanel invoiceId="inv-1" state={makeState(state)} canOperate={canOperate} isAdmin={isAdmin} />);
}

describe('ApprovalPanel', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    approve.mockResolvedValue({ ok: true });
    reject.mockResolvedValue({ ok: true });
    reopen.mockResolvedValue({ ok: true });
  });

  it('approves a clean invoice with its current version and refreshes', async () => {
    renderPanel();

    await userEvent.click(screen.getByRole('button', { name: 'Approve' }));

    expect(approve).toHaveBeenCalledWith('inv-1', { version: 4 });
    expect(refresh).toHaveBeenCalled();
  });

  it('shows "Approving…" and disables the buttons while the action runs', async () => {
    let finish: (value: { ok: boolean }) => void = () => {};
    approve.mockReturnValue(new Promise((resolve) => (finish = resolve)));
    renderPanel();

    await userEvent.click(screen.getByRole('button', { name: 'Approve' }));

    expect(screen.getByRole('button', { name: 'Approving…' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Reject…' })).toBeDisabled();
    finish({ ok: true });
    expect(await screen.findByRole('button', { name: 'Approve' })).toBeEnabled();
  });

  it('shows the error returned by the action', async () => {
    approve.mockResolvedValue({ ok: false, error: 'Invoice changed, reload.' });
    renderPanel();

    await userEvent.click(screen.getByRole('button', { name: 'Approve' }));

    expect(await screen.findByText('Invoice changed, reload.')).toBeInTheDocument();
    expect(refresh).not.toHaveBeenCalled();
  });

  it('rejects with a reason of at least 3 characters', async () => {
    renderPanel();

    await userEvent.click(screen.getByRole('button', { name: 'Reject…' }));
    const submit = screen.getByRole('button', { name: 'Reject invoice' });
    expect(submit).toBeDisabled();

    await userEvent.type(screen.getByRole('textbox'), 'ab');
    expect(submit).toBeDisabled();
    await userEvent.type(screen.getByRole('textbox'), 'c');
    expect(submit).toBeEnabled();

    await userEvent.click(submit);
    expect(reject).toHaveBeenCalledWith('inv-1', { version: 4, reason: 'abc' });
    // Back to the idle buttons after success.
    expect(await screen.findByRole('button', { name: 'Approve' })).toBeInTheDocument();
  });

  it('cancel returns to the decision buttons without calling anything', async () => {
    renderPanel();

    await userEvent.click(screen.getByRole('button', { name: 'Reject…' }));
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));

    expect(screen.getByRole('button', { name: 'Approve' })).toBeInTheDocument();
    expect(reject).not.toHaveBeenCalled();
  });

  it('lets an admin approve an invoice with open errors using an override note', async () => {
    renderPanel({ errors: 2 }, { isAdmin: true });

    expect(screen.getByText(/2 open errors must be fixed before approval, or approve with an override note\./)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Approve' })).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Approve with override…' }));
    await userEvent.type(screen.getByPlaceholderText(/Why approve despite the errors/), 'Vendor confirmed by phone');
    await userEvent.click(screen.getByRole('button', { name: 'Approve with override' }));

    expect(approve).toHaveBeenCalledWith('inv-1', { version: 4, override: true, note: 'Vendor confirmed by phone' });
  });

  it('does not offer approval or override to a non-admin when errors are open', () => {
    renderPanel({ errors: 1 }, { isAdmin: false });

    expect(screen.getByText(/1 open error must be fixed before approval\. An Admin can approve/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Approve/ })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Reject…' })).toBeInTheDocument();
  });

  it('only offers rejection for a FAILED invoice', () => {
    renderPanel({ status: 'FAILED' }, { isAdmin: true });

    expect(screen.queryByRole('button', { name: /^Approve/ })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Reject…' })).toBeInTheDocument();
  });

  it('renders nothing for users who cannot operate, or invoices not awaiting a decision', () => {
    const { container, rerender } = renderPanel({}, { canOperate: false });
    expect(container).toBeEmptyDOMElement();

    rerender(<ApprovalPanel invoiceId="inv-1" state={makeState({ status: 'PROCESSING' })} canOperate isAdmin />);
    expect(container).toBeEmptyDOMElement();
  });

  it('shows who approved it, with override and note, and lets an admin reopen', async () => {
    renderPanel(
      { status: 'APPROVED', approvedBy: 'ana@acme.test', approvedAt: '2026-03-04T10:00:00Z', approvalOverride: true, approvalNote: 'Checked' },
      { isAdmin: true }
    );

    expect(screen.getByText(/Approved with override by/)).toHaveTextContent('ana@acme.test on Mar 4, 2026');
    // The moment itself is kept, so the day is that of the person looking (BUG-25).
    expect(screen.getByText('Mar 4, 2026')).toHaveAttribute('datetime', '2026-03-04T10:00:00.000Z');
    expect(screen.getByText('Note: Checked')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Reopen for review' }));
    expect(reopen).toHaveBeenCalledWith('inv-1', 4);
  });

  it('hides reopen from non-admins and on exported invoices', () => {
    const { rerender } = renderPanel({ status: 'APPROVED', approvedBy: 'a', approvedAt: '2026-03-04' }, { isAdmin: false });
    expect(screen.queryByRole('button', { name: 'Reopen for review' })).not.toBeInTheDocument();

    rerender(
      <ApprovalPanel
        invoiceId="inv-1"
        state={makeState({ status: 'EXPORTED', approvedBy: 'a', approvedAt: '2026-03-04', exportedAt: '2026-03-05T12:00:00Z' })}
        canOperate
        isAdmin
      />
    );
    expect(screen.getByText(/^Exported on/)).toHaveTextContent('Exported on Mar 5, 2026.');
    expect(screen.queryByRole('button', { name: 'Reopen for review' })).not.toBeInTheDocument();
  });

  it('shows the rejection reason and lets only an admin reopen', async () => {
    const rejected = { status: 'REJECTED', rejectedBy: 'bo@acme.test', rejectedAt: '2026-02-01T00:00:00Z', rejectionReason: 'Wrong vendor' };
    const { rerender } = renderPanel(rejected, { isAdmin: false });

    expect(screen.getByText('Reason: Wrong vendor')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Reopen for review' })).not.toBeInTheDocument();

    rerender(<ApprovalPanel invoiceId="inv-1" state={makeState(rejected)} canOperate isAdmin />);
    reopen.mockResolvedValue({ ok: false });
    await userEvent.click(screen.getByRole('button', { name: 'Reopen for review' }));
    expect(await screen.findByText('Something went wrong.')).toBeInTheDocument();
  });
});
