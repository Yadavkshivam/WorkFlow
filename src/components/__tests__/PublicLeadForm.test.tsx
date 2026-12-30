import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { PublicLeadForm } from '@/components/leads/PublicLeadForm';

const fetchMock = jest.fn();

async function fillRequired() {
  await userEvent.type(screen.getByLabelText('Your name'), 'Ada Lovelace');
  await userEvent.type(screen.getByLabelText('Email'), 'ada@example.test');
}

describe('PublicLeadForm', () => {
  beforeEach(() => {
    fetchMock.mockReset();
    global.fetch = fetchMock as unknown as typeof fetch;
  });

  it('marks name and email as required and email as an email field', () => {
    render(<PublicLeadForm publicId="pub-1" />);

    expect(screen.getByLabelText('Your name')).toBeRequired();
    expect(screen.getByLabelText('Email')).toBeRequired();
    expect(screen.getByLabelText('Email')).toHaveAttribute('type', 'email');
    expect(screen.getByLabelText('Company')).not.toBeRequired();
  });

  it('does not submit while required fields are empty', async () => {
    render(<PublicLeadForm publicId="pub-1" />);

    await userEvent.click(screen.getByRole('button', { name: 'Send' }));

    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('posts all fields to the public form endpoint and thanks the visitor', async () => {
    fetchMock.mockResolvedValue({ ok: true, json: async () => ({}) });
    render(<PublicLeadForm publicId="pub-1" />);

    await fillRequired();
    await userEvent.type(screen.getByLabelText('Company'), 'Analytical Engines');
    await userEvent.type(screen.getByLabelText('Phone'), '555-0100');
    await userEvent.type(screen.getByLabelText('Message'), 'Need a quote');
    await userEvent.click(screen.getByRole('button', { name: 'Send' }));

    expect(await screen.findByText(/we have your details/)).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('/api/public/forms/pub-1');
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body)).toEqual({
      name: 'Ada Lovelace',
      email: 'ada@example.test',
      company: 'Analytical Engines',
      phone: '555-0100',
      message: 'Need a quote',
      website: '',
    });
    expect(screen.queryByRole('button', { name: 'Send' })).not.toBeInTheDocument();
  });

  it('shows "Sending…" and disables the button while the request is in flight', async () => {
    let finish: (value: unknown) => void = () => {};
    fetchMock.mockReturnValue(new Promise((resolve) => (finish = resolve)));
    render(<PublicLeadForm publicId="pub-1" />);

    await fillRequired();
    await userEvent.click(screen.getByRole('button', { name: 'Send' }));

    expect(screen.getByRole('button', { name: 'Sending…' })).toBeDisabled();
    finish({ ok: true, json: async () => ({}) });
    expect(await screen.findByText(/we have your details/)).toBeInTheDocument();
  });

  it('shows the server error and keeps the values so the visitor can retry', async () => {
    fetchMock.mockResolvedValue({ ok: false, json: async () => ({ error: 'Too many submissions.' }) });
    render(<PublicLeadForm publicId="pub-1" />);

    await fillRequired();
    await userEvent.click(screen.getByRole('button', { name: 'Send' }));

    expect(await screen.findByText('Too many submissions.')).toBeInTheDocument();
    expect(screen.getByLabelText('Your name')).toHaveValue('Ada Lovelace');
    expect(screen.getByRole('button', { name: 'Send' })).toBeEnabled();
  });

  it('falls back to a generic message when the error body is not JSON', async () => {
    fetchMock.mockResolvedValue({ ok: false, json: async () => { throw new Error('html'); } });
    render(<PublicLeadForm publicId="pub-1" />);

    await fillRequired();
    await userEvent.click(screen.getByRole('button', { name: 'Send' }));

    expect(await screen.findByText('Something went wrong. Please try again.')).toBeInTheDocument();
  });

  it('shows a connection message when the request fails', async () => {
    fetchMock.mockRejectedValue(new TypeError('Failed to fetch'));
    render(<PublicLeadForm publicId="pub-1" />);

    await fillRequired();
    await userEvent.click(screen.getByRole('button', { name: 'Send' }));

    expect(await screen.findByText(/Could not send\. Check your connection/)).toBeInTheDocument();
  });

  it('hides the honeypot from people but sends whatever a bot typed into it', async () => {
    fetchMock.mockResolvedValue({ ok: true, json: async () => ({}) });
    render(<PublicLeadForm publicId="pub-1" />);

    // Not in the accessibility tree and not reachable with Tab.
    expect(screen.queryByRole('textbox', { name: /website/i })).not.toBeInTheDocument();
    const honeypot = screen.getByLabelText('Website', { selector: 'input' });
    expect(honeypot).toHaveAttribute('tabindex', '-1');
    expect(honeypot).toHaveAttribute('autocomplete', 'off');

    await fillRequired();
    await userEvent.type(honeypot, 'http://spam.test');
    await userEvent.click(screen.getByRole('button', { name: 'Send' }));

    await screen.findByText(/we have your details/);
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).website).toBe('http://spam.test');
  });
});
