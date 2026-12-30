'use client';

import Image from 'next/image';
import { preparePicture } from '../../../chrome-extension/picture.js';
import { LIMITS, type PublishedField } from '@/modules/apps/fields';

export type FormValues = Record<string, unknown>;

export function initialFormValues(fields: PublishedField[]): FormValues {
  return Object.fromEntries(
    fields.map((field) => [field.name, field.type === 'checkbox' ? false : ''])
  );
}

const inputClass =
  'w-full rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm text-white placeholder:text-zinc-600 focus:border-purple-500 focus:outline-none focus:ring-1 focus:ring-purple-500 disabled:opacity-60';

function readFile(file: File, as: 'dataUrl' | 'text') {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(reader.error);
    if (as === 'dataUrl') reader.readAsDataURL(file);
    else reader.readAsText(file);
  });
}

function FieldInput({
  field,
  value,
  onChange,
  onError,
  disabled,
}: {
  field: PublishedField;
  value: unknown;
  onChange: (value: unknown) => void;
  onError: (message: string) => void;
  disabled?: boolean;
}) {
  const id = `field-${field.name}`;
  const text = typeof value === 'string' ? value : '';

  switch (field.type) {
    case 'long_text':
      return (
        <textarea id={id} rows={6} className={inputClass} placeholder={field.placeholder} value={text}
          maxLength={LIMITS.longText} disabled={disabled} onChange={(event) => onChange(event.target.value)} />
      );
    case 'list':
      return (
        <textarea id={id} rows={4} className={inputClass} placeholder={field.placeholder ?? 'One item per line'} value={text}
          disabled={disabled} onChange={(event) => onChange(event.target.value)} />
      );
    case 'number':
      return (
        <input id={id} type="number" step="any" className={inputClass} placeholder={field.placeholder} value={text}
          disabled={disabled} onChange={(event) => onChange(event.target.value)} />
      );
    case 'date':
      return (
        <input id={id} type="date" className={inputClass} value={text} disabled={disabled}
          onChange={(event) => onChange(event.target.value)} />
      );
    case 'dropdown':
      return (
        <select id={id} className={inputClass} value={text} disabled={disabled} onChange={(event) => onChange(event.target.value)}>
          <option value="">{field.required ? 'Choose…' : 'None'}</option>
          {(field.options ?? []).map((option) => (
            <option key={option} value={option}>{option}</option>
          ))}
        </select>
      );
    case 'checkbox':
      return (
        <label htmlFor={id} className="inline-flex items-center gap-2 text-sm text-zinc-300">
          <input id={id} type="checkbox" className="h-4 w-4 accent-purple-600" checked={value === true} disabled={disabled}
            onChange={(event) => onChange(event.target.checked)} />
          {field.label ? <span className="sr-only">{field.label}: </span> : null}
          {field.placeholder || 'Yes'}
        </label>
      );
    case 'image':
    case 'file': {
      const isImage = field.type === 'image';
      return (
        <div className="space-y-2">
          <input
            id={id}
            type="file"
            disabled={disabled}
            accept={isImage ? 'image/png,image/jpeg,image/webp,image/gif' : '.pdf,application/pdf,image/png,image/jpeg,.txt,.md,.csv,.json,text/plain,text/markdown,text/csv,application/json'}
            className="block w-full text-sm text-zinc-400 file:mr-3 file:rounded-md file:border-0 file:bg-zinc-800 file:px-3 file:py-2 file:text-sm file:text-zinc-200 hover:file:bg-zinc-700"
            onChange={async (event) => {
              const file = event.target.files?.[0];
              if (!file) return onChange('');
              const input = event.target;
              // Phone photos are often over the limit, so pictures are made smaller here.
              let upload = file;
              if (isImage || file.type.startsWith('image/')) {
                try {
                  upload = await preparePicture(file);
                } catch (error) {
                  input.value = '';
                  onChange('');
                  return onError((error as Error).message);
                }
                if (input.files?.[0] !== file) return; // another one was chosen meanwhile
              }
              // Images and PDFs are sent as data URLs; text files as their text.
              const binary = upload !== file || file.type === 'application/pdf';
              if (binary && upload.size > LIMITS.imageBytes) {
                input.value = '';
                return onError('The file must be 4 MB or smaller.');
              }
              try {
                const content = await readFile(upload, binary ? 'dataUrl' : 'text');
                if (!isImage && content.length > LIMITS.file) {
                  input.value = '';
                  return onError(`The file is too long (max ${LIMITS.file.toLocaleString()} characters).`);
                }
                onChange(content);
              } catch {
                onError('That file could not be read.');
              }
            }}
          />
          {isImage && text.startsWith('data:image/') && (
            <Image unoptimized src={text} alt={field.label} width={320} height={120} className="h-28 w-auto rounded-md border border-zinc-800 object-contain" />
          )}
          {!isImage && text && (
            <p className="text-xs text-zinc-500">
              {text.startsWith('data:') ? 'File attached.' : `${text.length.toLocaleString()} characters loaded.`}
            </p>
          )}
        </div>
      );
    }
    default:
      return (
        <input id={id} type="text" className={inputClass} placeholder={field.placeholder} value={text}
          maxLength={LIMITS.text} disabled={disabled} onChange={(event) => onChange(event.target.value)} />
      );
  }
}

// The form generated from a published version's input schema.
export function AppForm({
  fields,
  values,
  errors,
  disabled,
  onChange,
  onFieldError,
}: {
  fields: PublishedField[];
  values: FormValues;
  errors: Record<string, string>;
  disabled?: boolean;
  onChange: (name: string, value: unknown) => void;
  onFieldError: (name: string, message: string) => void;
}) {
  if (fields.length === 0) {
    return <p className="text-sm text-zinc-500">This app has no inputs. Press Run to start it.</p>;
  }

  return (
    <div className="space-y-5">
      {fields.map((field) => (
        <div key={field.name} className="space-y-1.5">
          {field.type !== 'checkbox' ? (
            <label htmlFor={`field-${field.name}`} className="block text-sm font-medium text-zinc-200">
              {field.label}
              {field.required && <span className="text-pink-400"> *</span>}
            </label>
          ) : field.label ? (
            // The checkbox has its own label; this heading is visual only, so the
            // accessible name is not read twice.
            <p aria-hidden="true" className="block text-sm font-medium text-zinc-200">
              {field.label}
              {field.required && <span className="text-pink-400"> *</span>}
            </p>
          ) : null}
          <FieldInput
            field={field}
            value={values[field.name]}
            disabled={disabled}
            onChange={(value) => onChange(field.name, value)}
            onError={(message) => onFieldError(field.name, message)}
          />
          {field.helpText && <p className="text-xs text-zinc-500">{field.helpText}</p>}
          {errors[field.name] && <p role="alert" className="text-xs text-red-400">{errors[field.name]}</p>}
        </div>
      ))}
    </div>
  );
}
