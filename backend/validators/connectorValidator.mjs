import { z } from 'zod';

export const sendConnectorSchema = z.object({
  type: z.enum(['questions', 'brief_pdf']),
  confirmRecipient: z
    .string({ required_error: 'Recipient confirmation is required' })
    .trim()
    .min(1, 'Recipient confirmation is required'),
  version: z.coerce.number().int().min(1).optional(),
});

export const selectGmailThreadSchema = z.object({
  threadId: z
    .string({ required_error: 'threadId is required' })
    .trim()
    .min(1, 'threadId is required'),
});

export const enableAutoClarifySchema = z.object({
  confirmRecipient: z
    .string({ required_error: 'Recipient email confirmation is required' })
    .trim()
    .min(1, 'Recipient email confirmation is required'),
  consentGranted: z.literal(true, {
    errorMap: () => ({
      message: 'Explicit consent is required to enable Auto Clarify',
    }),
  }),
});
