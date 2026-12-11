import mongoose from 'mongoose';
import { Message, normalizeMessageText } from '../models/Message.mjs';
import { Project } from '../models/Project.mjs';
import { AppError } from '../utils/AppError.mjs';
import { logError, logInfo } from '../utils/logger.mjs';
import { runProjectAnalysis } from './analyzeService.mjs';

export function formatMessage(msg) {
  return {
    id: msg._id.toString(),
    project: msg.project.toString(),
    sender: msg.sender,
    channel: msg.channel,
    text: msg.text,
    rawText: msg.rawText || null,
    externalId: msg.externalId || null,
    sentAt: msg.sentAt,
    createdAt: msg.createdAt,
  };
}

export async function listMessages(ownerId, projectId) {
  if (!mongoose.Types.ObjectId.isValid(projectId)) {
    throw new AppError(404, 'PROJECT_NOT_FOUND', 'Project not found');
  }
  const project = await Project.findOne({ _id: projectId, owner: ownerId }).lean();
  if (!project) {
    throw new AppError(404, 'PROJECT_NOT_FOUND', 'Project not found');
  }

  const messages = await Message.find({ project: projectId })
    .sort({ sentAt: 1, _id: 1 })
    .lean();

  return messages.map(formatMessage);
}

export async function createMessage(ownerId, projectId, body, options = {}) {
  if (!mongoose.Types.ObjectId.isValid(projectId)) {
    throw new AppError(404, 'PROJECT_NOT_FOUND', 'Project not found');
  }
  const project = await Project.findOne({ _id: projectId, owner: ownerId });
  if (!project) {
    throw new AppError(404, 'PROJECT_NOT_FOUND', 'Project not found');
  }

  const channel = body.channel || project.channel || 'manual';
  const externalId = body.externalId ?? null;
  const normalizedText = normalizeMessageText(body.text);

  if (externalId) {
    const existing = await Message.findOne({
      project: projectId,
      channel,
      externalId,
    }).lean();
    if (existing) {
      logInfo('message_deduplicated', {
        projectId,
        messageId: existing._id.toString(),
        channel,
      });
      return {
        message: formatMessage(existing),
        duplicate: true,
        analysis: { skipped: true, reason: 'duplicate' },
      };
    }
  }

  // Reject duplicate messages in the same project comparing trimmed, whitespace-normalised text
  if (normalizedText) {
    const projectMessages = await Message.find(
      { project: projectId },
      { text: 1, normalizedText: 1 }
    ).lean();
    const duplicateByText = projectMessages.find(
      (m) => (m.normalizedText || normalizeMessageText(m.text)) === normalizedText
    );
    if (duplicateByText) {
      logInfo('message_deduplicated', {
        projectId,
        messageId: duplicateByText._id.toString(),
        channel,
        reason: 'duplicate_text',
      });
      if (!externalId) {
        throw new AppError(
          409,
          'DUPLICATE_MESSAGE',
          'Duplicate message: this exact text has already been added to this project.'
        );
      }
      const existingFull = await Message.findById(duplicateByText._id).lean();
      return {
        message: formatMessage(existingFull),
        duplicate: true,
        analysis: { skipped: true, reason: 'duplicate' },
      };
    }
  }

  let saved;
  try {
    saved = await Message.create({
      project: projectId,
      sender: body.sender || 'client',
      channel,
      // Store original text verbatim without trimming
      text: body.text,
      normalizedText,
      manualDedupKey: externalId ? null : normalizedText,
      rawText: body.rawText || null,
      externalId,
      sentAt: body.sentAt ? new Date(body.sentAt) : new Date(),
    });
  } catch (err) {
    if (err?.code === 11000 && externalId) {
      const existing = await Message.findOne({
        project: projectId,
        channel,
        externalId,
      }).lean();
      if (existing) {
        return {
          message: formatMessage(existing),
          duplicate: true,
          analysis: { skipped: true, reason: 'duplicate' },
        };
      }
    }
    if (err?.code === 11000 && !externalId) {
      throw new AppError(
        409,
        'DUPLICATE_MESSAGE',
        'Duplicate message: this exact text has already been added to this project.'
      );
    }
    throw err;
  }

  logInfo('message_saved', {
    projectId,
    messageId: saved._id.toString(),
    channel,
  });

  // Developer messages are saved without triggering client requirement extraction
  if (saved.sender !== 'client') {
    return {
      message: formatMessage(saved),
      duplicate: false,
      analysis: { skipped: true, reason: 'developer_message' },
    };
  }

  if (options.skipAutoAnalyze) {
    return {
      message: formatMessage(saved),
      duplicate: false,
      analysis: { skipped: true, reason: 'deferred_batch' },
    };
  }

  if (project.paused) {
    if (project.stage === 'wait') {
      project.stage = 'review';
      await project.save();
    }
    return {
      message: formatMessage(saved),
      duplicate: false,
      analysis: { skipped: true, reason: 'paused' },
    };
  }

  if (!project.aiConsent?.granted) {
    if (project.stage === 'wait') {
      project.stage = 'review';
      await project.save();
    }
    return {
      message: formatMessage(saved),
      duplicate: false,
      analysis: { skipped: true, reason: 'no_consent' },
    };
  }

  // Trigger one analysis; a failed analysis never loses the saved message
  try {
    const analysis = await runProjectAnalysis(ownerId, projectId);
    if (analysis.aiUnavailable && project.stage === 'wait') {
      await Project.updateOne({ _id: projectId }, { $set: { stage: 'review' } });
    }
    return {
      message: formatMessage(saved),
      duplicate: false,
      analysis,
    };
  } catch (err) {
    logError('message_triggered_analysis_failed', {
      projectId,
      messageId: saved._id.toString(),
      errorCode: err?.code || 'INTERNAL_ERROR',
    });
    if (project.stage === 'wait') {
      await Project.updateOne({ _id: projectId }, { $set: { stage: 'review' } });
    }
    return {
      message: formatMessage(saved),
      duplicate: false,
      analysis: {
        skipped: false,
        aiUnavailable: true,
        error: {
          code: err?.code || 'INTERNAL_ERROR',
          message: err?.message || 'Analysis failed',
        },
      },
    };
  }
}
