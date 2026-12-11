import crypto from 'node:crypto';
import mongoose from 'mongoose';
import { Project } from '../models/Project.mjs';
import {
  GROUP_TO_LEGACY_SLOT,
  LEGACY_SLOT_TO_GROUP,
  REQUIREMENT_GROUPS,
  REQUIREMENT_SLOTS,
  Requirement,
} from '../models/Requirement.mjs';
import { AppError } from '../utils/AppError.mjs';
import { ensureDescriptiveValue } from '../utils/requirementGuard.mjs';
import { buildBriefSnapshot, createBriefVersion } from './briefService.mjs';
import { SLOT_METADATA } from './fallbackService.mjs';

const GROUP_ORDER = new Map(REQUIREMENT_GROUPS.map((g, idx) => [g, idx]));

const DEFAULT_SLOT_IMPORTANCE = {
  features: 'must',
  core_flow: 'must',
  deliverables: 'must',
  budget: 'must',
  deadline: 'must',
  acceptance: 'must',
  pages: 'should',
  design: 'should',
  content_ownership: 'should',
  constraints: 'should',
  responsibilities: 'optional',
};

const DEFAULT_SLOT_ANSWER_TYPE = {
  features: 'multi-choice',
  core_flow: 'text',
  deliverables: 'choice',
  budget: 'money',
  deadline: 'date',
  pages: 'multi-choice',
  design: 'choice',
  content_ownership: 'choice',
  constraints: 'text',
  responsibilities: 'choice',
  acceptance: 'choice',
};

export function normalizeSlotName(slot) {
  return slot === 'booking_or_core_flow' ? 'core_flow' : slot;
}

export function normalizeSlotLabel(slot, label) {
  if (
    slot === 'core_flow' &&
    (!label || label.trim().toLowerCase() === 'booking or core flow')
  ) {
    return SLOT_METADATA.core_flow.label;
  }
  return label;
}

export function formatRequirement(req) {
  const slot = normalizeSlotName(req.slot || GROUP_TO_LEGACY_SLOT[req.group] || 'features');
  const group =
    !req.itemKey &&
    !req.editedByDeveloper &&
    slot !== 'features' &&
    req.group === 'features' &&
    LEGACY_SLOT_TO_GROUP[slot]
      ? LEGACY_SLOT_TO_GROUP[slot]
      : req.group || LEGACY_SLOT_TO_GROUP[slot] || 'features';
  const itemKey = req.itemKey || (REQUIREMENT_SLOTS.includes(slot) ? slot : req._id.toString());
  return {
    id: req._id.toString(),
    project: req.project.toString(),
    itemKey,
    group,
    slot,
    label: normalizeSlotLabel(slot, req.label),
    whyItMatters:
      req.whyItMatters || SLOT_METADATA[slot]?.whyItMatters || '',
    importance: req.importance || DEFAULT_SLOT_IMPORTANCE[slot] || 'should',
    answerType: req.answerType || DEFAULT_SLOT_ANSWER_TYPE[slot] || 'text',
    order: typeof req.order === 'number' ? req.order : 0,
    value: req.value || '',
    status: req.status,
    sources: (req.sources || []).map((s) => ({
      messageId: s.messageId.toString(),
      quote: s.quote,
    })),
    answeredQuestion: req.answeredQuestion || null,
    options: Array.isArray(req.options) ? req.options : [],
    palettes: Array.isArray(req.palettes) ? req.palettes : [],
    needsReview: Boolean(req.needsReview),
    conflict: Boolean(req.conflict),
    conflictValues: req.conflictValues || [],
    deferred: Boolean(req.deferred),
    editedByDeveloper: Boolean(req.editedByDeveloper),
    editHistory: (req.editHistory || []).map((entry) => ({
      editedBy: entry.editedBy.toString(),
      changedFields: entry.changedFields || [],
      previous: entry.previous || {},
      next: entry.next || {},
      note: entry.note || '',
      changedAt: entry.changedAt,
    })),
    createdAt: req.createdAt,
    updatedAt: req.updatedAt,
  };
}

