import mongoose from 'mongoose';

const briefVersionSchema = new mongoose.Schema(
  {
    project: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Project',
      required: true,
      index: true,
    },
    version: {
      type: Number,
      required: true,
      min: 1,
    },
    title: {
      type: String,
      default: '',
    },
    summary: {
      type: String,
      default: '',
    },
    sections: {
      type: mongoose.Schema.Types.Mixed,
      default: {},
    },
    confirmedChecklist: {
      type: [String],
      default: [],
    },
    openQuestions: {
      type: [String],
      default: [],
    },
    changeNote: {
      type: String,
      default: '',
    },
    createdBy: {
      type: String,
      enum: ['agent', 'developer'],
      default: 'agent',
    },
    approved: {
      type: Boolean,
      default: false,
    },
    structured: {
      type: mongoose.Schema.Types.Mixed,
      default: null,
    },
    developerPack: {
      status: {
        type: String,
        enum: ['idle', 'partial', 'completed', 'failed'],
        default: 'idle',
      },
      inputHash: {
        type: String,
        default: '',
      },
      batches: {
        product_and_flows: {
          type: String,
          enum: ['pending', 'completed', 'failed'],
          default: 'pending',
        },
        architecture_and_design: {
          type: String,
          enum: ['pending', 'completed', 'failed'],
          default: 'pending',
        },
        delivery_and_traceability: {
          type: String,
          enum: ['pending', 'completed', 'failed'],
          default: 'pending',
        },
      },
      failedBatch: {
        type: String,
        default: null,
      },
      error: {
        code: { type: String, default: null },
        message: { type: String, default: null },
        at: { type: Date, default: null },
      },
      data: {
        type: mongoose.Schema.Types.Mixed,
        default: null,
      },
      generatedAt: {
        type: Date,
        default: null,
      },
    },
  },
  {
    timestamps: true,
  }
);

briefVersionSchema.index({ project: 1, version: 1 }, { unique: true });

export const BriefVersion = mongoose.model('BriefVersion', briefVersionSchema);
