import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { BillingPanel, type BillingView } from '@/components/billing/BillingPanel';
import { openBillingPortalAction, startCheckoutAction } from '@/actions/billing';

jest.mock('@/actions/billing', () => ({ openBillingPortalAction: jest.fn(), startCheckoutAction: jest.fn() }));

const portal = openBillingPortalAction as jest.Mock;
const checkout = startCheckoutAction as jest.Mock;

function makeView(overrides: Partial<BillingView> = {}): BillingView {
  return {
    planName: 'Free',
    planStatus: null,
    renewsAt: null,
    hasSubscription: false,
    usage: [
      { label: 'Invoices', used: 3, limit: 10 },
      { label: 'Runs', used: 50, limit: 50 },
    ],
    seats: { used: 2, limit: 3 },
    plans: [
      { id: 'free', name: 'Free', price: 0, current: true },
      { id: 'pro', name: 'Pro', price: 29, current: false },
      { id: 'team', name: 'Team', price: 99, current: false },
    ],
    configured: true,
    canManage: true,
    notice: null,
    ...overrides,
  };
}

describe('BillingPanel', () => {
  beforeEach(() => jest.clearAllMocks());

  it('shows the current plan, status, renewal date and notice', () => {
    render(
      <BillingPanel view={makeView({ planName: 'Pro', planStatus: 'past_due', renewsAt: '2027-01-15T00:00:00Z', notice: 'Thanks for upgrading!' })} />
    );

    expect(screen.getByText('Pro plan')).toBeInTheDocument();
    expect(screen.getByText(/past due/)).toBeInTheDocument();
    expect(screen.getByText(/renews 2027-01-15/)).toBeInTheDocument();
    expect(screen.getByText(/Your last payment failed/)).toBeInTheDocument();
    expect(screen.getByText('Thanks for upgrading!')).toBeInTheDocument();
  });

  it('shows usage and seats against their limits', () => {
    render(<BillingPanel view={makeView()} />);

    expect(screen.getByText('Invoices this month')).toBeInTheDocument();
    expect(screen.getByText('3 / 10')).toBeInTheDocument();
    expect(screen.getByText('50 / 50')).toHaveClass('text-red-300');
    expect(screen.getByText('2 / 3')).not.toHaveClass('text-red-300');

    const bars = screen.getAllByRole('progressbar');
    expect(bars).toHaveLength(3);
    expect(bars[0]).toHaveAttribute('aria-valuenow', '3');
    expect(bars[0]).toHaveAttribute('aria-valuemax', '10');
  });

  it('offers an upgrade button for each paid plan when there is no subscription', async () => {
    checkout.mockResolvedValue({ ok: false, error: 'Stripe is unavailable.' });
    render(<BillingPanel view={makeView()} />);

    expect(screen.queryByRole('button', { name: /Upgrade to Free/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Manage billing' })).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Upgrade to Team · $99/mo' }));

    expect(checkout).toHaveBeenCalledWith('team');
    expect(await screen.findByText('Stripe is unavailable.')).toBeInTheDocument();
    // The message is shown first; the buttons come back when React ends the
    // transition, which can be a moment later.
    await waitFor(() => expect(screen.getByRole('button', { name: 'Upgrade to Pro · $29/mo' })).toBeEnabled());
  });

  it('opens the billing portal for an existing subscription', async () => {
    portal.mockResolvedValue({ ok: false });
    render(<BillingPanel view={makeView({ hasSubscription: true })} />);

    expect(screen.queryByRole('button', { name: /Upgrade/ })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Manage billing' }));

    expect(portal).toHaveBeenCalledTimes(1);
    expect(await screen.findByText('Something went wrong.')).toBeInTheDocument();
  });

  it('disables the buttons while the action is pending and shows no error on success', async () => {
    let finish: (value: unknown) => void = () => {};
    checkout.mockReturnValue(new Promise((resolve) => (finish = resolve)));
    render(<BillingPanel view={makeView()} />);

    await userEvent.click(screen.getByRole('button', { name: /Upgrade to Pro/ }));
    expect(screen.getByRole('button', { name: /Upgrade to Pro/ })).toBeDisabled();
    expect(screen.getByRole('button', { name: /Upgrade to Team/ })).toBeDisabled();

    // A successful result navigates to Stripe (jsdom does not implement navigation),
    // so the panel must not show an error.
    const consoleError = jest.spyOn(console, 'error').mockImplementation(() => {});
    finish({ ok: true, data: { url: 'https://checkout.stripe.test/s/1' } });
    await waitFor(() => expect(screen.getByRole('button', { name: /Upgrade to Pro/ })).toBeEnabled());
    expect(screen.queryByText('Something went wrong.')).not.toBeInTheDocument();
    expect(String(consoleError.mock.calls[0]?.[0])).toMatch(/Not implemented: navigation/);
    consoleError.mockRestore();
  });

  it('explains why plan buttons are missing', () => {
    const { rerender } = render(<BillingPanel view={makeView({ configured: false })} />);
    expect(screen.getByText(/Paid plans are not available yet/)).toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();

    rerender(<BillingPanel view={makeView({ canManage: false })} />);
    expect(screen.getByText('Only an Owner or Admin can change the plan.')).toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });
});
