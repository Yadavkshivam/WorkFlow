import { createEvent, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { LeadBoard, type BoardLead } from '@/components/leads/LeadBoard';
import { createLeadAction, moveLeadStageAction } from '@/actions/leads';

const refresh = jest.fn();
jest.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }));
jest.mock('@/actions/leads', () => ({ createLeadAction: jest.fn(), moveLeadStageAction: jest.fn() }));

const moveLead = moveLeadStageAction as jest.Mock;
const createLead = createLeadAction as jest.Mock;

function lead(overrides: Partial<BoardLead> & Pick<BoardLead, 'id' | 'name'>): BoardLead {
  return {
    company: null,
    stage: 'NEW',
    label: null,
    score: null,
    qualificationStatus: 'DONE',
    nextFollowUpAt: null,
    ownerName: null,
    source: 'form',
    ...overrides,
  };
}

const LEADS: BoardLead[] = [
  lead({ id: 'l1', name: 'Ada', company: 'Engines Ltd', stage: 'NEW', label: 'HOT', score: 91 }),
  lead({ id: 'l2', name: 'Grace', stage: 'QUALIFIED', ownerName: 'Sam' }),
  lead({ id: 'l3', name: 'Linus', stage: 'NEW', qualificationStatus: 'PENDING' }),
];

const column = (label: string) => screen.getByRole('region', { name: `${label} stage` });

describe('LeadBoard', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    moveLead.mockResolvedValue({ ok: true });
  });

  it('renders one column per pipeline stage with each lead in its stage', () => {
    render(<LeadBoard slug="acme" leads={LEADS} canEdit />);

    for (const label of ['New', 'Contacted', 'Qualified', 'Proposal', 'Won', 'Lost']) {
      expect(column(label)).toBeInTheDocument();
    }
    const newColumn = within(column('New'));
    expect(newColumn.getByRole('heading')).toHaveTextContent('New 2');
    expect(newColumn.getByRole('link', { name: 'Ada' })).toHaveAttribute('href', '/w/acme/leads/l1');
    expect(newColumn.getByText('Engines Ltd')).toBeInTheDocument();
    expect(newColumn.getByText('HOT')).toBeInTheDocument();
    expect(newColumn.getByLabelText('Qualifying')).toBeInTheDocument();

    expect(within(column('Qualified')).getByRole('link', { name: 'Grace' })).toBeInTheDocument();
    expect(within(column('Qualified')).getByText(/Sam/)).toBeInTheDocument();
    expect(within(column('Won')).getByRole('heading')).toHaveTextContent('Won 0');
  });

  it('moves a lead with the stage picker, calls the action and refreshes', async () => {
    render(<LeadBoard slug="acme" leads={LEADS} canEdit />);

    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Move Ada' }), 'WON');

    expect(moveLead).toHaveBeenCalledWith('l1', 'WON');
    expect(within(column('Won')).getByRole('link', { name: 'Ada' })).toBeInTheDocument();
    expect(within(column('New')).queryByRole('link', { name: 'Ada' })).not.toBeInTheDocument();
    expect(refresh).toHaveBeenCalled();
  });

  it('puts the lead back and shows the error when the move fails', async () => {
    moveLead.mockResolvedValue({ ok: false, error: 'You cannot move this lead.' });
    render(<LeadBoard slug="acme" leads={LEADS} canEdit />);

    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Move Grace' }), 'LOST');

    expect(await screen.findByText('You cannot move this lead.')).toBeInTheDocument();
    expect(within(column('Qualified')).getByRole('link', { name: 'Grace' })).toBeInTheDocument();
    expect(within(column('Lost')).queryByRole('link', { name: 'Grace' })).not.toBeInTheDocument();
    expect(refresh).not.toHaveBeenCalled();
  });

  it('moves a lead dropped on another column', async () => {
    render(<LeadBoard slug="acme" leads={LEADS} canEdit />);
    const target = column('Proposal');

    const drop = createEvent.drop(target);
    Object.defineProperty(drop, 'dataTransfer', { value: { getData: (type: string) => (type === 'text/plain' ? 'l2' : '') } });
    fireEvent(target, drop);

    expect(moveLead).toHaveBeenCalledWith('l2', 'PROPOSAL');
    expect(await within(target).findByRole('link', { name: 'Grace' })).toBeInTheDocument();
  });

  it('is read-only without edit rights', () => {
    render(<LeadBoard slug="acme" leads={LEADS} canEdit={false} />);

    expect(screen.queryByRole('button', { name: /New lead/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Ada' }).closest('article')).toHaveAttribute('draggable', 'false');
  });

  it('replaces local state when new leads arrive from the server', () => {
    const { rerender } = render(<LeadBoard slug="acme" leads={LEADS} canEdit />);

    rerender(<LeadBoard slug="acme" leads={[lead({ id: 'l9', name: 'Margaret', stage: 'CONTACTED' })]} canEdit />);

    expect(within(column('Contacted')).getByRole('link', { name: 'Margaret' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Ada' })).not.toBeInTheDocument();
  });

  describe('new lead form', () => {
    it('requires a name, creates the lead and closes', async () => {
      createLead.mockResolvedValue({ ok: true, data: { created: true } });
      render(<LeadBoard slug="acme" leads={[]} canEdit />);

      await userEvent.click(screen.getByRole('button', { name: /New lead/ }));
      const add = screen.getByRole('button', { name: 'Add lead' });
      expect(add).toBeDisabled();

      await userEvent.type(screen.getByPlaceholderText('Name *'), 'Hedy');
      await userEvent.type(screen.getByPlaceholderText('Email'), 'hedy@example.test');
      await userEvent.click(add);

      expect(createLead).toHaveBeenCalledWith({ name: 'Hedy', email: 'hedy@example.test', company: '', phone: '', message: '' });
      expect(await screen.findByRole('button', { name: /New lead/ })).toBeInTheDocument();
      expect(refresh).toHaveBeenCalled();
    });

    it('tells the user when the email matched an existing lead', async () => {
      createLead.mockResolvedValue({ ok: true, data: { created: false } });
      render(<LeadBoard slug="acme" leads={[]} canEdit />);

      await userEvent.click(screen.getByRole('button', { name: /New lead/ }));
      await userEvent.type(screen.getByPlaceholderText('Name *'), 'Hedy');
      await userEvent.click(screen.getByRole('button', { name: 'Add lead' }));

      expect(await screen.findByText(/A lead with this email already exists/)).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Add lead' })).toBeInTheDocument();
    });

    it('shows the action error', async () => {
      createLead.mockResolvedValue({ ok: false, error: 'Lead limit reached.' });
      render(<LeadBoard slug="acme" leads={[]} canEdit />);

      await userEvent.click(screen.getByRole('button', { name: /New lead/ }));
      await userEvent.type(screen.getByPlaceholderText('Name *'), 'Hedy');
      await userEvent.click(screen.getByRole('button', { name: 'Add lead' }));

      expect(await screen.findByText('Lead limit reached.')).toBeInTheDocument();
    });

    it('cancel closes the form', async () => {
      render(<LeadBoard slug="acme" leads={[]} canEdit />);

      await userEvent.click(screen.getByRole('button', { name: /New lead/ }));
      await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));

      expect(screen.queryByRole('button', { name: 'Add lead' })).not.toBeInTheDocument();
      expect(createLead).not.toHaveBeenCalled();
    });
  });
});
