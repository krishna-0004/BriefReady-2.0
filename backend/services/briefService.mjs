import mongoose from 'mongoose';
import { BriefVersion } from '../models/BriefVersion.mjs';
import { Approval } from '../models/Approval.mjs';
import { Project } from '../models/Project.mjs';
import { Requirement } from '../models/Requirement.mjs';
import { AppError } from '../utils/AppError.mjs';

const UNRESOLVED_TEXT = 'To be confirmed';

function formatSectionItems(items = []) {
  if (!items || items.length === 0) return UNRESOLVED_TEXT;
  const activeConfirmed = items.filter(
    (r) => !r.deferred && r.status === 'confirmed' && r.value && r.value.trim()
  );
  if (activeConfirmed.length > 0) {
    const parts = [];
    const seen = new Set();
    for (const r of activeConfirmed) {
      const val = r.value.trim();
      const entry = items.length > 1 ? `${r.label}: ${val}` : val;
      const k = entry.toLowerCase();
      if (!seen.has(k)) {
        seen.add(k);
        parts.push(entry);
      }
    }
    return parts.join('; ');
  }

  if (items.every((r) => r.deferred || r.status === 'not_relevant')) {
    return 'Not applicable';
  }
  const delegated = items.filter((r) => !r.deferred && r.status === 'delegated');
  if (delegated.length > 0 && delegated.length === items.filter((r) => !r.deferred && r.status !== 'not_relevant').length) {
    return 'Developer to confirm with client';
  }
  return UNRESOLVED_TEXT;
}

function collectByGroupsOrSlots(requirements, groups, slots) {
  return requirements.filter(
    (r) => groups.includes(r.group) || slots.includes(r.slot)
  );
}

export function buildBriefSnapshot(project, requirements, questions = []) {
  const scopeItems = collectByGroupsOrSlots(
    requirements,
    ['goal_and_users', 'features', 'user_flow'],
    ['features', 'core_flow', 'booking_or_core_flow']
  );
  const delivItems = collectByGroupsOrSlots(
    requirements,
    ['goal_and_users', 'technical_and_platform'],
    ['deliverables']
  );
  const pagesItems = collectByGroupsOrSlots(
    requirements,
    ['pages_or_screens'],
    ['pages']
  );
  const designItems = collectByGroupsOrSlots(requirements, ['design'], ['design']);
  const contentItems = collectByGroupsOrSlots(
    requirements,
    ['content_and_data'],
    ['content_ownership']
  );
  const budgetItems = collectByGroupsOrSlots(requirements, ['budget'], ['budget']);
  const deadlineItems = collectByGroupsOrSlots(
    requirements,
    ['deadline'],
    ['deadline']
  );
  const constraintItems = collectByGroupsOrSlots(
    requirements,
    ['integrations', 'technical_and_platform'],
    ['constraints']
  );
  const supportItems = collectByGroupsOrSlots(
    requirements,
    ['support_and_maintenance'],
    ['responsibilities']
  );
  const acceptanceItems = collectByGroupsOrSlots(
    requirements,
    ['acceptance'],
    ['acceptance']
  );

  const sections = {
    scope: formatSectionItems(scopeItems),
    deliverables: formatSectionItems(delivItems),
    pages: formatSectionItems(pagesItems),
    design: formatSectionItems(designItems),
    content: formatSectionItems(contentItems),
    budget: formatSectionItems(budgetItems),
    deadline: formatSectionItems(deadlineItems),
    constraints: formatSectionItems(constraintItems),
    responsibilities: formatSectionItems(supportItems),
    acceptance: formatSectionItems(acceptanceItems),
  };

  const confirmedItems = requirements.filter(
    (r) =>
      r.status === 'confirmed' &&
      !r.deferred &&
      r.value?.trim()
  );

  const confirmedChecklist = confirmedItems.map(
    (r) => `${r.label}: ${r.value.trim()}`
  );

  const openQuestions = questions
    .filter((q) => q.text && q.text.trim())
    .map((q) => q.text.trim());

  const activeItems = requirements.filter(
    (r) => !r.deferred && r.status !== 'not_relevant'
  );
  const mustItems = activeItems.filter((r) => r.importance === 'must');
  const mustConfirmed = mustItems.filter((r) => r.status === 'confirmed');
  const summary =
    confirmedItems.length > 0
      ? mustItems.length > 0
        ? `${project.title} for ${project.clientName}. ${mustConfirmed.length} of ${mustItems.length} must-have items confirmed (${confirmedItems.length} total confirmed).`
        : `${project.title} for ${project.clientName}. ${confirmedItems.length} of ${activeItems.length} requirement items confirmed.`
      : `${project.title} for ${project.clientName}. Clarification in progress (${confirmedItems.length} confirmed).`;

  return {
    title: project.title,
    summary,
    sections,
    confirmedChecklist,
    openQuestions,
  };
}

