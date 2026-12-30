import type { Edge, Node } from '@xyflow/react';

// Starter workflows built only from platform nodes. Each one is ready to
// publish as an app; people clone and edit them on the canvas.

export type WorkflowTemplate = {
  id: string;
  name: string;
  description: string;
  build: () => { nodes: Node[]; edges: Edge[] };
};

const edgeStyle = { animated: true, style: { stroke: 'purple', strokeWidth: 2 } };

function edge(id: string, source: string, sourceHandle: string, target: string, targetHandle: string): Edge {
  return { id, source, target, sourceHandle, targetHandle, ...edgeStyle };
}

export const WORKFLOW_TEMPLATES: WorkflowTemplate[] = [
  {
    id: 'support-triage',
    name: 'Support Triage',
    description: 'Classify a ticket and draft a reply. Urgent tickets (4 or 5) wait for a person to check the reply.',
    build: () => ({
      nodes: [
        {
          id: 'request-inputs',
          type: 'requestInputs',
          position: { x: 80, y: 260 },
          deletable: false,
          data: {
            fields: [
              { id: 'ticket', name: 'ticket', label: 'Ticket text', type: 'long_text', required: true, value: '', placeholder: 'Paste the customer message…' },
              { id: 'customer_plan', name: 'customer_plan', label: 'Customer plan', type: 'dropdown', required: true, value: 'Free', options: ['Free', 'Starter', 'Growth', 'Enterprise'] },
            ],
          },
        },
        {
          id: 'triage',
          type: 'aiStructuredNode',
          position: { x: 520, y: 220 },
          data: {
            instruction:
              'Triage this support ticket from a customer on the {{inputs.customer_plan}} plan. Pick one category (billing, bug, how-to, account, feature request, other). Urgency is 1 (can wait) to 5 (business is blocked); paying plans get one level higher when in doubt. Draft a short, friendly reply that does not promise anything the team has not confirmed.',
            fields: [
              { id: 'f1', name: 'category', type: 'text', description: 'One of: billing, bug, how-to, account, feature request, other' },
              { id: 'f2', name: 'urgency', type: 'number', description: '1 (can wait) to 5 (business is blocked)' },
              { id: 'f3', name: 'summary', type: 'text', description: 'One sentence summary of the problem' },
              { id: 'f4', name: 'draft_reply', type: 'text', description: 'Reply to the customer, plain text' },
            ],
          },
        },
        {
          id: 'is-urgent',
          type: 'conditionNode',
          position: { x: 940, y: 220 },
          data: { left: '{{Input.urgency}}', operator: 'greater_than', right: '3' },
        },
        {
          id: 'review',
          type: 'humanReviewNode',
          position: { x: 1300, y: 100 },
          data: { title: 'Check the reply to an urgent ticket', instructions: 'Edit draft_reply if needed, then approve to send it on.' },
        },
        { id: 'response', type: 'responseNode', position: { x: 1680, y: 260 }, deletable: false, data: {} },
      ],
      edges: [
        edge('e-ticket', 'request-inputs', 'ticket', 'triage', 'Input'),
        edge('e-triage', 'triage', 'Result', 'is-urgent', 'Input'),
        edge('e-urgent', 'is-urgent', 'True', 'review', 'Input'),
        edge('e-approved', 'review', 'Approved', 'response', 'result'),
        edge('e-routine', 'is-urgent', 'False', 'response', 'result'),
      ],
    }),
  },
  {
    id: 'resume-screener',
    name: 'Resume Screener',
    description: 'Score a resume against a job description, with strengths, gaps and a recommendation.',
    build: () => ({
      nodes: [
        {
          id: 'request-inputs',
          type: 'requestInputs',
          position: { x: 80, y: 260 },
          deletable: false,
          data: {
            fields: [
              { id: 'job_description', name: 'job_description', label: 'Job description', type: 'long_text', required: true, value: '' },
              { id: 'candidate', name: 'candidate', label: 'Candidate name', type: 'text', required: true, value: '' },
              { id: 'resume', name: 'resume', label: 'Resume (pasted text)', type: 'long_text', required: true, value: '' },
              { id: 'must_haves', name: 'must_haves', label: 'Must-have skills (one per line)', type: 'list', required: false, value: '' },
            ],
          },
        },
        {
          id: 'brief',
          type: 'templateNode',
          position: { x: 480, y: 120 },
          data: {
            template:
              'Job description:\n{{inputs.job_description}}\n\nMust-have skills:\n{{inputs.must_haves}}\n\nResume of {{inputs.candidate}}:\n{{inputs.resume}}',
          },
        },
        {
          id: 'score',
          type: 'aiStructuredNode',
          position: { x: 860, y: 220 },
          data: {
            instruction:
              'Assess how well {{inputs.candidate}} fits the job. Score 0 to 100 from evidence in the resume only; a missing must-have skill caps the score at 60. Be specific and fair; do not consider age, gender, nationality or other protected traits.',
            fields: [
              { id: 'f1', name: 'score', type: 'number', description: 'Fit from 0 to 100' },
              { id: 'f2', name: 'strengths', type: 'list', description: 'Evidence-based strengths' },
              { id: 'f3', name: 'gaps', type: 'list', description: 'Missing or unclear requirements' },
              { id: 'f4', name: 'recommendation', type: 'text', description: 'Interview, maybe, or reject, with one sentence why' },
            ],
          },
        },
        { id: 'response', type: 'responseNode', position: { x: 1300, y: 260 }, deletable: false, data: {} },
      ],
      edges: [
        edge('e-brief', 'brief', 'Text', 'score', 'Input'),
        edge('e-result', 'score', 'Result', 'response', 'result'),
      ],
    }),
  },
];

