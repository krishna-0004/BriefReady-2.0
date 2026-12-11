import mongoose from 'mongoose';

export const REQUIREMENT_GROUPS = [
  'goal_and_users',
  'features',
  'user_flow',
  'pages_or_screens',
  'design',
  'content_and_data',
  'integrations',
  'technical_and_platform',
  'budget',
  'deadline',
  'acceptance',
  'support_and_maintenance',
];

export const GROUP_LABELS = {
  goal_and_users: 'Goal and users',
  features: 'Features',
  user_flow: 'User flow',
  pages_or_screens: 'Pages or screens',
  design: 'Design',
  content_and_data: 'Content and data',
  integrations: 'Integrations',
  technical_and_platform: 'Technical and platform',
  budget: 'Budget',
  deadline: 'Deadline',
  acceptance: 'Acceptance',
  support_and_maintenance: 'Support and maintenance',
};

export const REQUIREMENT_SLOTS = [
  'features',
  'core_flow',
  'deliverables',
  'pages',
  'design',
  'content_ownership',
  'budget',
  'deadline',
  'constraints',
  'responsibilities',
  'acceptance',
];

export const LEGACY_SLOT_TO_GROUP = {
  features: 'features',
  core_flow: 'user_flow',
  booking_or_core_flow: 'user_flow',
  deliverables: 'goal_and_users',
  pages: 'pages_or_screens',
  design: 'design',
  content_ownership: 'content_and_data',
  budget: 'budget',
  deadline: 'deadline',
  constraints: 'technical_and_platform',
  responsibilities: 'support_and_maintenance',
  acceptance: 'acceptance',
};

export const GROUP_TO_LEGACY_SLOT = {
  goal_and_users: 'deliverables',
  features: 'features',
  user_flow: 'core_flow',
  pages_or_screens: 'pages',
  design: 'design',
  content_and_data: 'content_ownership',
  integrations: 'constraints',
  technical_and_platform: 'constraints',
  budget: 'budget',
  deadline: 'deadline',
  acceptance: 'acceptance',
  support_and_maintenance: 'responsibilities',
};

export const REQUIREMENT_IMPORTANCES = ['must', 'should', 'optional'];
export const REQUIREMENT_ANSWER_TYPES = [
  'text',
  'choice',
  'multi-choice',
  'date',
  'money',
  'number',
];
export const REQUIREMENT_STATUSES = [
  'confirmed',
  'unclear',
  'missing',
  'delegated',
  'not_relevant',
  'suggested',
];

const sourceQuoteSchema = new mongoose.Schema(
  {
    messageId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Message',
      required: true,
    },
    quote: {
      type: String,
      required: true,
    },
  },
  { _id: false }
);

const editHistoryEntrySchema = new mongoose.Schema(
  {
    editedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    changedFields: {
      type: [String],
      default: [],
    },
    previous: {
      type: mongoose.Schema.Types.Mixed,
      default: {},
    },
    next: {
      type: mongoose.Schema.Types.Mixed,
      default: {},
    },
    note: {
      type: String,
      default: '',
    },
    changedAt: {
      type: Date,
      default: Date.now,
      required: true,
    },
  },
  { _id: false }
);

const conflictValueSchema = new mongoose.Schema(
  {
    value: { type: String, default: '' },
    messageId: { type: String, default: '' },
    quote: { type: String, default: '' },
  },
  { _id: false }
);

const requirementSchema = new mongoose.Schema(
  {
    project: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Project',
      required: true,
      index: true,
    },
    itemKey: {
      type: String,
      default: '',
    },
    group: {
      type: String,
      enum: REQUIREMENT_GROUPS,
    },
    slot: {
      type: String,
      default: 'features',
    },
    label: {
      type: String,
      required: true,
      trim: true,
    },
    whyItMatters: {
      type: String,
      default: '',
    },
    importance: {
      type: String,
      enum: REQUIREMENT_IMPORTANCES,
      default: 'should',
    },
    answerType: {
      type: String,
      enum: REQUIREMENT_ANSWER_TYPES,
      default: 'text',
    },
    order: {
      type: Number,
      default: 0,
    },
    value: {
      type: String,
      default: '',
    },
    status: {
      type: String,
      enum: REQUIREMENT_STATUSES,
      default: 'missing',
      required: true,
    },
    sources: {
      type: [sourceQuoteSchema],
      default: [],
    },
    answeredQuestion: {
      type: mongoose.Schema.Types.Mixed,
      default: null,
    },
    options: {
      type: [mongoose.Schema.Types.Mixed],
      default: [],
    },
    palettes: {
      type: [mongoose.Schema.Types.Mixed],
      default: [],
    },
    needsReview: {
      type: Boolean,
      default: false,
    },
    conflict: {
      type: Boolean,
      default: false,
    },
    conflictValues: {
      type: [conflictValueSchema],
      default: [],
    },
    deferred: {
      type: Boolean,
      default: false,
    },
    editedByDeveloper: {
      type: Boolean,
      default: false,
    },
    editHistory: {
      type: [editHistoryEntrySchema],
      default: [],
    },
  },
  {
    timestamps: true,
  }
);

requirementSchema.index({ project: 1, itemKey: 1 });
requirementSchema.index({ project: 1, slot: 1 });
requirementSchema.index({ project: 1, status: 1 });

export const Requirement = mongoose.model('Requirement', requirementSchema);
