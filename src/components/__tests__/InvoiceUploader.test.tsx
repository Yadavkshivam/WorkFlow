import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { InvoiceUploader } from '@/components/invoices/InvoiceUploader';

const refresh = jest.fn();
jest.mock('next/navigation', () => ({ useRouter: () => ({ refresh, push: jest.fn(), replace: jest.fn() }) }));

type FakeResponse = { ok: boolean; status: number; json: () => Promise<unknown> };
const reply = (body: unknown, status = 200): FakeResponse => ({ ok: status < 400, status, json: async () => body });

const fetchMock = jest.fn<Promise<FakeResponse>, [string, RequestInit?]>();

function pdf(name = 'invoice.pdf', size = 1024) {
  return new File(['x'.repeat(size)], name, { type: 'application/pdf' });
}

function fileInput(container: HTMLElement) {
  const input = container.querySelector('input[type="file"]');
  if (!input) throw new Error('file input not found');
  return input as HTMLInputElement;
}

// Routes the three requests the uploader makes: reserve slots, PUT bytes, register.
function routeFetch({
  slots,
  register,
  putStatus = 200,
}: {
  slots: unknown;
  register?: unknown;
  putStatus?: number;
}) {
  fetchMock.mockImplementation(async (url) => {
    if (url === '/api/invoices/uploads') return reply(slots);
    if (url === '/api/invoices') return reply(register);
    return reply({}, putStatus);
  });
}

const okSlot = (name: string, documentId: string) => ({
  name,
  ok: true,
  documentId,
  upload: { url: `https://storage.test/${documentId}`, method: 'PUT', headers: { 'Content-Type': 'application/pdf' } },
});

describe('InvoiceUploader', () => {
  beforeEach(() => {
    fetchMock.mockReset();
    refresh.mockReset();
    global.fetch = fetchMock as unknown as typeof fetch;
  });

  it('reserves a slot, uploads the bytes, registers the document and reports success', async () => {
    routeFetch({
      slots: { slots: [okSlot('invoice.pdf', 'doc-1')] },
      register: { results: [{ documentId: 'doc-1', status: 'queued', invoiceId: 'inv-1' }] },
    });
    const { container } = render(<InvoiceUploader slug="acme" />);
    const file = pdf();

    await userEvent.upload(fileInput(container), file);

    expect(await screen.findByText(/Uploaded, extracting fields/)).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(3);

    const [slotUrl, slotInit] = fetchMock.mock.calls[0];
    expect(slotUrl).toBe('/api/invoices/uploads');
    expect(JSON.parse(String(slotInit?.body))).toEqual({ files: [{ name: 'invoice.pdf', size: 1024, type: 'application/pdf' }] });

    const [putUrl, putInit] = fetchMock.mock.calls[1];
    expect(putUrl).toBe('https://storage.test/doc-1');
    expect(putInit).toMatchObject({ method: 'PUT', body: file, headers: { 'Content-Type': 'application/pdf' } });

    const [regUrl, regInit] = fetchMock.mock.calls[2];
    expect(regUrl).toBe('/api/invoices');
    expect(JSON.parse(String(regInit?.body))).toEqual({ documentIds: ['doc-1'] });

    expect(refresh).toHaveBeenCalledTimes(1);
    expect(fileInput(container).value).toBe('');
  });

  it('shows the busy state while uploading', async () => {
    let release: (value: FakeResponse) => void = () => {};
    fetchMock.mockImplementationOnce(() => new Promise((resolve) => (release = resolve)));
    const { container } = render(<InvoiceUploader slug="acme" />);

    await userEvent.upload(fileInput(container), pdf());

    expect(screen.getByText('Uploading…')).toBeInTheDocument();
    release(reply({ error: 'Quota reached' }, 429));
    expect(await screen.findByText(/Quota reached/)).toBeInTheDocument();
    expect(screen.queryByText('Uploading…')).not.toBeInTheDocument();
  });

  it('ignores files whose type is not accepted', async () => {
    const { container } = render(<InvoiceUploader slug="acme" />);
    expect(fileInput(container)).toHaveAttribute('accept', 'application/pdf,image/png,image/jpeg');

    await userEvent.upload(fileInput(container), new File(['hello'], 'notes.txt', { type: 'text/plain' }));

    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('reports files the server rejects (for example too large) without uploading them', async () => {
    routeFetch({ slots: { slots: [{ name: 'huge.pdf', ok: false, error: 'File is larger than 10 MB.' }] } });
    const { container } = render(<InvoiceUploader slug="acme" />);

    await userEvent.upload(fileInput(container), pdf('huge.pdf'));

    expect(await screen.findByText('File is larger than 10 MB.')).toBeInTheDocument();
    expect(screen.getByText('huge.pdf:')).toBeInTheDocument();
    // Only the slot request: nothing to PUT and nothing to register.
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('shows the error from a failed slot request, falling back to the status code', async () => {
    fetchMock.mockResolvedValueOnce({ ok: false, status: 503, json: async () => { throw new Error('not json'); } });
    const { container } = render(<InvoiceUploader slug="acme" />);

    await userEvent.upload(fileInput(container), pdf());

    expect(await screen.findByText('Request failed (503)')).toBeInTheDocument();
    expect(refresh).toHaveBeenCalled();
  });

  it('reports a failed PUT and skips registration', async () => {
    routeFetch({ slots: { slots: [okSlot('invoice.pdf', 'doc-1')] }, putStatus: 500 });
    const { container } = render(<InvoiceUploader slug="acme" />);

    await userEvent.upload(fileInput(container), pdf());

    expect(await screen.findByText('Upload failed (500).')).toBeInTheDocument();
    expect(fetchMock.mock.calls.map(([url]) => url)).not.toContain('/api/invoices');
  });

  it('links to the existing invoice for duplicates and shows rejections', async () => {
    routeFetch({
      slots: { slots: [okSlot('a.pdf', 'doc-a'), okSlot('b.pdf', 'doc-b')] },
      register: {
        results: [
          { documentId: 'doc-a', status: 'duplicate', invoiceId: 'inv-9', message: 'Already uploaded.' },
          { documentId: 'doc-b', status: 'rejected', message: 'Not an invoice.' },
        ],
      },
    });
    const { container } = render(<InvoiceUploader slug="acme" />);

    await userEvent.upload(fileInput(container), [pdf('a.pdf'), pdf('b.pdf')]);

    expect(await screen.findByText('Already uploaded.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open existing' })).toHaveAttribute('href', '/w/acme/invoices/inv-9');
    expect(screen.getByText('Not an invoice.')).toBeInTheDocument();
  });

  it('uploads files dropped on the drop zone', async () => {
    routeFetch({
      slots: { slots: [okSlot('dropped.pdf', 'doc-d')] },
      register: { results: [{ documentId: 'doc-d', status: 'queued', invoiceId: 'inv-d' }] },
    });
    render(<InvoiceUploader slug="acme" />);

    fireEvent.drop(screen.getByRole('button', { name: 'Upload invoices' }), { dataTransfer: { files: [pdf('dropped.pdf')] } });

    expect(await screen.findByText('dropped.pdf:')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith('/api/invoices/uploads', expect.anything());
  });

  it('sends at most 20 files per batch', async () => {
    routeFetch({ slots: { slots: [] } });
    const { container } = render(<InvoiceUploader slug="acme" />);
    const files = Array.from({ length: 25 }, (_, i) => pdf(`f${i}.pdf`, 10));

    await userEvent.upload(fileInput(container), files);

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    const body = JSON.parse(String(fetchMock.mock.calls[0][1]?.body));
    expect(body.files).toHaveLength(20);
  });
});
