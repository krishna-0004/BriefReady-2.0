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
  },
  {
    timestamps: true,
  }
);

briefVersionSchema.index({ project: 1, version: 1 }, { unique: true });

export const BriefVersion = mongoose.model('BriefVersion', briefVersionSchema);
