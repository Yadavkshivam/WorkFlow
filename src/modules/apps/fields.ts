import { z } from 'zod';
import { asRecord } from '@/lib/execution/node-data';
import { storable } from '@/lib/json';
import { cut } from '@/lib/text';
import { FILE_TOO_BIG, MAX_FILE_BYTES } from '@/lib/limits';

// One input definition, four uses: the Request Inputs node on the canvas, the
// generated form of a published app, server-side validation of a run, and the
// breaking-change check at publish time. Shared by client and server code.

export const INPUT_FIELD_TYPES = [
  'text',
  'long_text',
  'number',
  'dropdown',
  'date',
  'checkbox',
  'image',
  'file',
  'list',
] as const;

export type InputFieldType = (typeof INPUT_FIELD_TYPES)[number];

export const INPUT_FIELD_LABELS: Record<InputFieldType, string> = {
  text: 'Text',
  long_text: 'Long text',
  number: 'Number',
  dropdown: 'Dropdown',
  date: 'Date',
  checkbox: 'Checkbox',
  image: 'Image',
  file: 'File (PDF or text)',
  list: 'List',
};

// Limits shared by the form (client) and validation (server).
export const LIMITS = {
  text: 2_000,
  longText: 50_000,
  file: 200_000, // characters of a text file
  imageBytes: MAX_FILE_BYTES,
  listItems: 100,
  listItem: 2_000,
  options: 50,
  fields: 30,
} as const;

// Field types as stored on the canvas. The original canvas used text_field and
// image_field; those stay valid so existing workflows keep working.
const LEGACY_TYPES: Record<string, InputFieldType> = {
  text_field: 'text',
  image_field: 'image',
};

export function canonicalFieldType(type: unknown): InputFieldType {
  const raw = String(type ?? '');
  if (raw in LEGACY_TYPES) return LEGACY_TYPES[raw];
  return (INPUT_FIELD_TYPES as readonly string[]).includes(raw) ? (raw as InputFieldType) : 'text';
}

// The type string the canvas stores for a new field of this kind.
export function storedFieldType(type: InputFieldType) {
  if (type === 'text') return 'text_field';
  if (type === 'image') return 'image_field';
  return type;
}

// A field as frozen into a published version.
export type PublishedField = {
  id: string;
  name: string; // variable key: {{inputs.<name>}} and the handle id on the canvas
  label: string;
  type: InputFieldType;
  required: boolean;
  placeholder?: string;
  helpText?: string;
  options?: string[];
};

export type InputValue = string | number | boolean | string[] | null;
export type InputValues = Record<string, InputValue>;

function cleanString(value: unknown, max: number) {
  return typeof value === 'string' ? cut(value.trim(), max) : '';
}

export function cleanOptions(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const options: string[] = [];
  for (const item of value) {
    const option = cleanString(item, 200);
    if (option && !seen.has(option)) {
      seen.add(option);
      options.push(option);
    }
  }
  return options.slice(0, LIMITS.options);
}

// Reads one canvas field (any shape it was saved in) as a PublishedField.
export function toPublishedField(input: unknown, index = 0): PublishedField {
  const raw = asRecord(input);
  const name = cleanString(raw.name ?? raw.id, 60) || `field_${index + 1}`;
  const type = canonicalFieldType(raw.type);
  const field: PublishedField = {
    id: cleanString(raw.id, 100) || name,
    name,
    label: cleanString(raw.label, 100) || humanize(name),
    type,
    required: raw.required === true,
  };
  const placeholder = cleanString(raw.placeholder, 200);
  const helpText = cleanString(raw.helpText, 300);
  if (placeholder) field.placeholder = placeholder;
  if (helpText) field.helpText = helpText;
  if (type === 'dropdown') field.options = cleanOptions(raw.options);
  return field;
}

export function humanize(name: string) {
  const words = name.replace(/[_-]+/g, ' ').trim();
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : name;
}

// Problems that would make a published form unusable or ambiguous.
export function fieldDefinitionErrors(fields: PublishedField[]): string[] {
  const errors: string[] = [];
  if (fields.length > LIMITS.fields) errors.push(`Use at most ${LIMITS.fields} input fields.`);
  const seen = new Set<string>();
  for (const field of fields) {
    if (!/^[A-Za-z_][A-Za-z0-9_ -]*$/.test(field.name)) {
      errors.push(`Input "${field.name}" needs a name made of letters, numbers, spaces, - or _ (no dots), starting with a letter.`);
    }
    const key = field.name.toLowerCase();
    if (seen.has(key)) errors.push(`Two inputs are named "${field.name}". Input names must be unique.`);
    seen.add(key);
    if (field.type === 'dropdown' && (!field.options || field.options.length === 0)) {
      errors.push(`Dropdown "${field.label}" needs at least one option.`);
    }
  }
  return errors;
}

const IMAGE_DATA_URL = /^data:image\/(png|jpe?g|webp|gif);base64,[A-Za-z0-9+/=]+$/;
const FILE_DATA_URL = /^data:(application\/pdf|image\/(png|jpe?g|webp|gif));base64,[A-Za-z0-9+/=]+$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

function base64Bytes(dataUrl: string) {
  const base64 = dataUrl.slice(dataUrl.indexOf(',') + 1);
  return Math.floor((base64.length * 3) / 4);
}

function isEmpty(value: unknown) {
  if (value === undefined || value === null) return true;
  if (typeof value === 'string') return value.trim() === '';
  if (Array.isArray(value)) return value.length === 0;
  return false;
}

function emptyValue(type: InputFieldType): InputValue {
  if (type === 'checkbox') return false;
  if (type === 'list') return [];
  if (type === 'number') return null;
  return '';
}

