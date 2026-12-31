import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ConnectTab } from '@/components/apps/ConnectTab';
import { loadTriggerSettings, saveTriggerSettings } from '@/actions/apps';
import type { PublishedField } from '@/modules/apps/fields';

jest.mock('next/navigation', () => ({ useParams: () => ({ slug: 'me' }) }));
jest.mock('@/actions/apps', () => ({ loadTriggerSettings: jest.fn(), saveTriggerSettings: jest.fn(), loadApiKeys: jest.fn(async () => ({ ok: true, data: [] })), addApiKey: jest.fn(), removeApiKey: jest.fn() }));

const fields = (): PublishedField[] => [
  { id: 'p', name: 'paragraph', label: 'Your paragraph', type: 'long_text', required: true },
  { id: 's', name: 'style', label: 'Style', type: 'text', required: true },
];
const settings = (extra: object = {}) => ({ ok: true, data: { apiEnabled: false, mcpEnabled: false, scheduleInterval: null, scheduleInputs: {}, nextScheduledAt: null, slug: 'rewriter', ...extra } }) as never;

it('keeps a schedule that could not be saved, with what is wrong at the field (BUG-10)', async () => {
  const user = userEvent.setup();
  jest.mocked(loadTriggerSettings).mockResolvedValue(settings());
  const tab = () => <ConnectTab appId="a" fields={fields()} canAdmin />;
  const { rerender } = render(tab());
  await user.selectOptions(await screen.findByRole('combobox'), 'daily');
  await user.type(screen.getByLabelText(/Your paragraph/), 'typed text');

  jest.mocked(saveTriggerSettings).mockResolvedValueOnce({ ok: false, fieldErrors: { style: 'This field is required.' } });
  await user.click(screen.getByRole('button', { name: 'Save schedule' }));
  rerender(tab()); // any refresh of the page hands over a new list of the same fields
  expect(await screen.findByRole('alert')).toHaveTextContent('This field is required.');
  expect(screen.getByRole('status')).toHaveTextContent('Not saved.');
  expect(screen.getByRole('combobox')).toHaveValue('daily');
  expect(screen.getByLabelText(/Your paragraph/)).toHaveValue('typed text');
  expect(loadTriggerSettings).toHaveBeenCalledTimes(1);

  // A lost connection keeps it too.
  await user.type(screen.getByLabelText(/Style/), 'Simple');
  jest.mocked(saveTriggerSettings).mockRejectedValueOnce(new TypeError('Failed to fetch'));
  await user.click(screen.getByRole('button', { name: 'Save schedule' }));
  expect(screen.getByRole('status')).toHaveTextContent('did not go through');
  expect(screen.getByRole('button', { name: 'Save schedule' })).toBeEnabled();

  const saved = { paragraph: 'typed text', style: 'Simple' };
  jest.mocked(saveTriggerSettings).mockResolvedValueOnce({ ok: true });
  jest.mocked(loadTriggerSettings).mockResolvedValue(settings({ scheduleInterval: 'daily', scheduleInputs: saved }));
  await user.click(screen.getByRole('button', { name: 'Save schedule' }));
  expect(await screen.findByText('Saved.')).toBeInTheDocument();
  expect(saveTriggerSettings).toHaveBeenLastCalledWith('a', expect.objectContaining({ scheduleInterval: 'daily', scheduleInputs: saved }));
  expect(screen.getByLabelText(/Style/)).toHaveValue('Simple');
});
