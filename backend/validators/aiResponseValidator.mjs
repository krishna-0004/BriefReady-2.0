import { z } from 'zod';
import {
  REQUIREMENT_ANSWER_TYPES,
  REQUIREMENT_GROUPS,
  REQUIREMENT_IMPORTANCES,
  REQUIREMENT_STATUSES,
} from '../models/Requirement.mjs';

export const aiSourceQuoteSchema = z.object({
  messageId: z.string().min(1),
  quote: z.string().min(1),
});

export const aiQuestionOptionSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  description: z.string().optional().default(''),
  isOther: z.boolean().optional().default(false),
});

export const aiPaletteSchema = z.object({
  name: z.string().min(1),
  colorNames: z.array(z.string()).optional().default([]),
  hexCodes: z.array(z.string()).optional().default([]),
});

export const aiAnsweredQuestionSchema = z
  .object({
    questionId: z.string().optional().default(''),
    questionText: z.string().optional().default(''),
    chosenOption: z.string().optional().default(''),
  })
  .nullable()
  .optional()
  .default(null);

export const aiRequirementSchema = z.object({
  id: z.string().min(1),
  itemKey: z.string().optional().default(''),
  slot: z.string().optional().default('features'),
  group: z.enum(REQUIREMENT_GROUPS).optional(),
  label: z.string().min(1),
  whyItMatters: z.string().optional().default(''),
  importance: z.enum(REQUIREMENT_IMPORTANCES).optional().default('should'),
  answerType: z.enum(REQUIREMENT_ANSWER_TYPES).optional().default('text'),
  order: z.number().int().optional().default(0),
  value: z.string(),
  status: z.enum(REQUIREMENT_STATUSES),
  sources: z.array(aiSourceQuoteSchema),
  answeredQuestion: aiAnsweredQuestionSchema,
  options: z.array(aiQuestionOptionSchema).optional().default([]),
  palettes: z.array(aiPaletteSchema).optional().default([]),
  needsReview: z.boolean(),
  conflict: z.boolean(),
  deferred: z.boolean(),
});

export const aiConflictValueSchema = z.object({
  value: z.string(),
  messageId: z.string(),
  quote: z.string(),
});

export const aiConflictSchema = z.object({
  itemId: z.string().optional().default(''),
  slot: z.string().optional().default('features'),
  group: z.enum(REQUIREMENT_GROUPS).optional().default('features'),
  values: z.array(aiConflictValueSchema),
});

export const aiQuestionSchema = z.object({
  id: z.string().min(1),
  targetItemId: z.string().optional().default(''),
  targetItemLabel: z.string().optional().default(''),
  group: z.enum(REQUIREMENT_GROUPS).optional().default('features'),
  slot: z.string().optional().default('features'),
  text: z.string().min(1),
  whyItMatters: z.string().optional().default(''),
  reason: z.string().optional().default(''),
  impact: z.number().int().min(0).max(150),
  answerType: z.enum(REQUIREMENT_ANSWER_TYPES).optional().default('choice'),
  options: z.array(aiQuestionOptionSchema).optional().default([]),
  palettes: z.array(aiPaletteSchema).optional().default([]),
  isConflictResolution: z.boolean().optional().default(false),
  targetDetailKey: z.string().optional().default(''),
});

export const aiAnalyzeResponseSchema = z.object({
  requirements: z.array(aiRequirementSchema).min(1),
  conflicts: z.array(aiConflictSchema),
  questions: z.array(aiQuestionSchema).max(3),
  action: z.enum(['ask', 'draft']),
  understanding: z
    .object({
      projectType: z.string().optional().default('other'),
      projectTypeLabel: z.string().optional().default(''),
      industry: z.string().optional().default(''),
      goal: z.string().optional().default(''),
      users: z.string().optional().default(''),
      targetUsers: z.string().optional().default(''),
      clientLanguage: z.string().optional().default('English'),
      understoodSummary: z.string().optional().default(''),
      scopeChanged: z.boolean().optional().default(false),
      neededDetails: z
        .array(
          z.object({
            key: z.string(),
            label: z.string(),
            status: z.enum(['confirmed', 'unclear', 'missing', 'not_relevant']),
            note: z.string().optional().default(''),
          })
        )
        .optional()
        .default([]),
    })
    .nullable()
    .optional()
    .default(null),
  signals: z
    .object({
      hasClientQuestionToUs: z.boolean().optional().default(false),
      hasPriceOrLegalNegotiation: z.boolean().optional().default(false),
      hasStopRequest: z.boolean().optional().default(false),
    })
    .optional()
    .default({
      hasClientQuestionToUs: false,
      hasPriceOrLegalNegotiation: false,
      hasStopRequest: false,
    }),
  meta: z.object({
    mode: z.enum(['mock', 'live']),
    cached: z.boolean(),
    durationMs: z.number().nonnegative(),
  }),
});

export const aiDeveloperPackResponseSchema = z.object({
  batch: z.enum([
    'product_and_flows',
    'architecture_and_design',
    'delivery_and_traceability',
  ]),
  productAndFlows: z.record(z.any()).nullable().optional(),
  architectureAndDesign: z.record(z.any()).nullable().optional(),
  deliveryAndTraceability: z.record(z.any()).nullable().optional(),
  meta: z.object({
    mode: z.enum(['mock', 'live']),
    cached: z.boolean(),
    durationMs: z.number().nonnegative(),
  }),
});