export async function migrateLegacySlotsForProject(projectId) {
  const legacyReqs = await Requirement.find({
    project: projectId,
    slot: 'booking_or_core_flow',
  });

  if (legacyReqs.length > 0) {
    const existingCoreFlow = await Requirement.findOne({
      project: projectId,
      slot: 'core_flow',
    });

    for (const oldDoc of legacyReqs) {
      if (!existingCoreFlow) {
        oldDoc.slot = 'core_flow';
        oldDoc.group = 'user_flow';
        if (
          !oldDoc.label ||
          oldDoc.label.trim().toLowerCase() === 'booking or core flow'
        ) {
          oldDoc.label = SLOT_METADATA.core_flow.label;
        }
        await oldDoc.save();
        break;
      }
    }

    const remainingLegacy = await Requirement.find({
      project: projectId,
      slot: 'booking_or_core_flow',
    });
    if (remainingLegacy.length > 0) {
      const target = await Requirement.findOne({
        project: projectId,
        slot: 'core_flow',
      });
      for (const extra of remainingLegacy) {
        if (target && !target.value?.trim() && extra.value?.trim()) {
          target.value = extra.value;
          target.status = extra.status;
          target.sources = extra.sources;
          target.needsReview = extra.needsReview;
          target.conflict = extra.conflict;
          target.conflictValues = extra.conflictValues;
          target.deferred = extra.deferred;
          target.editedByDeveloper = extra.editedByDeveloper;
          if (extra.editHistory?.length) {
            target.editHistory.push(...extra.editHistory);
          }
          await target.save();
        }
        await Requirement.deleteOne({ _id: extra._id });
      }
    }
  }

  const projectDoc = await Project.findById(projectId).lean();
  if (projectDoc) {
    let needsProjSave = false;
    const nextQuestions = (projectDoc.pendingQuestions || []).map((q) => {
      if (q.slot === 'booking_or_core_flow') {
        needsProjSave = true;
        return {
          ...q,
          slot: 'core_flow',
          group: 'user_flow',
          id: q.id === 'q-booking_or_core_flow' ? 'q-core_flow' : q.id,
        };
      }
      return q;
    });
    const nextConflicts = (projectDoc.conflicts || []).map((c) => {
      if (c.slot === 'booking_or_core_flow') {
        needsProjSave = true;
        return { ...c, slot: 'core_flow', group: 'user_flow' };
      }
      return c;
    });
    if (needsProjSave) {
      await Project.updateOne(
        { _id: projectId },
        {
          $set: {
            pendingQuestions: nextQuestions,
            conflicts: nextConflicts,
          },
        }
      );
    }
  }
}

export async function migrateAllLegacyRequirementSlots() {
  const [reqProjectIds, projDocs] = await Promise.all([
    Requirement.distinct('project', { slot: 'booking_or_core_flow' }),
    Project.find(
      {
        $or: [
          { 'pendingQuestions.slot': 'booking_or_core_flow' },
          { 'conflicts.slot': 'booking_or_core_flow' },
        ],
      },
      { _id: 1 }
    ).lean(),
  ]);

  const uniqueIds = new Set([
    ...reqProjectIds.map((id) => id.toString()),
    ...projDocs.map((p) => p._id.toString()),
  ]);

  for (const pid of uniqueIds) {
    await migrateLegacySlotsForProject(pid);
  }
}

export async function ensureProjectRequirements(projectId) {
  await migrateLegacySlotsForProject(projectId);
  const all = await Requirement.find({ project: projectId }).lean();
  if (all.length === 0) {
    return [];
  }

  const isDynamic = all.some((r) => Boolean(r.itemKey));
  if (isDynamic) {
    all.sort(
      (a, b) =>
        (a.order ?? 999) - (b.order ?? 999) ||
        (GROUP_ORDER.get(a.group) ?? 99) - (GROUP_ORDER.get(b.group) ?? 99) ||
        a._id.toString().localeCompare(b._id.toString())
    );
    return all;
  }

  // Legacy project ordering preserved seamlessly
  const order = new Map(REQUIREMENT_SLOTS.map((s, idx) => [s, idx]));
  all.sort(
    (a, b) =>
      (order.get(a.slot) ?? 99) - (order.get(b.slot) ?? 99) ||
      a._id.toString().localeCompare(b._id.toString())
  );
  return all;
}

