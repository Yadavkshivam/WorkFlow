import { render, screen } from '@testing-library/react';
import { DuplicateDecision } from '@/components/invoices/InvoiceActions';

jest.mock('next/navigation', () => ({ useRouter: () => ({ refresh: jest.fn() }) }));
jest.mock('@/actions/invoices', () => ({ reprocessInvoiceAction: jest.fn(), resolveDuplicateAction: jest.fn() }));

const buttons = (props: { resolution: string; canEdit: boolean; canClear: boolean }) => {
  const { unmount } = render(<DuplicateDecision flagId="f1" {...props} />);
  const names = screen.queryAllByRole('button').map((button) => button.textContent);
  unmount();
  return names;
};

describe('DuplicateDecision', () => {
  it('offers each role only what the server lets it do', () => {
    const admin = { canEdit: true, canClear: true };
    const operator = { canEdit: true, canClear: false };
    expect(buttons({ resolution: 'OPEN', ...admin })).toEqual(['Not a duplicate', 'Confirm duplicate']);
    expect(buttons({ resolution: 'OPEN', ...operator })).toEqual(['Confirm duplicate']);
    expect(buttons({ resolution: 'CONFIRMED', ...admin })).toEqual(['Undo decision']);
    expect(buttons({ resolution: 'CONFIRMED', ...operator })).toEqual([]);
    expect(buttons({ resolution: 'NOT_DUPLICATE', ...operator })).toEqual(['Undo decision']);
    expect(buttons({ resolution: 'OPEN', canEdit: false, canClear: false })).toEqual([]);
  });

  it('tells others who can clear it', () => {
    render(<DuplicateDecision flagId="f1" resolution="OPEN" canEdit canClear={false} />);
    expect(screen.getByText(/An Admin can clear it/)).toBeInTheDocument();
  });
});
