import mongoose from 'mongoose';

export const PROJECT_CHANNELS = ['manual', 'telegram', 'gmail'];
export const PROJECT_STAGES = ['input', 'analyse', 'review', 'wait', 'approve'];
export const QUESTION_STATUSES = ['pending', 'approved', 'copied', 'sent', 'answered'];

const questionOptionSchema = new mongoose.Schema(
  {
    id: { type: String, required: true },
    label: { type: String, required: true },
    description: { type: String, default: '' },
    isOther: { type: Boolean, default: false },
  },
  { _id: false }
);

const colorPaletteSchema = new mongoose.Schema(
  {
    name: { type: String, required: true },
    colorNames: { type: [String], default: [] },
    hexCodes: { type: [String], default: [] },
  },
  { _id: false }
);

const pendingQuestionSchema = new mongoose.Schema(
  {
    id: { type: String, required: true },
    targetItemId: { type: String, default: '' },
    targetItemLabel: { type: String, default: '' },
    group: { type: String, default: 'features' },
    slot: { type: String, default: 'features' },
    text: { type: String, required: true },
    whyItMatters: { type: String, default: '' },
    reason: { type: String, default: '' },
    impact: { type: Number, default: 0 },
    answerType: { type: String, default: 'choice' },
    options: { type: [questionOptionSchema], default: [] },
    palettes: { type: [colorPaletteSchema], default: [] },
    isConflictResolution: { type: Boolean, default: false },
    approved: { type: Boolean, default: false },
    status: {
      type: String,
      enum: QUESTION_STATUSES,
      default: 'pending',
    },
    copiedAt: { type: Date, default: null },
    sentAt: { type: Date, default: null },
    sentChannel: { type: String, enum: ['telegram', 'gmail', 'manual', null], default: null },
    sentRecipient: { type: String, default: null },
  },
  { _id: false }
);

const conflictValueSchema = new mongoose.Schema(
  {
    value: { type: String, required: true },
    messageId: { type: String, required: true },
    quote: { type: String, required: true },
  },
  { _id: false }
);

const projectConflictSchema = new mongoose.Schema(
  {
    slot: { type: String, required: true },
    values: { type: [conflictValueSchema], default: [] },
  },
  { _id: false }
);

const deliveryRecordSchema = new mongoose.Schema(
  {
    id: { type: String, default: null },
    channel: { type: String, enum: PROJECT_CHANNELS, default: null },
    type: { type: String, enum: ['questions', 'brief_pdf'], default: null },
    recipient: { type: String, default: null },
    status: { type: String, enum: ['sent', 'failed'], default: null },
    version: { type: Number, default: null },
    errorCode: { type: String, default: null },
    errorMessage: { type: String, default: null },
    sentAt: { type: Date, default: null },
  },
  { _id: false }
);