export async function ensureLegacySlotRequirements(projectId) {
  await migrateLegacySlotsForProject(projectId);
  const existing = await Requirement.find({ project: projectId }).lean();
  const bySlot = new Map(existing.map((r) => [r.slot, r]));
  const missingDocs = [];
  for (let idx = 0; idx < REQUIREMENT_SLOTS.length; idx += 1) {
    const slot = REQUIREMENT_SLOTS[idx];
    if (!bySlot.has(slot)) {
      missingDocs.push({
        project: projectId,
        slot,
        group: LEGACY_SLOT_TO_GROUP[slot] || 'features',
        label: SLOT_METADATA[slot]?.label || slot,
        importance: DEFAULT_SLOT_IMPORTANCE[slot] || 'should',
        answerType: DEFAULT_SLOT_ANSWER_TYPE[slot] || 'text',
        order: idx,
        value: '',
        status: 'missing',
        sources: [],
        needsReview: false,
        conflict: false,
        deferred: false,
        editedByDeveloper: false,
      });
    }
  }
  if (missingDocs.length > 0) {
    await Requirement.insertMany(missingDocs);
  }
  return ensureProjectRequirements(projectId);
}

export async function listRequirements(ownerId, projectId) {
  if (!mongoose.Types.ObjectId.isValid(projectId)) {
    throw new AppError(404, 'PROJECT_NOT_FOUND', 'Project not found');
  }
  const project = await Project.findOne({ _id: projectId, owner: ownerId }).lean();
  if (!project) {
    throw new AppError(404, 'PROJECT_NOT_FOUND', 'Project not found');
  }

  const reqs = await ensureProjectRequirements(projectId);
  return {
    requirements: reqs.map(formatRequirement),
    understanding: project.projectUnderstanding || null,
  };
}

export async function addRequirement(ownerId, projectId, body) {
  if (!mongoose.Types.ObjectId.isValid(projectId)) {
    throw new AppError(404, 'PROJECT_NOT_FOUND', 'Project not found');
  }
  const project = await Project.findOne({ _id: projectId, owner: ownerId });
  if (!project) {
    throw new AppError(404, 'PROJECT_NOT_FOUND', 'Project not found');
  }

  const existingCount = await Requirement.countDocuments({ project: projectId });
  const slug = body.label
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_|_$/g, '')
    .slice(0, 28);
  const itemKey = `custom_${slug || 'item'}_${crypto.randomBytes(2).toString('hex')}`;
  const slot = GROUP_TO_LEGACY_SLOT[body.group] || 'features';

  const initialStatus = body.status || (body.value?.trim() ? 'confirmed' : 'missing');
  const cleanValue = ensureDescriptiveValue(body.value || '', body.label.trim(), initialStatus);

  const created = await Requirement.create({
    project: projectId,
    itemKey,
    group: body.group,
    slot,
    label: body.label.trim(),
    whyItMatters: body.whyItMatters || 'Added manually by developer',
    importance: body.importance || 'should',
    answerType: body.answerType || 'text',
    order: existingCount,
    value: cleanValue,
    status: initialStatus,
    sources: [],
    needsReview: false,
    conflict: false,
    deferred: false,
    editedByDeveloper: true,
    editHistory: [
      {
        editedBy: ownerId,
        changedFields: ['created'],
        previous: {},
        next: {
          label: body.label.trim(),
          group: body.group,
          value: body.value || '',
          status: body.status || 'missing',
        },
        note: 'Added manually',
        changedAt: new Date(),
      },
    ],
  });

  const allReqs = await ensureProjectRequirements(projectId);
  const snapshot = buildBriefSnapshot(project, allReqs, project.pendingQuestions || []);
  const briefVersion = await createBriefVersion({
    projectId,
    snapshot,
    createdBy: 'developer',
    changeNote: `Added checklist item "${created.label}"`,
  });

  if (project.stage === 'approve') {
    project.stage = 'review';
    await project.save();
  }

  return {
    requirement: formatRequirement(created),
    briefVersion: briefVersion.version,
  };
}

