import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ReactFlowProvider } from '@xyflow/react';
import { preparePicture } from '../../../../../../chrome-extension/picture.js';
import { useWorkflowStore } from '@/store/workflowStore';
import { RequestInputsNode } from '../nodes/RequestInputsNode';

jest.mock('../../../../../../chrome-extension/picture.js', () => ({ preparePicture: jest.fn() }));

function Shown() {
  return <RequestInputsNode id="form" data={useWorkflowStore((state) => state.nodes[0].data)} />;
}
const value = (index: number) => (useWorkflowStore.getState().nodes[0].data.fields as { value: string }[])[index].value;

// A phone photo went to the server as it was: 4 to 8 MB, which nothing takes (R-2).
it('makes test photos smaller, and refuses what is too big, like the published form', async () => {
  const user = userEvent.setup();
  useWorkflowStore.getState().initializeWorkflow([{ id: 'form', type: 'requestInputs', position: { x: 0, y: 0 }, data: { fields: [{ id: 'p', name: 'photo', type: 'image_field', value: '' }, { id: 'd', name: 'doc', type: 'file', value: 'before' }] } }], []);
  render(<ReactFlowProvider><Shown /></ReactFlowProvider>);

  jest.mocked(preparePicture).mockResolvedValueOnce(new File(['small'], 'p.jpg', { type: 'image/jpeg' }));
  await user.upload(screen.getByLabelText('Test file for photo'), new File(['huge'], 'p.png', { type: 'image/png' }));
  await waitFor(() => expect(value(0)).toBe(`data:image/jpeg;base64,${Buffer.from('small').toString('base64')}`));

  const pdf = new File(['x'], 'd.pdf', { type: 'application/pdf' });
  Object.defineProperty(pdf, 'size', { value: 3 * 1024 * 1024 + 1 });
  await user.upload(screen.getByLabelText('Test file for doc'), pdf);
  expect(await screen.findByRole('alert')).toHaveTextContent('The file must be 3 MB or smaller.');
  expect(value(1)).toBe('before');
});