export function formatBriefVersion(brief) {
  if (!brief) return null;
  return {
    id: brief._id.toString(),
    project: brief.project.toString(),
    version: brief.version,
    title: brief.title || '',
    summary: brief.summary || '',
    sections: brief.sections || {},
    confirmedChecklist: brief.confirmedChecklist || [],
    openQuestions: brief.openQuestions || [],
    changeNote: brief.changeNote || '',
    createdBy: brief.createdBy,
    approved: Boolean(brief.approved),
    createdAt: brief.createdAt,
    updatedAt: brief.updatedAt,
  };
}

export function formatApproval(approval) {
  if (!approval) return null;
  return {
    id: approval._id.toString(),
    version: approval.version,
    clientIdentifier: approval.clientIdentifier,
    method: approval.method,
    status: approval.status,
    confirmationText: approval.confirmationText || '',
    verified: Boolean(approval.verified),
    active: Boolean(approval.active),
    invalidatedAt: approval.invalidatedAt || null,
    invalidatedByVersion: approval.invalidatedByVersion || null,
    approvedAt: approval.approvedAt,
  };
}

async function assertProjectOwned(ownerId, projectId) {
  if (!mongoose.Types.ObjectId.isValid(projectId)) {
    throw new AppError(404, 'PROJECT_NOT_FOUND', 'Project not found');
  }
  const project = await Project.findOne({ _id: projectId, owner: ownerId }).lean();
  if (!project) {
    throw new AppError(404, 'PROJECT_NOT_FOUND', 'Project not found');
  }
  return project;
}

export async function createBriefVersion({
  projectId,
  snapshot,
  createdBy = 'agent',
  changeNote = '',
}) {
  const latest = await BriefVersion.findOne({ project: projectId })
    .sort({ version: -1 })
    .lean();

  const nextVersion = latest ? latest.version + 1 : 1;

  const created = await BriefVersion.create({
    project: projectId,
    version: nextVersion,
    title: snapshot.title,
    summary: snapshot.summary,
    sections: snapshot.sections,
    confirmedChecklist: snapshot.confirmedChecklist,
    openQuestions: snapshot.openQuestions,
    changeNote:
      changeNote ||
      (createdBy === 'agent'
        ? 'Updated from AI requirement analysis'
        : 'Edited by developer'),
    createdBy,
    approved: false,
  });

  // Invalidate any prior approval because a new scope/brief version supersedes it
  await Approval.updateMany(
    { project: projectId, active: true },
    {
      $set: {
        active: false,
        invalidatedAt: new Date(),
        invalidatedByVersion: nextVersion,
      },
    }
  );

  return created;
}

export async function getLatestBrief(ownerId, projectId) {
  const project = await assertProjectOwned(ownerId, projectId);
  const latest = await BriefVersion.findOne({ project: projectId })
    .sort({ version: -1 })
    .lean();

  if (!latest) {
    const reqs = await Requirement.find({ project: projectId }).lean();
    const preview = buildBriefSnapshot(
      project,
      reqs,
      project.pendingQuestions || []
    );
    return {
      brief: {
        id: null,
        project: project._id.toString(),
        version: 0,
        ...preview,
        changeNote: 'Initial draft preview',
        createdBy: 'developer',
        approved: false,
      },
      approval: null,
    };
  }

  const approval = await Approval.findOne({
    project: projectId,
    version: latest.version,
  })
    .sort({ approvedAt: -1 })
    .lean();

  return {
    brief: formatBriefVersion(latest),
    approval: formatApproval(approval),
  };
}