export async function removeRequirement(ownerId, projectId, reqId) {
  if (!mongoose.Types.ObjectId.isValid(projectId)) {
    throw new AppError(404, 'PROJECT_NOT_FOUND', 'Project not found');
  }
  const project = await Project.findOne({ _id: projectId, owner: ownerId });
  if (!project) {
    throw new AppError(404, 'PROJECT_NOT_FOUND', 'Project not found');
  }

  let deleted = null;
  if (mongoose.Types.ObjectId.isValid(reqId)) {
    deleted = await Requirement.findOneAndDelete({ _id: reqId, project: projectId }).lean();
  } else {
    deleted = await Requirement.findOneAndDelete({
      project: projectId,
      $or: [{ itemKey: reqId }, { slot: normalizeSlotName(reqId) }],
    }).lean();
  }

  if (!deleted) {
    throw new AppError(404, 'REQUIREMENT_NOT_FOUND', 'Requirement not found');
  }

  if (deleted) {
    const delKey = deleted.itemKey || deleted._id.toString();
    const delSlot = deleted.slot;
    project.pendingQuestions = (project.pendingQuestions || []).filter(
      (q) => q.targetItemId !== delKey && (delSlot === 'features' || q.slot !== delSlot)
    );
    await project.save();
  }

  const allReqs = await ensureProjectRequirements(projectId);
  const snapshot = buildBriefSnapshot(project, allReqs, project.pendingQuestions || []);
  await createBriefVersion({
    projectId,
    snapshot,
    createdBy: 'developer',
    changeNote: `Removed checklist item "${deleted.label}"`,
  });

  if (project.stage === 'approve') {
    project.stage = 'review';
    await project.save();
  }

  return { deleted: true, id: deleted._id.toString() };
}

