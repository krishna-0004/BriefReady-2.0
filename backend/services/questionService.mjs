import mongoose from 'mongoose';
import { Project } from '../models/Project.mjs';
import { AppError } from '../utils/AppError.mjs';

export async function listQuestions(ownerId, projectId) {
  if (!mongoose.Types.ObjectId.isValid(projectId)) {
    throw new AppError(404, 'PROJECT_NOT_FOUND', 'Project not found');
  }
  const project = await Project.findOne({ _id: projectId, owner: ownerId }).lean();
  if (!project) {
    throw new AppError(404, 'PROJECT_NOT_FOUND', 'Project not found');
  }
  return project.pendingQuestions || [];
}

export async function updateQuestions(ownerId, projectId, body) {
  if (!mongoose.Types.ObjectId.isValid(projectId)) {
    throw new AppError(404, 'PROJECT_NOT_FOUND', 'Project not found');
  }
  const project = await Project.findOne({ _id: projectId, owner: ownerId });
  if (!project) {
    throw new AppError(404, 'PROJECT_NOT_FOUND', 'Project not found');
  }

  let questions = (project.pendingQuestions || []).map((q) =>
    typeof q.toObject === 'function' ? q.toObject() : { ...q }
  );

  // Replace / edit / reorder / remove if explicit questions array is supplied
  if (body.questions !== undefined) {
    const existingById = new Map(questions.map((q) => [q.id, q]));
    questions = body.questions.map((item) => {
      const prev = existingById.get(item.id);
      const textChanged =
        prev && (item.text || '').trim() !== (prev.text || '').trim();

      // Editing an existing approved/copied/sent question returns it to Draft
      if (textChanged) {
        return {
          id: item.id,
          targetItemId: item.targetItemId ?? prev?.targetItemId ?? '',
          targetItemLabel: item.targetItemLabel ?? prev?.targetItemLabel ?? '',
          group: item.group ?? prev?.group ?? 'features',
          slot: item.slot ?? prev?.slot ?? 'features',
          text: item.text,
          whyItMatters: item.whyItMatters ?? prev?.whyItMatters ?? '',
          reason: item.reason ?? prev?.reason ?? '',
          impact: item.impact ?? prev?.impact ?? 50,
          answerType: item.answerType ?? prev?.answerType ?? 'choice',
          options: item.options ?? prev?.options ?? [],
          palettes: item.palettes ?? prev?.palettes ?? [],
          isConflictResolution: item.isConflictResolution ?? prev?.isConflictResolution ?? false,
          approved: false,
          status: 'pending',
          copiedAt: null,
          sentAt: null,
          sentChannel: null,
          sentRecipient: null,
        };
      }

      const explicitApproved =
        typeof item.approved === 'boolean' ? item.approved : null;
      const nextApproved =
        explicitApproved !== null
          ? explicitApproved
          : item.status === 'approved' ||
              item.status === 'copied' ||
              item.status === 'sent'
            ? true
            : prev?.approved || false;

      let nextStatus = item.status || prev?.status || 'pending';
      if (!nextApproved && nextStatus !== 'pending') {
        nextStatus = 'pending';
      } else if (nextApproved && nextStatus === 'pending') {
        nextStatus = 'approved';
      }

      return {
        id: item.id,
        targetItemId: item.targetItemId ?? prev?.targetItemId ?? '',
        targetItemLabel: item.targetItemLabel ?? prev?.targetItemLabel ?? '',
        group: item.group ?? prev?.group ?? 'features',
        slot: item.slot ?? prev?.slot ?? 'features',
        text: item.text,
        whyItMatters: item.whyItMatters ?? prev?.whyItMatters ?? '',
        reason: item.reason ?? prev?.reason ?? '',
        impact: item.impact ?? prev?.impact ?? 50,
        answerType: item.answerType ?? prev?.answerType ?? 'choice',
        options: item.options ?? prev?.options ?? [],
        palettes: item.palettes ?? prev?.palettes ?? [],
        isConflictResolution: item.isConflictResolution ?? prev?.isConflictResolution ?? false,
        approved: nextApproved,
        status: nextStatus,
        copiedAt:
          nextStatus === 'copied'
            ? prev?.copiedAt || new Date()
            : prev?.copiedAt || null,
        sentAt:
          nextStatus === 'sent'
            ? prev?.sentAt || new Date()
            : null,
        sentChannel: nextStatus === 'sent' ? prev?.sentChannel || null : null,
        sentRecipient: nextStatus === 'sent' ? prev?.sentRecipient || null : null,
      };
    });
  }

  // Apply workflow action (approve, unapprove, copy, send)
  if (body.action) {
    const targetSet =
      body.questionIds && body.questionIds.length > 0
        ? new Set(body.questionIds)
        : null;
    const now = new Date();

    questions = questions.map((q) => {
      if (targetSet && !targetSet.has(q.id)) {
        return q;
      }
      if (body.action === 'approve') {
        return {
          ...q,
          approved: true,
          status: q.status === 'sent' ? 'sent' : 'approved',
        };
      }
      if (body.action === 'unapprove') {
        return {
          ...q,
          approved: false,
          status: 'pending',
          sentAt: null,
          sentChannel: null,
          sentRecipient: null,
        };
      }
      if (body.action === 'copy') {
        return {
          ...q,
          approved: true,
          status: q.status === 'sent' ? 'sent' : 'copied',
          copiedAt: q.copiedAt || now,
        };
      }
      if (body.action === 'send') {
        return {
          ...q,
          approved: true,
          status: 'sent',
          sentAt: q.sentAt || now,
          sentChannel: q.sentChannel || 'manual',
        };
      }
      return q;
    });

    if (body.action === 'copy' || body.action === 'send') {
      project.stage = 'wait';
    }
  } else if (
    questions.some((q) => q.status === 'copied' || q.status === 'sent')
  ) {
    project.stage = 'wait';
  }

  project.pendingQuestions = questions;
  if (
    body.action === 'copy' ||
    body.action === 'send' ||
    questions.some((q) => q.status === 'copied' || q.status === 'sent')
  ) {
    const existingIds = new Set(
      (project.askedQuestionHistory || []).map((aq) => aq.questionId)
    );
    for (const q of questions) {
      if ((q.status === 'copied' || q.status === 'sent') && !existingIds.has(q.id)) {
        project.askedQuestionHistory.push({
          questionId: q.id,
          targetItemId: q.targetItemId || '',
          targetLabel: q.targetItemLabel || '',
          text: q.text,
          options: q.options || [],
          palettes: q.palettes || [],
          answered: false,
          askedAt: new Date(),
        });
        existingIds.add(q.id);
      }
    }
    if (project.askedQuestionHistory.length > 50) {
      project.askedQuestionHistory = project.askedQuestionHistory.slice(-50);
    }
  }
  await project.save();

  return {
    questions: project.pendingQuestions,
    stage: project.stage,
  };
}
