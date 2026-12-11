import { z } from 'zod';
import { PROJECT_CHANNELS, QUESTION_STATUSES } from '../models/Project.mjs';
import {
  REQUIREMENT_ANSWER_TYPES,
  REQUIREMENT_GROUPS,
  REQUIREMENT_IMPORTANCES,
  REQUIREMENT_SLOTS,
  REQUIREMENT_STATUSES,
} from '../models/Requirement.mjs';

export const createProjectSchema = z.object({
  title: z
    .string({ required_error: 'Project title is required' })
    .trim()
    .min(1, 'Project title is required')
    .max(160, 'Project title must be at most 160 characters'),
  clientName: z
    .string({ required_error: 'Client name is required' })
    .trim()
    .min(1, 'Client name is required')
    .max(120, 'Client name must be at most 120 characters'),
  channel: z.enum(PROJECT_CHANNELS).default('manual'),
  aiConsent: z.boolean().optional(),
});

export const updateProjectSchema = z
  .object({
    title: z
      .string()
      .trim()
      .min(1, 'Project title cannot be empty')
      .max(160, 'Project title must be at most 160 characters')
      .optional(),
    clientName: z
      .string()
      .trim()
      .min(1, 'Client name cannot be empty')
      .max(120, 'Client name must be at most 120 characters')
      .optional(),
    paused: z.boolean().optional(),
    aiConsent: z.boolean().optional(),
  })
  .refine((data) => Object.keys(data).length > 0, {
    message:
      'At least one field (title, clientName, paused, or aiConsent) must be provided',
  });

export const consentSchema = z.object({
  granted: z.boolean({ required_error: 'granted boolean is required' }),
});

export const createMessageSchema = z.object({
  sender: z.enum(['client', 'developer']).default('client'),
  channel: z.enum(PROJECT_CHANNELS).optional(),
  // Preserve original text character-for-character (do NOT trim)
  text: z
    .string({ required_error: 'Message text is required' })
    .min(1, 'Message text cannot be empty')
    .max(20000, 'Message text is too long')
    .refine((val) => val.trim().length > 0, {
      message: 'Message text cannot be whitespace only',
    }),
  externalId: z.string().trim().min(1).max(255).nullable().optional(),
  sentAt: z.string().datetime().optional(),
});

export const createRequirementSchema = z.object({
  label: z.string().trim().min(1, 'Label is required').max(160),
  group: z.enum(REQUIREMENT_GROUPS).default('features'),
  whyItMatters: z.string().trim().max(400).optional().default('Added manually by developer'),
  importance: z.enum(REQUIREMENT_IMPORTANCES).default('should'),
  answerType: z.enum(REQUIREMENT_ANSWER_TYPES).default('text'),
  value: z.string().max(4000).optional().default(''),
  status: z.enum(REQUIREMENT_STATUSES).optional().default('missing'),
});

export const updateRequirementSchema = z
  .object({
    label: z.string().trim().min(1).max(160).optional(),
    group: z.enum(REQUIREMENT_GROUPS).optional(),
    whyItMatters: z.string().trim().max(400).optional(),
    importance: z.enum(REQUIREMENT_IMPORTANCES).optional(),
    answerType: z.enum(REQUIREMENT_ANSWER_TYPES).optional(),
    value: z.string().max(4000).optional(),
    status: z.enum(REQUIREMENT_STATUSES).optional(),
    deferred: z.boolean().optional(),
    resolveConflict: z.boolean().optional(),
    confirmDelegated: z.boolean().optional(),
    changeNote: z.string().trim().max(300).optional(),
  })
  .refine((data) => Object.keys(data).length > 0, {
    message: 'At least one requirement field must be provided',
  });

const normalizedSlotSchema = z.preprocess(
  (val) => (val === 'booking_or_core_flow' ? 'core_flow' : val || 'features'),
  z.string().min(1)
);

const questionItemInputSchema = z.object({
  id: z.string().trim().min(1),
  targetItemId: z.string().optional().default(''),
  targetItemLabel: z.string().optional().default(''),
  group: z.enum(REQUIREMENT_GROUPS).optional().default('features'),
  slot: normalizedSlotSchema.optional().default('features'),
  text: z.string().trim().min(1).max(1000),
  whyItMatters: z.string().trim().max(500).optional().default(''),
  reason: z.string().trim().max(500).optional().default(''),
  impact: z.number().int().min(0).max(150).optional().default(50),
  answerType: z.enum(REQUIREMENT_ANSWER_TYPES).optional().default('choice'),
  options: z.array(z.any()).optional().default([]),
  palettes: z.array(z.any()).optional().default([]),
  isConflictResolution: z.boolean().optional().default(false),
  approved: z.boolean().optional().default(false),
  status: z.enum(QUESTION_STATUSES).optional().default('pending'),
  sentAt: z.string().nullable().optional(),
  sentChannel: z.enum(['telegram', 'gmail', 'manual']).nullable().optional(),
  sentRecipient: z.string().nullable().optional(),
});

export const updateQuestionsSchema = z
  .object({
    questions: z.array(questionItemInputSchema).max(20).optional(),
    action: z.enum(['approve', 'unapprove', 'copy', 'send']).optional(),
    questionIds: z.array(z.string().trim().min(1)).optional(),
  })
  .refine(
    (data) => data.questions !== undefined || data.action !== undefined,
    {
      message: 'Provide questions list and/or an action (approve, copy, send)',
    }
  );

export const updateBriefSchema = z
  .object({
    title: z.string().trim().min(1).max(200).optional(),
    summary: z.string().max(5000).optional(),
    sections: z
      .object({
        scope: z.string().max(4000).optional(),
        deliverables: z.string().max(4000).optional(),
        pages: z.string().max(4000).optional(),
        design: z.string().max(4000).optional(),
        content: z.string().max(4000).optional(),
        budget: z.string().max(4000).optional(),
        deadline: z.string().max(4000).optional(),
        constraints: z.string().max(4000).optional(),
        responsibilities: z.string().max(4000).optional(),
        acceptance: z.string().max(4000).optional(),
      })
      .optional(),
    confirmedChecklist: z.array(z.string().trim().min(1)).max(50).optional(),
    openQuestions: z.array(z.string().trim().min(1)).max(20).optional(),
    changeNote: z.string().trim().min(1).max(300).optional(),
  })
  .refine(
    (data) =>
      data.title !== undefined ||
      data.summary !== undefined ||
      data.sections !== undefined ||
      data.confirmedChecklist !== undefined ||
      data.openQuestions !== undefined,
    {
      message: 'At least one brief field must be provided',
    }
  );

export const approveBriefSchema = z.object({
  version: z.coerce.number().int().min(1),
  clientIdentifier: z
    .string({ required_error: 'Client name or channel ID is required' })
    .trim()
    .min(1, 'Client name or channel ID is required')
    .max(160),
  confirmationText: z.string().trim().max(2000).optional().default(''),
  method: z.enum(PROJECT_CHANNELS).optional(),
  status: z.enum(['approved', 'changes_requested']).default('approved'),
  approvedAt: z.string().datetime().optional(),
});

export const generateDeveloperPackSchema = z.object({
  version: z.coerce.number().int().min(1).optional(),
  batch: z
    .enum([
      'product_and_flows',
      'architecture_and_design',
      'delivery_and_traceability',
    ])
    .optional(),
  force: z.boolean().optional().default(false),
});
