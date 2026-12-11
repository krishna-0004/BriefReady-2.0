import mongoose from 'mongoose';
import { PROJECT_CHANNELS } from './Project.mjs';

const approvalSchema = new mongoose.Schema(
  {
    project: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Project',
      required: true,
      index: true,
    },
    briefVersion: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'BriefVersion',
      required: true,
    },
    version: {
      type: Number,
      required: true,
      min: 1,
    },
    clientIdentifier: {
      type: String,
      required: true,
      trim: true,
    },
    method: {
      type: String,
      enum: PROJECT_CHANNELS,
      required: true,
    },
    status: {
      type: String,
      enum: ['approved', 'changes_requested'],
      default: 'approved',
      required: true,
    },
    confirmationText: {
      type: String,
      default: '',
    },
    verified: {
      type: Boolean,
      default: false,
    },
    active: {
      type: Boolean,
      default: true,
    },
    invalidatedAt: {
      type: Date,
      default: null,
    },
    invalidatedByVersion: {
      type: Number,
      default: null,
    },
    approvedAt: {
      type: Date,
      default: Date.now,
      required: true,
    },
  },
  {
    timestamps: true,
  }
);

approvalSchema.index({ project: 1, version: 1 });
approvalSchema.index({ project: 1, approvedAt: -1 });

export const Approval = mongoose.model('Approval', approvalSchema);
