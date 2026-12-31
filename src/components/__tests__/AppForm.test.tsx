import { useState } from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AppForm, initialFormValues, type FormValues } from '@/components/apps/AppForm';
import { preparePicture } from '../../../chrome-extension/picture.js';
import { validateInputs, type InputValues, type PublishedField } from '@/modules/apps/fields';

// Needs a real browser: tested in e2e-extension/picture.spec.ts.
jest.mock('../../../chrome-extension/picture.js', () => ({ preparePicture: jest.fn() }));

const FIELDS: PublishedField[] = [
  { id: 'f1', name: 'title', label: 'Title', type: 'text', required: true, placeholder: 'Short title', helpText: 'Shown in the list' },
  { id: 'f2', name: 'body', label: 'Body', type: 'long_text', required: false },
  { id: 'f3', name: 'count', label: 'Count', type: 'number', required: false },
  { id: 'f4', name: 'due', label: 'Due date', type: 'date', required: false },
  { id: 'f5', name: 'tone', label: 'Tone', type: 'dropdown', required: true, options: ['Formal', 'Casual'] },
  { id: 'f6', name: 'urgent', label: 'Urgent', type: 'checkbox', required: false, placeholder: 'Mark as urgent' },
  { id: 'f7', name: 'tags', label: 'Tags', type: 'list', required: false },
];

// Mirrors how the app runner uses the form: it owns values and errors and
// validates with validateInputs when the user presses Run.
function Harness({ fields, onSubmit }: { fields: PublishedField[]; onSubmit: (values: InputValues) => void }) {
  const [values, setValues] = useState<FormValues>(() => initialFormValues(fields));
  const [errors, setErrors] = useState<Record<string, string>>({});
  return (
    <>
      <AppForm
        fields={fields}
        values={values}
        errors={errors}
        onChange={(name, value) => setValues((current) => ({ ...current, [name]: value }))}
        onFieldError={(name, message) => setErrors((current) => ({ ...current, [name]: message }))}
      />
      <button
        type="button"
        onClick={() => {
          const result = validateInputs(fields, values);
          if (result.ok) {
            setErrors({});
            onSubmit(result.values);
          } else setErrors(result.fieldErrors);
        }}
      >
        Run
      </button>
    </>
  );
}