const projectSchema = new mongoose.Schema(
  {
    owner: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    title: {
      type: String,
      required: true,
      trim: true,
      minlength: 1,
      maxlength: 160,
    },
    clientName: {
      type: String,
      required: true,
      trim: true,
      minlength: 1,
      maxlength: 120,
    },
    channel: {
      type: String,
      enum: PROJECT_CHANNELS,
      default: 'manual',
      required: true,
    },
    channelLinks: {
      telegramChatId: { type: String, default: null, index: true },
      telegramInviteToken: { type: String, default: null },
      telegramInviteExpiresAt: { type: Date, default: null },
      telegramInviteUsedAt: { type: Date, default: null },
      telegramProcessedUpdateIds: { type: [Number], default: [] },
      gmailThreadId: { type: String, default: null },
      gmailSubject: { type: String, default: null },
      gmailClientEmail: { type: String, default: null },
      gmailLastSyncAt: { type: Date, default: null },
    },
    aiConsent: {
      granted: { type: Boolean, default: false },
      grantedAt: { type: Date, default: null },
      grantedBy: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User',
        default: null,
      },
    },
    stage: {
      type: String,
      enum: PROJECT_STAGES,
      default: 'input',
      required: true,
    },
    paused: {
      type: Boolean,
      default: false,
    },
    analysisInProgress: {
      type: Boolean,
      default: false,
    },
    analysisStartedAt: {
      type: Date,
      default: null,
    },
    sendingInProgress: {
      type: Boolean,
      default: false,
    },
    lastAiError: {
      code: { type: String, default: null },
      message: { type: String, default: null },
      at: { type: Date, default: null },
    },
    lastAiMode: {
      type: String,
      enum: ['live', 'mock', 'fallback', null],
      default: null,
    },
    lastAiModeAt: {
      type: Date,
      default: null,
    },
    lastDelivery: {
      type: deliveryRecordSchema,
      default: () => ({}),
    },
    pendingQuestions: {
      type: [pendingQuestionSchema],
      default: [],
    },
    conflicts: {
      type: [projectConflictSchema],
      default: [],
    },
    lastAnalyzedHash: {
      type: String,
      default: null,
    },
    planningComplete: {
      type: Boolean,
      default: false,
    },
    projectUnderstanding: {
      type: mongoose.Schema.Types.Mixed,
      default: null,
    },
    askedQuestionHistory: {
      type: [
        new mongoose.Schema(
          {
            questionId: { type: String, required: true },
            targetItemId: { type: String, default: '' },
            targetLabel: { type: String, default: '' },
            text: { type: String, required: true },
            options: { type: [questionOptionSchema], default: [] },
            palettes: { type: [colorPaletteSchema], default: [] },
            answered: { type: Boolean, default: false },
            askedAt: { type: Date, default: Date.now },
          },
          { _id: false }
        ),
      ],
      default: [],
    },
    autoClarify: {
      enabled: { type: Boolean, default: false },
      status: {
        type: String,
        enum: ['idle', 'analysing', 'waiting', 'paused', 'complete'],
        default: 'idle',
      },
      pauseReason: { type: String, default: null },
      pauseCode: { type: String, default: null },
      confirmedRecipient: { type: String, default: null },
      consentConfirmedAt: { type: Date, default: null },
      questionsSentCount: { type: Number, default: 0 },
      maxQuestions: { type: Number, default: 10 },
      awaitingReply: { type: Boolean, default: false },
      lastSentQuestionId: { type: String, default: null },
      lastSentQuestionSlot: { type: String, default: null },
      lastSentTargetKey: { type: String, default: null },
      lastSentAt: { type: Date, default: null },
      lastCheckedAt: { type: Date, default: null },
      nextPollAt: { type: Date, default: null },
      processedGmailMessageIds: { type: [String], default: [] },
      unclearCountsByTarget: { type: mongoose.Schema.Types.Mixed, default: {} },
      askedQuestions: {
        type: [
          new mongoose.Schema(
            {
              questionId: { type: String, required: true },
              slot: { type: String, required: true },
              targetDetailKey: { type: String, default: '' },
              text: { type: String, required: true },
              sentAt: { type: Date, default: Date.now, required: true },
              gmailMessageId: { type: String, default: null },
            },
            { _id: false }
          ),
        ],
        default: [],
      },
      pollingInProgress: { type: Boolean, default: false },
      pollStartedAt: { type: Date, default: null },
      lastUnderstanding: { type: mongoose.Schema.Types.Mixed, default: null },
      developerNotification: {
        title: { type: String, default: null },
        message: { type: String, default: null },
        severity: { type: String, default: null },
        createdAt: { type: Date, default: null },
      },
      activity: {
        type: [
          new mongoose.Schema(
            {
              type: { type: String, required: true },
              message: { type: String, required: true },
              meta: { type: mongoose.Schema.Types.Mixed, default: {} },
              at: { type: Date, default: Date.now, required: true },
            },
            { _id: false }
          ),
        ],
        default: [],
      },
    },
  },
  {
    timestamps: true,
  }
);

projectSchema.index({ owner: 1, updatedAt: -1 });
projectSchema.index({ owner: 1, _id: 1 });
projectSchema.index({ 'autoClarify.enabled': 1, 'autoClarify.nextPollAt': 1 });

export const Project = mongoose.model('Project', projectSchema);