function fieldValueSchema(field: PublishedField): z.ZodType<InputValue> {
  switch (field.type) {
    case 'text':
      return z.string().trim().max(LIMITS.text, `Keep this under ${LIMITS.text} characters.`);
    case 'long_text':
      return z.string().trim().max(LIMITS.longText, `Keep this under ${LIMITS.longText} characters.`);
    case 'file':
      // A PDF or image arrives as a data URL; a text file as its text.
      return z.string().superRefine((value, ctx) => {
        if (value.startsWith('data:')) {
          if (!FILE_DATA_URL.test(value)) ctx.addIssue({ code: 'custom', message: 'Upload a PDF, an image or a text file.' });
          else if (base64Bytes(value) > LIMITS.imageBytes) ctx.addIssue({ code: 'custom', message: FILE_TOO_BIG });
        } else if (value.length > LIMITS.file) {
          ctx.addIssue({ code: 'custom', message: `The file is too long (max ${LIMITS.file} characters of text).` });
        }
      });
    case 'number':
      return z.preprocess(
        (value) => (typeof value === 'string' ? Number(value.trim()) : value),
        z.number({ message: 'Enter a number.' }).finite('Enter a number.')
      ) as z.ZodType<InputValue>;
    case 'dropdown':
      return z.string().refine((value) => (field.options ?? []).includes(value), 'Choose one of the options.');
    case 'date':
      return z
        .string()
        .regex(DATE, 'Use the date format YYYY-MM-DD.')
        .refine((value) => !Number.isNaN(Date.parse(`${value}T00:00:00Z`)), 'Enter a real date.');
    case 'checkbox':
      return z.preprocess((value) => value === true || value === 'true', z.boolean()) as z.ZodType<InputValue>;
    case 'image':
      return z
        .string()
        .regex(IMAGE_DATA_URL, 'Upload a PNG, JPEG, WebP or GIF image.')
        .refine((value) => base64Bytes(value) <= LIMITS.imageBytes, 'The image must be 3 MB or smaller.');
    case 'list':
      return z.preprocess(
        (value) =>
          typeof value === 'string'
            ? value.split('\n').map((item) => item.trim()).filter(Boolean)
            : Array.isArray(value)
              ? value.map((item) => (typeof item === 'string' ? item.trim() : item)).filter((item) => item !== '')
              : value,
        z
          .array(z.string().max(LIMITS.listItem, `Keep each item under ${LIMITS.listItem} characters.`))
          .max(LIMITS.listItems, `Use at most ${LIMITS.listItems} items.`)
      ) as z.ZodType<InputValue>;
  }
}

export type ValidationResult =
  | { ok: true; values: InputValues }
  | { ok: false; fieldErrors: Record<string, string> };

// Validates submitted values against the published fields. Unknown keys are
// dropped; values come back typed (numbers, booleans, string lists).
export function validateInputs(fields: PublishedField[], submitted: unknown): ValidationResult {
  const source = storable(asRecord(submitted));
  const values: InputValues = {};
  const fieldErrors: Record<string, string> = {};

  for (const field of fields) {
    const raw = source[field.name];
    // An unticked checkbox is a valid answer, so "required" does not apply to it.
    if (field.type !== 'checkbox' && isEmpty(raw)) {
      if (field.required) fieldErrors[field.name] = 'This field is required.';
      else values[field.name] = emptyValue(field.type);
      continue;
    }

    const parsed = fieldValueSchema(field).safeParse(raw ?? false);
    if (!parsed.success) {
      fieldErrors[field.name] = parsed.error.issues[0]?.message ?? 'This value is not valid.';
      continue;
    }
    if (field.required && isEmpty(parsed.data)) {
      fieldErrors[field.name] = 'This field is required.';
      continue;
    }
    values[field.name] = parsed.data;
  }

  return Object.keys(fieldErrors).length > 0 ? { ok: false, fieldErrors } : { ok: true, values };
}

// Changes that could break people or integrations using the previous version.
export function breakingInputChanges(previous: PublishedField[], next: PublishedField[]): string[] {
  const changes: string[] = [];
  const nextByName = new Map(next.map((field) => [field.name, field]));
  const previousNames = new Set(previous.map((field) => field.name));

  for (const old of previous) {
    const current = nextByName.get(old.name);
    if (!current) {
      changes.push(`Input "${old.name}" was removed or renamed.`);
      continue;
    }
    if (current.type !== old.type) {
      changes.push(`Input "${old.name}" changed type from ${INPUT_FIELD_LABELS[old.type]} to ${INPUT_FIELD_LABELS[current.type]}.`);
    }
    if (current.required && !old.required) {
      changes.push(`Input "${old.name}" is now required.`);
    }
    if (old.type === 'dropdown' && current.type === 'dropdown') {
      const removed = (old.options ?? []).filter((option) => !(current.options ?? []).includes(option));
      if (removed.length > 0) changes.push(`Dropdown "${old.name}" no longer offers: ${removed.join(', ')}.`);
    }
  }

  for (const field of next) {
    if (!previousNames.has(field.name) && field.required) {
      changes.push(`New required input "${field.name}".`);
    }
  }

  return changes;
}

// Run history keeps the inputs people gave, without multi-megabyte images.
export function inputsForHistory(fields: PublishedField[], values: InputValues): InputValues {
  const kept: InputValues = {};
  for (const field of fields) {
    const value = values[field.name];
    if (field.type === 'image' && typeof value === 'string' && value) kept[field.name] = '[image]';
    else if (field.type === 'file' && typeof value === 'string' && value.startsWith('data:')) kept[field.name] = '[file]';
    else if (field.type === 'file' && typeof value === 'string' && value.length > 2_000) kept[field.name] = `${cut(value, 2_000)}…`;
    else kept[field.name] = value ?? null;
  }
  return kept;
}
