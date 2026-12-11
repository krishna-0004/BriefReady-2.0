import mongoose from 'mongoose';
import { PROJECT_CHANNELS } from './Project.mjs';

export const MESSAGE_SENDERS = ['client', 'developer', 'system'];

export function normalizeMessageText(text) {
  return (text || '').trim().replace(/\s+/g, ' ');
}

const messageSchema = new mongoose.Schema(
  {
    project: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Project',
      required: true,
      index: true,
    },
    sender: {
      type: String,
      enum: MESSAGE_SENDERS,
      required: true,
    },
    channel: {
      type: String,
      enum: PROJECT_CHANNELS,
      required: true,
    },
    text: {
      type: String,
      required: true,
    },
    normalizedText: {
      type: String,
      default: null,
    },
    manualDedupKey: {
      type: String,
      default: null,
    },
    rawText: {
      type: String,
      default: null,
    },
    externalId: {
      type: String,
      default: null,
    },
    sentAt: {
      type: Date,
      default: Date.now,
      required: true,
    },
  },
  {
    timestamps: true,
  }
);

messageSchema.index({ project: 1, sentAt: 1 });
messageSchema.index(
  { project: 1, channel: 1, externalId: 1 },
  {
    unique: true,
    partialFilterExpression: { externalId: { $type: 'string' } },
  }
);
messageSchema.index(
  { project: 1, manualDedupKey: 1 },
  {
    unique: true,
    partialFilterExpression: { manualDedupKey: { $type: 'string' } },
  }
);

export const Message = mongoose.model('Message', messageSchema);
