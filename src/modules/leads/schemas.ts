import { z } from 'zod';

const optionalText = (max: number) =>
  z
    .string()
    .max(max)
    .optional()
    .nullable()
    .transform((value) => (value && value.trim() ? value.trim() : null));

export const leadInputSchema = z.object({
  name: z.string().trim().min(1, 'Name is required.').max(200),
  email: z
    .string()
    .trim()
    .max(254)
    .optional()
    .nullable()
    .transform((value) => (value ? value : null))
    .refine((value) => value === null || z.string().email().safeParse(value).success, 'Email is not valid.'),
  company: optionalText(200),
  phone: optionalText(50),
  message: optionalText(5000),
});

export type LeadInput = z.output<typeof leadInputSchema>;

// Webhook payloads use snake_case and may carry the sender's own id.
export const webhookLeadSchema = leadInputSchema.extend({
  external_id: optionalText(200),
});

export const LEAD_STAGES = ['NEW', 'CONTACTED', 'QUALIFIED', 'PROPOSAL', 'WON', 'LOST'] as const;
export type LeadStageValue = (typeof LEAD_STAGES)[number];

export const STAGE_LABELS: Record<LeadStageValue, string> = {
  NEW: 'New',
  CONTACTED: 'Contacted',
  QUALIFIED: 'Qualified',
  PROPOSAL: 'Proposal',
  WON: 'Won',
  LOST: 'Lost',
};

export function emailKey(email: string | null | undefined) {
  return email ? email.trim().toLowerCase() : null;
}