export async function updateRequirement(ownerId, projectId, reqId, updates) {
  if (!mongoose.Types.ObjectId.isValid(projectId)) {
    throw new AppError(404, 'PROJECT_NOT_FOUND', 'Project not found');
  }
  const project = await Project.findOne({ _id: projectId, owner: ownerId });
  if (!project) {
    throw new AppError(404, 'PROJECT_NOT_FOUND', 'Project not found');
  }

  await ensureProjectRequirements(projectId);

  let reqDoc = null;
  const normalizedReqId = normalizeSlotName(reqId);
  if (mongoose.Types.ObjectId.isValid(reqId)) {
    reqDoc = await Requirement.findOne({ _id: reqId, project: projectId });
  } else {
    reqDoc = await Requirement.findOne({
      project: projectId,
      $or: [{ itemKey: reqId }, { slot: normalizedReqId }],
    });
  }

  if (!reqDoc) {
    throw new AppError(404, 'REQUIREMENT_NOT_FOUND', 'Requirement not found');
  }

  const previous = {
    label: reqDoc.label,
    group: reqDoc.group,
    importance: reqDoc.importance,
    value: reqDoc.value,
    status: reqDoc.status,
    deferred: reqDoc.deferred,
    conflict: reqDoc.conflict,
  };
  const changedFields = [];

  if (updates.label !== undefined && updates.label !== reqDoc.label) {
    reqDoc.label = updates.label;
    changedFields.push('label');
  }
  if (updates.group !== undefined && updates.group !== reqDoc.group) {
    reqDoc.group = updates.group;
    reqDoc.slot = GROUP_TO_LEGACY_SLOT[updates.group] || reqDoc.slot;
    changedFields.push('group');
  }
  if (updates.whyItMatters !== undefined && updates.whyItMatters !== reqDoc.whyItMatters) {
    reqDoc.whyItMatters = updates.whyItMatters;
    changedFields.push('whyItMatters');
  }
  if (updates.importance !== undefined && updates.importance !== reqDoc.importance) {
    reqDoc.importance = updates.importance;
    changedFields.push('importance');
  }
  if (updates.answerType !== undefined && updates.answerType !== reqDoc.answerType) {
    reqDoc.answerType = updates.answerType;
    changedFields.push('answerType');
  }
  if (updates.value !== undefined && updates.value !== reqDoc.value) {
    reqDoc.value = updates.value;
    changedFields.push('value');
  }
  if (updates.confirmDelegated === true) {
    reqDoc.status = 'confirmed';
    changedFields.push('confirmDelegated');
  } else if (updates.status !== undefined && updates.status !== reqDoc.status) {
    reqDoc.status = updates.status;
    changedFields.push('status');
  }
  if (updates.deferred !== undefined && updates.deferred !== reqDoc.deferred) {
    reqDoc.deferred = updates.deferred;
    changedFields.push('deferred');
  }
  if (updates.resolveConflict === true && reqDoc.conflict) {
    reqDoc.conflict = false;
    reqDoc.conflictValues = [];
    reqDoc.needsReview = false;
    changedFields.push('conflict');
    const targetKey = reqDoc.itemKey || reqDoc.slot;
    project.conflicts = (project.conflicts || []).filter(
      (c) => (c.itemId && c.itemId !== targetKey) || c.slot !== reqDoc.slot
    );
  }

  reqDoc.editedByDeveloper = true;
  if (reqDoc.value && reqDoc.status !== 'missing') {
    reqDoc.value = ensureDescriptiveValue(reqDoc.value, reqDoc.label, reqDoc.status);
  }
  if (
    updates.status !== undefined ||
    updates.value !== undefined ||
    updates.confirmDelegated === true
  ) {
    reqDoc.needsReview = false;
  }

  const nextState = {
    label: reqDoc.label,
    group: reqDoc.group,
    importance: reqDoc.importance,
    value: reqDoc.value,
    status: reqDoc.status,
    deferred: reqDoc.deferred,
    conflict: reqDoc.conflict,
  };

  reqDoc.editHistory.push({
    editedBy: ownerId,
    changedFields: changedFields.length > 0 ? changedFields : ['reviewed'],
    previous,
    next: nextState,
    note: updates.changeNote || '',
    changedAt: new Date(),
  });

  await reqDoc.save();

  // Remove any pending questions whose requirement is now settled so answered questions never stay open
  const isSettled =
    reqDoc.deferred ||
    (['confirmed', 'delegated', 'not_relevant', 'suggested'].includes(reqDoc.status) && !reqDoc.conflict);
  if (isSettled) {
    const targetKey = reqDoc.itemKey || reqDoc._id.toString();
    project.pendingQuestions = (project.pendingQuestions || []).filter(
      (q) =>
        q.targetItemId !== targetKey &&
        q.targetDetailKey !== targetKey &&
        (reqDoc.slot === 'features' || q.slot !== reqDoc.slot)
    );
    project.askedQuestionHistory = (project.askedQuestionHistory || []).map((hq) => {
      const plain = typeof hq.toObject === 'function' ? hq.toObject() : { ...hq };
      if (plain.targetItemId === targetKey) {
        return { ...plain, answered: true };
      }
      return plain;
    });
  }

  const allReqs = await ensureProjectRequirements(projectId);
  const snapshot = buildBriefSnapshot(
    project,
    allReqs,
    project.pendingQuestions || []
  );
  const briefVersion = await createBriefVersion({
    projectId,
    snapshot,
    createdBy: 'developer',
    changeNote:
      updates.changeNote ||
      `Updated ${reqDoc.label} (${changedFields.join(', ') || 'reviewed'})`,
  });

  if (project.stage === 'approve') {
    project.stage = 'review';
  }
  await project.save();

  return {
    requirement: formatRequirement(reqDoc),
    briefVersion: briefVersion.version,
  };
}