WORKFLOW_TEMPLATES.unshift({
  id: 'docflow',
  name: 'DocFlow',
  description: 'Upload a PDF invoice or receipt, extract its fields, have a person check them, then save the record.',
  build: () => ({
    nodes: [
      {
        id: 'request-inputs',
        type: 'requestInputs',
        position: { x: 60, y: 260 },
        deletable: false,
        data: {
          fields: [
            { id: 'document', name: 'document', label: 'Document (PDF, image or text)', type: 'file', required: true, value: '' },
            { id: 'notes', name: 'notes', label: 'Notes for the reviewer', type: 'long_text', required: false, value: '' },
          ],
        },
      },
      {
        id: 'extract',
        type: 'extractNode',
        position: { x: 480, y: 200 },
        data: {
          instruction: 'Extract the invoice or receipt fields. Dates as YYYY-MM-DD; amounts as plain numbers.',
          fields: [
            { id: 'f1', name: 'vendor', type: 'text', description: 'Supplier or merchant name' },
            { id: 'f2', name: 'document_number', type: 'text', description: 'Invoice or receipt number' },
            { id: 'f3', name: 'date', type: 'text', description: 'Issue date, YYYY-MM-DD' },
            { id: 'f4', name: 'currency', type: 'text', description: 'ISO currency code, e.g. USD' },
            { id: 'f5', name: 'total', type: 'number', description: 'Total amount payable' },
          ],
        },
      },
      {
        id: 'review',
        type: 'humanReviewNode',
        position: { x: 900, y: 200 },
        data: { title: 'Check the extracted fields', instructions: 'Compare with the document. Correct any field, then approve. {{inputs.notes}}' },
      },
      { id: 'save', type: 'saveRecordNode', position: { x: 1280, y: 200 }, data: { collection: 'documents' } },
      { id: 'response', type: 'responseNode', position: { x: 1660, y: 260 }, deletable: false, data: {} },
    ],
    edges: [
      edge('e-doc', 'request-inputs', 'document', 'extract', 'File'),
      edge('e-review', 'extract', 'Result', 'review', 'Input'),
      edge('e-save', 'review', 'Approved', 'save', 'Input'),
      edge('e-result', 'save', 'Record', 'response', 'result'),
    ],
  }),
});

WORKFLOW_TEMPLATES.push({
  id: 'photo-totals',
  name: 'Add up a photo',
  description: 'Take a photo of notes with + and - numbers. AI reads the numbers; the total is worked out exactly.',
  build: () => ({
    nodes: [
      {
        id: 'request-inputs',
        type: 'requestInputs',
        position: { x: 60, y: 260 },
        deletable: false,
        data: { fields: [{ id: 'photo', name: 'photo', label: 'Photo of your notes', type: 'image_field', required: true, value: '' }] },
      },
      {
        id: 'read',
        type: 'extractNode',
        position: { x: 480, y: 200 },
        data: {
          instruction: 'List every number in the picture exactly as written, with its sign: + for money earned, - for money spent. One number per item. Do not add anything up.',
          fields: [{ id: 'f1', name: 'numbers', type: 'list', description: 'Every number with its sign, e.g. +40' }],
        },
      },
      {
        id: 'calculate',
        type: 'calculateNode',
        position: { x: 900, y: 200 },
        data: {
          calculations: [
            { id: 'c1', name: 'earned', formula: 'sum(positives(numbers))', description: 'Everything with +' },
            { id: 'c2', name: 'spent', formula: 'abs(sum(negatives(numbers)))', description: 'Everything with -' },
            { id: 'c3', name: 'total', formula: 'earned - spent', description: 'Profit, or a loss when it is below zero' },
          ],
        },
      },
      { id: 'response', type: 'responseNode', position: { x: 1300, y: 260 }, deletable: false, data: {} },
    ],
    edges: [
      edge('e-photo', 'request-inputs', 'photo', 'read', 'File'),
      edge('e-numbers', 'read', 'Result', 'calculate', 'Input'),
      edge('e-result', 'calculate', 'Result', 'response', 'result'),
    ],
  }),
});

export function findTemplate(id: string) {
  return WORKFLOW_TEMPLATES.find((template) => template.id === id) ?? null;
}
