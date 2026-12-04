import { z } from 'zod';

export const workflowFieldSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  type: z.string().min(1),
  value: z.string().optional().default(''),
});

export const workflowPositionSchema = z.object({
  x: z.number(),
  y: z.number(),
});

export const workflowNodeSchema = z.object({
  id: z.string().min(1),
  type: z.string().min(1),
  position: workflowPositionSchema.optional().default({ x: 0, y: 0 }),
  deletable: z.boolean().optional(),
  selected: z.boolean().optional(),
  data: z.record(z.string(), z.unknown()).optional().default({}),
});

export const workflowEdgeSchema = z.object({
  id: z.string().min(1),
  source: z.string().min(1),
  target: z.string().min(1),
  sourceHandle: z.string().nullable().optional(),
  targetHandle: z.string().nullable().optional(),
  animated: z.boolean().optional(),
  style: z.record(z.string(), z.unknown()).optional(),
});

export const executeWorkflowPayloadSchema = z.object({
  workflowId: z.string().min(1),
  nodes: z.array(workflowNodeSchema),
  edges: z.array(workflowEdgeSchema),
  scope: z.enum(['full', 'partial', 'single']).optional().default('full'),
  targetNodeIds: z.array(z.string()).optional().default([]),
});

export const workflowTransferSchema = z.object({
  version: z.number().int().positive().optional(),
  name: z.string().optional(),
  nodes: z.array(z.any()),
  edges: z.array(z.any()),
});