export async function updateBrief(ownerId, projectId, edits) {
  const project = await assertProjectOwned(ownerId, projectId);
  const latest = await BriefVersion.findOne({ project: projectId })
    .sort({ version: -1 })
    .lean();

  let base;
  if (latest) {
    base = {
      title: latest.title || project.title,
      summary: latest.summary || '',
      sections: { ...(latest.sections || {}) },
      confirmedChecklist: [...(latest.confirmedChecklist || [])],
      openQuestions: [...(latest.openQuestions || [])],
    };
  } else {
    const reqs = await Requirement.find({ project: projectId }).lean();
    base = buildBriefSnapshot(project, reqs, project.pendingQuestions || []);
  }

  const mergedSnapshot = {
    title: edits.title !== undefined ? edits.title : base.title,
    summary: edits.summary !== undefined ? edits.summary : base.summary,
    sections: edits.sections
      ? { ...base.sections, ...edits.sections }
      : base.sections,
    confirmedChecklist:
      edits.confirmedChecklist !== undefined
        ? edits.confirmedChecklist
        : base.confirmedChecklist,
    openQuestions:
      edits.openQuestions !== undefined
        ? edits.openQuestions
        : base.openQuestions,
  };

  // Approved versions remain immutable: edits always create a new numbered version
  const created = await createBriefVersion({
    projectId,
    snapshot: mergedSnapshot,
    createdBy: 'developer',
    changeNote: edits.changeNote || 'Brief edited by developer',
  });

  if (project.stage === 'approve') {
    await Project.updateOne(
      { _id: projectId },
      { $set: { stage: 'review' } }
    );
  }

  return formatBriefVersion(created);
}

export async function listBriefVersions(ownerId, projectId) {
  await assertProjectOwned(ownerId, projectId);
  const [versions, approvals] = await Promise.all([
    BriefVersion.find({ project: projectId }).sort({ version: -1 }).lean(),
    Approval.find({ project: projectId }).sort({ approvedAt: -1 }).lean(),
  ]);

  const approvalByVersion = new Map();
  for (const app of approvals) {
    if (!approvalByVersion.has(app.version)) {
      approvalByVersion.set(app.version, formatApproval(app));
    }
  }

  return versions.map((v) => ({
    ...formatBriefVersion(v),
    approval: approvalByVersion.get(v.version) || null,
  }));
}

export async function recordApproval(ownerId, projectId, payload) {
  const project = await assertProjectOwned(ownerId, projectId);
  const latest = await BriefVersion.findOne({ project: projectId })
    .sort({ version: -1 });

  if (!latest) {
    throw new AppError(
      400,
      'NO_BRIEF_VERSION',
      'No brief version exists yet to approve'
    );
  }

  if (payload.version !== latest.version) {
    throw new AppError(
      409,
      'STALE_VERSION',
      `Only the latest brief version (v${latest.version}) can be approved or reviewed`
    );
  }

  const method = payload.method || project.channel || 'manual';
  const verified = method !== 'manual';
  const approvedAt = payload.approvedAt
    ? new Date(payload.approvedAt)
    : new Date();

  const approval = await Approval.create({
    project: projectId,
    briefVersion: latest._id,
    version: latest.version,
    clientIdentifier: payload.clientIdentifier,
    method,
    status: payload.status,
    confirmationText: payload.confirmationText || '',
    verified,
    active: true,
    approvedAt,
  });

  if (payload.status === 'approved') {
    latest.approved = true;
    await latest.save();
    await Project.updateOne(
      { _id: projectId },
      { $set: { stage: 'approve' } }
    );
  } else {
    latest.approved = false;
    await latest.save();
    await Project.updateOne(
      { _id: projectId },
      { $set: { stage: 'review' } }
    );
  }

  return {
    brief: formatBriefVersion(latest),
    approval: formatApproval(approval),
  };
}