describe('AppForm', () => {
  it('renders a labelled control of the right kind for each field in the schema', () => {
    render(<AppForm fields={FIELDS} values={initialFormValues(FIELDS)} errors={{}} onChange={jest.fn()} onFieldError={jest.fn()} />);

    expect(screen.getByRole('textbox', { name: /Title/ })).toHaveAttribute('placeholder', 'Short title');
    expect(screen.getByText('Shown in the list')).toBeInTheDocument();
    expect(screen.getByLabelText('Body').tagName).toBe('TEXTAREA');
    expect(screen.getByRole('spinbutton', { name: 'Count' })).toBeInTheDocument();
    expect(screen.getByLabelText('Due date')).toHaveAttribute('type', 'date');
    expect(screen.getByLabelText('Tags')).toHaveAttribute('placeholder', 'One item per line');

    const tone = screen.getByRole('combobox', { name: /Tone/ });
    expect(Array.from((tone as HTMLSelectElement).options).map((o) => o.text)).toEqual(['Choose…', 'Formal', 'Casual']);

    expect(screen.getByRole('checkbox', { name: /Mark as urgent/ })).not.toBeChecked();
  });

  it('marks required fields with an asterisk', () => {
    render(<AppForm fields={FIELDS} values={initialFormValues(FIELDS)} errors={{}} onChange={jest.fn()} onFieldError={jest.fn()} />);

    expect(screen.getByText('Title', { selector: 'label' })).toHaveTextContent('Title *');
    expect(screen.getByText('Body', { selector: 'label' })).not.toHaveTextContent('*');
  });

  it('starts checkboxes as false and everything else empty', () => {
    expect(initialFormValues(FIELDS)).toEqual({ title: '', body: '', count: '', due: '', tone: '', urgent: false, tags: '' });
  });

  it('reports each change with the field name', async () => {
    const onChange = jest.fn();
    render(<AppForm fields={FIELDS} values={initialFormValues(FIELDS)} errors={{}} onChange={onChange} onFieldError={jest.fn()} />);

    await userEvent.click(screen.getByRole('checkbox', { name: /Mark as urgent/ }));
    expect(onChange).toHaveBeenLastCalledWith('urgent', true);

    await userEvent.selectOptions(screen.getByRole('combobox', { name: /Tone/ }), 'Casual');
    expect(onChange).toHaveBeenLastCalledWith('tone', 'Casual');

    await userEvent.type(screen.getByRole('textbox', { name: /Title/ }), 'X');
    expect(onChange).toHaveBeenLastCalledWith('title', 'X');
  });

  it('shows field errors as alerts', () => {
    render(
      <AppForm fields={FIELDS} values={initialFormValues(FIELDS)} errors={{ title: 'This field is required.' }} onChange={jest.fn()} onFieldError={jest.fn()} />
    );

    expect(screen.getByRole('alert')).toHaveTextContent('This field is required.');
  });

  it('flags required fields and submits typed values once they are filled', async () => {
    const onSubmit = jest.fn();
    render(<Harness fields={FIELDS} onSubmit={onSubmit} />);

    await userEvent.click(screen.getByRole('button', { name: 'Run' }));
    expect(onSubmit).not.toHaveBeenCalled();
    expect(screen.getAllByRole('alert').map((a) => a.textContent)).toEqual(['This field is required.', 'This field is required.']);

    await userEvent.type(screen.getByRole('textbox', { name: /Title/ }), 'Quarterly report');
    await userEvent.type(screen.getByRole('spinbutton', { name: 'Count' }), '3');
    await userEvent.selectOptions(screen.getByRole('combobox', { name: /Tone/ }), 'Formal');
    await userEvent.click(screen.getByRole('checkbox', { name: /Mark as urgent/ }));
    await userEvent.type(screen.getByLabelText('Tags'), 'finance{Enter}q3');
    await userEvent.click(screen.getByRole('button', { name: 'Run' }));

    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(onSubmit).toHaveBeenCalledWith({
      title: 'Quarterly report',
      body: '',
      count: 3,
      due: '',
      tone: 'Formal',
      urgent: true,
      tags: ['finance', 'q3'],
    });
  });

  it('disables every control when disabled', () => {
    render(<AppForm fields={FIELDS} values={initialFormValues(FIELDS)} errors={{}} disabled onChange={jest.fn()} onFieldError={jest.fn()} />);

    expect(screen.getByRole('textbox', { name: /Title/ })).toBeDisabled();
    expect(screen.getByRole('combobox', { name: /Tone/ })).toBeDisabled();
    expect(screen.getByRole('checkbox', { name: /Mark as urgent/ })).toBeDisabled();
  });

  it('tells the user when the app has no inputs', () => {
    render(<AppForm fields={[]} values={{}} errors={{}} onChange={jest.fn()} onFieldError={jest.fn()} />);

    expect(screen.getByText(/This app has no inputs/)).toBeInTheDocument();
  });

  describe('file fields', () => {
    const fileField: PublishedField = { id: 'f8', name: 'doc', label: 'Document', type: 'file', required: false };
    const imageField: PublishedField = { id: 'f9', name: 'photo', label: 'Photo', type: 'image', required: false };

    it('loads a text file as its text', async () => {
      const onChange = jest.fn();
      const { rerender } = render(<AppForm fields={[fileField]} values={{ doc: '' }} errors={{}} onChange={onChange} onFieldError={jest.fn()} />);

      await userEvent.upload(screen.getByLabelText('Document'), new File(['hello world'], 'notes.txt', { type: 'text/plain' }));

      await waitFor(() => expect(onChange).toHaveBeenCalledWith('doc', 'hello world'));
      rerender(<AppForm fields={[fileField]} values={{ doc: 'hello world' }} errors={{}} onChange={onChange} onFieldError={jest.fn()} />);
      expect(screen.getByText('11 characters loaded.')).toBeInTheDocument();
    });

    it.each([imageField, fileField])('makes an image of any size smaller and loads it as a data URL ($type field)', async (field) => {
      jest.mocked(preparePicture).mockResolvedValueOnce(new File(['small'], 'pic.jpg', { type: 'image/jpeg' }));
      const onChange = jest.fn();
      const onFieldError = jest.fn();
      render(<AppForm fields={[field]} values={{ [field.name]: '' }} errors={{}} onChange={onChange} onFieldError={onFieldError} />);
      const big = new File(['png-bytes'], 'pic.png', { type: 'image/png' });
      Object.defineProperty(big, 'size', { value: 9 * 1024 * 1024 });

      await userEvent.upload(screen.getByLabelText(field.label), big);

      await waitFor(() => expect(onChange).toHaveBeenCalledWith(field.name, `data:image/jpeg;base64,${Buffer.from('small').toString('base64')}`));
      expect(preparePicture).toHaveBeenLastCalledWith(big);
      expect(onFieldError).not.toHaveBeenCalled();
    });

    it('says why an image can’t be used', async () => {
      jest.mocked(preparePicture).mockRejectedValueOnce(new Error('This is a HEIC photo.'));
      const onFieldError = jest.fn();
      const onChange = jest.fn();
      render(<AppForm fields={[imageField]} values={{ photo: '' }} errors={{}} onChange={onChange} onFieldError={onFieldError} />);
      await userEvent.upload(screen.getByLabelText('Photo'), new File(['x'], 'pic.png', { type: 'image/png' }));
      await waitFor(() => expect(onFieldError).toHaveBeenCalledWith('photo', 'This is a HEIC photo.'));
      expect(onChange).toHaveBeenLastCalledWith('photo', '');
      expect(screen.getByLabelText('Photo')).toHaveProperty('files', expect.objectContaining({ length: 0 }));
    });

    it('rejects PDFs over 3 MB without reading them, and forgets the one before', async () => {
      const onChange = jest.fn();
      const onFieldError = jest.fn();
      render(<AppForm fields={[fileField]} values={{ doc: '' }} errors={{}} onChange={onChange} onFieldError={onFieldError} />);
      const big = new File(['x'], 'big.pdf', { type: 'application/pdf' });
      Object.defineProperty(big, 'size', { value: 3 * 1024 * 1024 + 1 });

      await userEvent.upload(screen.getByLabelText('Document'), big);

      expect(onFieldError).toHaveBeenCalledWith('doc', 'The file must be 3 MB or smaller.');
      expect(onChange.mock.calls).toEqual([['doc', '']]); // the box is empty now, so nothing may be sent
    });
  });
});
