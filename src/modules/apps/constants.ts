// Shared by the publish dialog (client) and the publish service (server).

export const APP_ICONS = [
  'sparkles',
  'file-text',
  'users',
  'mail',
  'message-square',
  'clipboard-check',
  'search',
  'bot',
  'inbox',
  'briefcase',
  'bar-chart',
  'zap',
] as const;

export type AppIcon = (typeof APP_ICONS)[number];

export const APP_LAYOUTS = [
  { value: 'form_result', label: 'Form + result', hint: 'The form on the left, the latest result beside it, history below.' },
  { value: 'list_detail', label: 'List + detail', hint: 'Run history on the left; pick a run to see its inputs and result.' },
] as const;

export type AppLayout = (typeof APP_LAYOUTS)[number]['value'];

export const APP_LAYOUT_VALUES = APP_LAYOUTS.map((layout) => layout.value) as [AppLayout, ...AppLayout[]];

export function slugify(name: string) {
  return name
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^\w\s-]/g, '')
    .trim()
    .replace(/[\s_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
}

// Friendly step names for run progress shown to app users.
export const STEP_NAMES: Record<string, string> = {
  requestInputs: 'Read the form',
  groqNode: 'AI text',
  cropImageNode: 'Crop image',
  templateNode: 'Template',
  aiStructuredNode: 'AI structured output',
  extractNode: 'Extract from file',
  conditionNode: 'Condition',
  httpNode: 'HTTP request',
  humanReviewNode: 'Human review',
  saveRecordNode: 'Save record',
  createLeadNode: 'Create lead',
  responseNode: 'Result',
};
