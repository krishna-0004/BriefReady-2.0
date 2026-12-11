import mongoose from 'mongoose';
import { Project } from '../models/Project.mjs';
import { Message } from '../models/Message.mjs';
import { Requirement } from '../models/Requirement.mjs';
import { BriefVersion } from '../models/BriefVersion.mjs';
import { Approval } from '../models/Approval.mjs';
import { AppError } from '../utils/AppError.mjs';
import {
  ensureProjectRequirements,
  migrateAllLegacyRequirementSlots,
  migrateLegacySlotsForProject,
} from './requirementService.mjs';

function assertValidObjectId(id) {
  if (!mongoose.Types.ObjectId.isValid(id)) {
    throw new AppError(404, 'PROJECT_NOT_FOUND', 'Project not found');
  }
}

export function formatProject(project) {
  const links = project.channelLinks || {};
  return {
    id: project._id.toString(),
    title: project.title,
    clientName: project.clientName,
    channel: project.channel,
    stage: project.stage,
    paused: Boolean(project.paused),
    aiConsent: {
      granted: Boolean(project.aiConsent?.granted),
      grantedAt: project.aiConsent?.grantedAt || null,
    },
    channelLinks: {
      telegramConnected: Boolean(links.telegramChatId),
      telegramChatId: links.telegramChatId || null,
      telegramInviteExpiresAt: links.telegramInviteExpiresAt || null,
      gmailConnected: Boolean(links.gmailThreadId),
      gmailThreadId: links.gmailThreadId || null,
      gmailSubject: links.gmailSubject || null,
      gmailClientEmail: links.gmailClientEmail || null,
      gmailLastSyncAt: links.gmailLastSyncAt || null,
    },
    lastDelivery: project.lastDelivery?.status ? project.lastDelivery : null,
    pendingQuestions: (project.pendingQuestions || []).map((q) => ({
      ...(typeof q.toObject === 'function' ? q.toObject() : q),
      slot: q.slot === 'booking_or_core_flow' ? 'core_flow' : q.slot,
      id: q.id === 'q-booking_or_core_flow' ? 'q-core_flow' : q.id,
    })),
    conflicts: (project.conflicts || []).map((c) => ({
      ...(typeof c.toObject === 'function' ? c.toObject() : c),
      slot: c.slot === 'booking_or_core_flow' ? 'core_flow' : c.slot,
    })),
    lastAiError: project.lastAiError?.code ? project.lastAiError : null,
    lastAiMode: project.lastAiMode || null,
    lastAiModeAt: project.lastAiModeAt || null,
    planningComplete: Boolean(project.planningComplete),
    projectUnderstanding: project.projectUnderstanding || null,
    autoClarify: project.autoClarify
      ? {
          enabled: Boolean(project.autoClarify.enabled),
          status: project.autoClarify.status || 'idle',
          pauseReason: project.autoClarify.pauseReason || null,
          pauseCode: project.autoClarify.pauseCode || null,
          confirmedRecipient: project.autoClarify.confirmedRecipient || null,
          consentConfirmedAt: project.autoClarify.consentConfirmedAt || null,
          questionsSentCount: project.autoClarify.questionsSentCount || 0,
          maxQuestions: project.autoClarify.maxQuestions || 10,
          awaitingReply: Boolean(project.autoClarify.awaitingReply),
          lastSentQuestionId: project.autoClarify.lastSentQuestionId || null,
          lastSentQuestionSlot: project.autoClarify.lastSentQuestionSlot || null,
          lastSentTargetKey: project.autoClarify.lastSentTargetKey || null,
          lastSentAt: project.autoClarify.lastSentAt || null,
          lastCheckedAt: project.autoClarify.lastCheckedAt || null,
          nextPollAt: project.autoClarify.nextPollAt || null,
          lastUnderstanding: project.autoClarify.lastUnderstanding || null,
          developerNotification: project.autoClarify.developerNotification?.message
            ? project.autoClarify.developerNotification
            : null,
          askedQuestions: (project.autoClarify.askedQuestions || []).slice(-20),
          activity: (project.autoClarify.activity || []).slice(-30),
        }
      : {
          enabled: false,
          status: 'idle',
          pauseReason: null,
          pauseCode: null,
          confirmedRecipient: null,
          consentConfirmedAt: null,
          questionsSentCount: 0,
          maxQuestions: 10,
          awaitingReply: false,
          lastSentQuestionId: null,
          lastSentQuestionSlot: null,
          lastSentTargetKey: null,
          lastSentAt: null,
          lastCheckedAt: null,
          nextPollAt: null,
          lastUnderstanding: null,
          developerNotification: null,
          askedQuestions: [],
          activity: [],
        },
    createdAt: project.createdAt,
    updatedAt: project.updatedAt,
  };
}

export async function listProjects(ownerId) {
  await migrateAllLegacyRequirementSlots();
  const projects = await Project.find({ owner: ownerId })
    .sort({ updatedAt: -1 })
    .lean();
  return projects.map(formatProject);
}

export async function createProject(
  ownerId,
  { title, clientName, channel, aiConsent }
) {
  const consentPayload = aiConsent
    ? { granted: true, grantedAt: new Date(), grantedBy: ownerId }
    : { granted: false, grantedAt: null, grantedBy: null };

  const project = await Project.create({
    owner: ownerId,
    title,
    clientName,
    channel,
    aiConsent: consentPayload,
  });

  await ensureProjectRequirements(project._id);
  return formatProject(project);
}

export async function getProjectById(ownerId, projectId) {
  assertValidObjectId(projectId);
  await migrateLegacySlotsForProject(projectId);
  const project = await Project.findOne({ _id: projectId, owner: ownerId }).lean();
  if (!project) {
    throw new AppError(404, 'PROJECT_NOT_FOUND', 'Project not found');
  }
  return formatProject(project);
}

export async function updateProjectById(ownerId, projectId, updates) {
  assertValidObjectId(projectId);
  const allowed = {};
  if (updates.title !== undefined) allowed.title = updates.title;
  if (updates.clientName !== undefined) allowed.clientName = updates.clientName;
  if (updates.paused !== undefined) allowed.paused = updates.paused;
  if (updates.aiConsent !== undefined) {
    allowed.aiConsent = updates.aiConsent
      ? { granted: true, grantedAt: new Date(), grantedBy: ownerId }
      : { granted: false, grantedAt: null, grantedBy: null };
  }

  const project = await Project.findOneAndUpdate(
    { _id: projectId, owner: ownerId },
    { $set: allowed },
    { new: true, runValidators: true }
  ).lean();

  if (!project) {
    throw new AppError(404, 'PROJECT_NOT_FOUND', 'Project not found');
  }
  return formatProject(project);
}

export async function recordProjectConsent(ownerId, projectId, granted) {
  return updateProjectById(ownerId, projectId, { aiConsent: granted });
}

export async function deleteProjectById(ownerId, projectId) {
  assertValidObjectId(projectId);
  const project = await Project.findOneAndDelete({
    _id: projectId,
    owner: ownerId,
  }).lean();

  if (!project) {
    throw new AppError(404, 'PROJECT_NOT_FOUND', 'Project not found');
  }

  await Promise.all([
    Message.deleteMany({ project: projectId }),
    Requirement.deleteMany({ project: projectId }),
    BriefVersion.deleteMany({ project: projectId }),
    Approval.deleteMany({ project: projectId }),
  ]);

  return { id: project._id.toString() };
}
