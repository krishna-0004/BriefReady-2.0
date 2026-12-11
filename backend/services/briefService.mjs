import crypto from 'node:crypto';
import mongoose from 'mongoose';
import { BriefVersion } from '../models/BriefVersion.mjs';
import { Approval } from '../models/Approval.mjs';
import { Project } from '../models/Project.mjs';
import { Requirement } from '../models/Requirement.mjs';
import { AppError } from '../utils/AppError.mjs';
import { ensureDescriptiveValue } from '../utils/requirementGuard.mjs';

const UNRESOLVED_TEXT = 'To be confirmed';

function formatSectionItems(items = [], { includeLabelWhenMultiple = true } = {}) {
  if (!items || items.length === 0) return UNRESOLVED_TEXT;
  const activeConfirmed = items.filter(
    (r) => !r.deferred && r.status === 'confirmed' && r.value && r.value.trim()
  );
  if (activeConfirmed.length > 0) {
    const parts = [];
    const seen = new Set();
    for (const r of activeConfirmed) {
      const val = ensureDescriptiveValue(
        r.value.trim(),
        r.label,
        r.status,
        r.sources?.[0]?.quote || '',
        r.answeredQuestion?.questionText || ''
      );
      const entry =
        includeLabelWhenMultiple && activeConfirmed.length > 1
          ? `${r.label}: ${val}`
          : val;
      const k = entry.toLowerCase();
      if (!seen.has(k)) {
        seen.add(k);
        parts.push(entry);
      }
    }
    return parts.join('; ');
  }

  const nonSuggested = items.filter((r) => r.status !== 'suggested');
  if (nonSuggested.length > 0 && nonSuggested.every((r) => r.deferred || r.status === 'not_relevant')) {
    const notes = nonSuggested
      .map((r) => ensureDescriptiveValue(r.value, r.label, 'not_relevant', r.sources?.[0]?.quote || ''))
      .filter(Boolean);
    return notes.length > 0 ? notes.join('; ') : 'Not needed';
  }
  const active = nonSuggested.filter((r) => !r.deferred && r.status !== 'not_relevant');
  const delegated = active.filter((r) => r.status === 'delegated');
  if (active.length > 0 && delegated.length === active.length) {
    return 'Developer to confirm with client';
  }
  return UNRESOLVED_TEXT;
}

function collectByGroupsOrSlots(requirements, groups, slots) {
  return requirements.filter(
    (r) => r.status !== 'suggested' && (groups.includes(r.group) || slots.includes(r.slot))
  );
}

function parseBudgetMinAmount(text = '') {
  const m = String(text).match(
    /(?:([$€£₹])|(\b(?:inr|rs\.?|usd|eur|gbp|rupees?|dollars?)\b))\s*(\d+(?:,\d+)*(?:\.\d+)?)\s*([kKmM])?/i
  ) || String(text).match(/(\d+(?:,\d+)*(?:\.\d+)?)\s*([kKmM])?\s*(?:rupees?|inr|rs\.?|dollars?|usd|eur|gbp)/i);
  if (!m) return null;
  const rawSymbol = String(text);
  const currency = /₹|\b(?:inr|rs\.?|rupees?)\b/i.test(rawSymbol)
    ? 'INR'
    : /€|\beur\b/i.test(rawSymbol)
      ? 'EUR'
      : /£|\bgbp\b/i.test(rawSymbol)
        ? 'GBP'
        : 'USD';
  const numMatch = rawSymbol.match(/(\d+(?:,\d+)*(?:\.\d+)?)\s*([kKmM])?/);
  if (!numMatch) return null;
  let num = Number(numMatch[1].replace(/,/g, ''));
  if (!Number.isFinite(num)) return null;
  if (numMatch[2]?.toLowerCase() === 'k') num *= 1000;
  if (numMatch[2]?.toLowerCase() === 'm') num *= 1000000;
  return { currency, amount: num };
}

function parseTargetDate(text = '') {
  const s = String(text || '').trim();
  if (!s) return null;
  const relDays = s.match(/\b(\d+)\s*(day|days|week|weeks)\b/i);
  if (relDays) {
    const qty = Number(relDays[1]);
    const mult = /^week/i.test(relDays[2]) ? 7 : 1;
    if (Number.isFinite(qty) && qty >= 0) {
      return { daysLeft: qty * mult };
    }
  }
  const parsed = Date.parse(s);
  if (!Number.isNaN(parsed)) {
    const daysLeft = Math.ceil((parsed - Date.now()) / (1000 * 60 * 60 * 24));
    return { daysLeft };
  }
  return null;
}

export function assessBudgetAndTimeFeasibility(project, requirements = []) {
  const confirmed = requirements.filter((r) => !r.deferred && r.status === 'confirmed');
  const budgetReq = confirmed.find((r) => r.group === 'budget' || r.slot === 'budget');
  const deadlineReq = confirmed.find((r) => r.group === 'deadline' || r.slot === 'deadline');
  const scopeCount = confirmed.filter((r) =>
    ['features', 'user_flow', 'integrations', 'pages_or_screens'].includes(r.group)
  ).length;
  const pType = project?.projectUnderstanding?.projectType;
  const isHeavyApp = ['mobile_app', 'ai_agent'].includes(pType);
  const isComplex =
    isHeavyApp ||
    ['ecommerce', 'web_app'].includes(pType) ||
    scopeCount >= 4;

  const warnings = [];
  if (budgetReq?.value) {
    const parsed = parseBudgetMinAmount(budgetReq.value);
    if (parsed) {
      const minInr = isHeavyApp && scopeCount >= 3 ? 60000 : isComplex ? 25000 : 12000;
      const minUsd = isHeavyApp && scopeCount >= 3 ? 1200 : isComplex ? 600 : 250;
      const lowInr = parsed.currency === 'INR' && parsed.amount < minInr;
      const lowUsd = parsed.currency !== 'INR' && parsed.amount < minUsd;
      if (lowInr || lowUsd) {
        warnings.push(
          `Budget (${budgetReq.value.trim()}) looks tight for ${isComplex ? 'the requested scope and workflows' : 'a custom build'}. Confirm priority features or phase scope before starting.`
        );
      }
    }
  }

  if (deadlineReq?.value) {
    const target = parseTargetDate(deadlineReq.value);
    if (target) {
      const { daysLeft } = target;
      if (daysLeft < 0) {
        warnings.push(
          `Target date (${deadlineReq.value.trim()}) is in the past. Agree on an updated launch date.`
        );
      } else if (daysLeft < (isComplex ? 14 : 7)) {
        warnings.push(
          `Timeline (${deadlineReq.value.trim()}, ${daysLeft} days left) is tight for design, build, testing, and client review.`
        );
      }
    }
  }

  return warnings.join(' ');
}

function isRequirementSettled(req) {
  if (!req) return false;
  if (req.conflict) return false;
  if (req.deferred) return true;
  return ['confirmed', 'delegated', 'not_relevant', 'suggested'].includes(req.status);
}

function filterOpenQuestions(questions = [], requirements = [], project = {}) {
  const byKey = new Map();
  const bySlot = new Map();
  for (const r of requirements) {
    if (r.itemKey) byKey.set(r.itemKey, r);
    if (r._id) byKey.set(r._id.toString(), r);
    if (r.slot) {
      if (!bySlot.has(r.slot)) bySlot.set(r.slot, []);
      bySlot.get(r.slot).push(r);
    }
  }

  const answeredHistoryIds = new Set(
    (project.askedQuestionHistory || [])
      .filter((h) => h.answered)
      .map((h) => h.questionId)
  );
  const answeredHistoryTargets = new Set(
    (project.askedQuestionHistory || [])
      .filter((h) => h.answered && h.targetItemId)
      .map((h) => h.targetItemId)
  );

  return (questions || []).filter((q) => {
    if (!q || !q.text || !q.text.trim()) return false;
    if (q.status === 'answered') return false;
    if (q.id && answeredHistoryIds.has(q.id)) return false;

    const targetId = q.targetItemId || q.targetDetailKey || '';
    if (targetId && answeredHistoryTargets.has(targetId)) {
      const targetReq = byKey.get(targetId);
      if (!targetReq || isRequirementSettled(targetReq)) return false;
    }

    if (targetId && byKey.has(targetId)) {
      if (isRequirementSettled(byKey.get(targetId))) return false;
    } else if (q.slot && q.slot !== 'features' && bySlot.has(q.slot)) {
      const slotReqs = bySlot.get(q.slot);
      if (slotReqs.length > 0 && slotReqs.every((r) => isRequirementSettled(r))) {
        return false;
      }
    }
    return true;
  });
}

export function buildBriefSnapshot(project, requirements = [], questions = []) {
  const activeReqs = requirements.filter((r) => r.status !== 'suggested');
  const scopeItems = collectByGroupsOrSlots(
    activeReqs,
    ['goal_and_users', 'features', 'user_flow'],
    ['features', 'core_flow', 'booking_or_core_flow']
  );
  const delivItems = collectByGroupsOrSlots(
    activeReqs,
    ['goal_and_users'],
    ['deliverables']
  );
  const pagesItems = collectByGroupsOrSlots(
    activeReqs,
    ['pages_or_screens'],
    ['pages']
  );
  const designItems = collectByGroupsOrSlots(activeReqs, ['design'], ['design']);
  const contentItems = collectByGroupsOrSlots(
    activeReqs,
    ['content_and_data'],
    ['content_ownership']
  );
  const budgetItems = collectByGroupsOrSlots(activeReqs, ['budget'], ['budget']);
  const deadlineItems = collectByGroupsOrSlots(
    activeReqs,
    ['deadline'],
    ['deadline']
  );
  const constraintItems = collectByGroupsOrSlots(
    activeReqs,
    ['integrations', 'technical_and_platform'],
    ['constraints']
  );
  const supportItems = collectByGroupsOrSlots(
    activeReqs,
    ['support_and_maintenance'],
    ['responsibilities']
  );
  const acceptanceItems = collectByGroupsOrSlots(
    activeReqs,
    ['acceptance'],
    ['acceptance']
  );

  const sections = {
    scope: formatSectionItems(scopeItems),
    deliverables: formatSectionItems(delivItems),
    pages: formatSectionItems(pagesItems, { includeLabelWhenMultiple: false }),
    design: formatSectionItems(designItems),
    content: formatSectionItems(contentItems),
    budget: formatSectionItems(budgetItems, { includeLabelWhenMultiple: false }),
    deadline: formatSectionItems(deadlineItems, { includeLabelWhenMultiple: false }),
    constraints: formatSectionItems(constraintItems),
    responsibilities: formatSectionItems(supportItems, { includeLabelWhenMultiple: false }),
    acceptance: formatSectionItems(acceptanceItems, { includeLabelWhenMultiple: false }),
  };

  const confirmedItems = activeReqs.filter(
    (r) =>
      r.status === 'confirmed' &&
      !r.deferred &&
      r.value?.trim()
  );

  const confirmedChecklist = confirmedItems.map((r) => {
    const cleanVal = ensureDescriptiveValue(
      r.value.trim(),
      r.label,
      r.status,
      r.sources?.[0]?.quote || '',
      r.answeredQuestion?.questionText || ''
    );
    return `${r.label}: ${cleanVal}`;
  });

  const filteredOpenQuestions = filterOpenQuestions(questions, requirements, project);
  const openQuestions = filteredOpenQuestions.map((q) => q.text.trim());

  // Build rich structured Part A fields for preview and PDF generation
  const exclusions = activeReqs
    .filter((r) => r.status === 'not_relevant' || r.deferred)
    .filter((r) => r.value?.trim() || r.sources?.length > 0)
    .map((r) => ({
      id: r.itemKey || r._id?.toString() || r.slot,
      label: r.label,
      value: ensureDescriptiveValue(
        r.value || '',
        r.label,
        'not_relevant',
        r.sources?.[0]?.quote || ''
      ),
      quote: r.sources?.[0]?.quote || '',
    }));

  const includedScope = confirmedItems
    .filter((r) =>
      ['features', 'user_flow', 'integrations', 'technical_and_platform', 'content_and_data'].includes(
        r.group
      ) || ['features', 'core_flow', 'constraints', 'content_ownership'].includes(r.slot)
    )
    .map((r) => ({
      id: r.itemKey || r._id?.toString() || r.slot,
      group: r.group || 'features',
      label: r.label,
      value: ensureDescriptiveValue(
        r.value.trim(),
        r.label,
        r.status,
        r.sources?.[0]?.quote || '',
        r.answeredQuestion?.questionText || ''
      ),
      quote: r.sources?.[0]?.quote || '',
      editedByDeveloper: Boolean(r.editedByDeveloper),
    }));

  const goalItems = confirmedItems.filter(
    (r) => r.group === 'goal_and_users' || r.slot === 'deliverables'
  );
  const understanding = project?.projectUnderstanding || {};
  const goalsText =
    goalItems.length > 0
      ? goalItems.map((r) => ensureDescriptiveValue(r.value, r.label, r.status, r.sources?.[0]?.quote || '')).join('; ')
      : understanding.goal || UNRESOLVED_TEXT;
  const usersText = understanding.users || understanding.targetUsers || UNRESOLVED_TEXT;

  // Confirmed palettes/colours only (never suggested!)
  const confirmedColourReqs = designItems.filter(
    (r) =>
      !r.deferred &&
      r.status === 'confirmed' &&
      /colour|color|palette/i.test(`${r.itemKey || ''} ${r.label || ''}`)
  );
  const confirmedStyleReqs = designItems.filter(
    (r) =>
      !r.deferred &&
      r.status === 'confirmed' &&
      !/colour|color|palette/i.test(`${r.itemKey || ''} ${r.label || ''}`)
  );

  const openPoints = filteredOpenQuestions.map((q) => ({
    id: q.id,
    targetItemId: q.targetItemId || q.slot || '',
    question: q.text.trim(),
    whyItMatters: (q.whyItMatters || q.reason || 'Clarifies build scope before coding.').trim(),
  }));

  // Also surface remaining unresolved must/should items not already covered by filteredOpenQuestions
  const coveredTargets = new Set(openPoints.map((op) => op.targetItemId).filter(Boolean));
  for (const r of activeReqs) {
    if (r.deferred || ['confirmed', 'delegated', 'not_relevant'].includes(r.status)) continue;
    if (!['must', 'should'].includes(r.importance) && !r.conflict && r.status !== 'unclear') continue;
    const key = r.itemKey || r._id?.toString() || r.slot;
    if (coveredTargets.has(key)) continue;
    if (openPoints.length >= 8) break;
    coveredTargets.add(key);
    openPoints.push({
      id: `open_${key}`,
      targetItemId: key,
      question: `Please confirm details for ${r.label.toLowerCase()}.`,
      whyItMatters: (r.whyItMatters || 'Needed to finalize scope and schedule.').trim(),
    });
  }

  const feasibilityWarning = assessBudgetAndTimeFeasibility(project, activeReqs);

  const nonSuggestedActive = activeReqs.filter(
    (r) => !r.deferred && r.status !== 'not_relevant'
  );
  const mustItems = nonSuggestedActive.filter((r) => r.importance === 'must');
  const mustConfirmed = mustItems.filter((r) => r.status === 'confirmed');
  const summary =
    understanding.understoodSummary?.trim() ||
    (confirmedItems.length > 0
      ? mustItems.length > 0
        ? `${project.title} for ${project.clientName}. ${mustConfirmed.length} of ${mustItems.length} must-have items confirmed (${confirmedItems.length} total confirmed).`
        : `${project.title} for ${project.clientName}. ${confirmedItems.length} of ${nonSuggestedActive.length} requirement items confirmed.`
      : `${project.title} for ${project.clientName}. Clarification in progress (${confirmedItems.length} confirmed).`);

  const structured = {
    problemSummary: summary,
    goals: goalsText,
    users: usersText,
    includedScope,
    notIncluded: exclusions,
    pagesOrScreens: sections.pages,
    pagesQuotes: pagesItems
      .filter((r) => r.status === 'confirmed' && r.sources?.[0]?.quote)
      .map((r) => r.sources[0].quote),
    design: {
      style:
        confirmedStyleReqs.length > 0
          ? confirmedStyleReqs.map((r) => r.value.trim()).join('; ')
          : sections.design !== UNRESOLVED_TEXT
            ? sections.design
            : UNRESOLVED_TEXT,
      styleConfirmed: confirmedStyleReqs.length > 0,
      colours:
        confirmedColourReqs.length > 0
          ? confirmedColourReqs.map((r) => r.value.trim()).join('; ')
          : UNRESOLVED_TEXT,
      coloursConfirmed: confirmedColourReqs.length > 0,
      palettes: confirmedColourReqs.flatMap((r) => r.palettes || []),
    },
    budget: sections.budget,
    budgetQuote: budgetItems.find((r) => r.status === 'confirmed')?.sources?.[0]?.quote || '',
    deadline: sections.deadline,
    deadlineQuote: deadlineItems.find((r) => r.status === 'confirmed')?.sources?.[0]?.quote || '',
    feasibilityWarning,
    acceptance: sections.acceptance,
    acceptanceQuotes: acceptanceItems
      .filter((r) => r.status === 'confirmed' && r.sources?.[0]?.quote)
      .map((r) => r.sources[0].quote),
    support: sections.responsibilities,
    supportQuotes: supportItems
      .filter((r) => r.status === 'confirmed' && r.sources?.[0]?.quote)
      .map((r) => r.sources[0].quote),
    openPoints,
    summaryStrip: {
      budget: sections.budget,
      goLive: sections.deadline,
      keyExclusions:
        exclusions.length > 0
          ? exclusions.map((e) => `${e.label}: ${e.value}`).slice(0, 2).join('; ')
          : 'None stated',
      support: sections.responsibilities,
    },
  };

  return {
    title: project.title,
    summary,
    sections,
    confirmedChecklist,
    openQuestions,
    structured,
  };
}

export function formatDeveloperPackSummary(dp) {
  if (!dp) {
    return {
      status: 'idle',
      inputHash: '',
      batches: {
        product_and_flows: 'pending',
        architecture_and_design: 'pending',
        delivery_and_traceability: 'pending',
      },
      failedBatch: null,
      error: null,
      data: null,
      generatedAt: null,
    };
  }
  return {
    status: dp.status || 'idle',
    inputHash: dp.inputHash || '',
    batches: {
      product_and_flows: dp.batches?.product_and_flows || 'pending',
      architecture_and_design: dp.batches?.architecture_and_design || 'pending',
      delivery_and_traceability: dp.batches?.delivery_and_traceability || 'pending',
    },
    failedBatch: dp.failedBatch || null,
    error: dp.error?.code ? dp.error : null,
    data: dp.data || null,
    generatedAt: dp.generatedAt || null,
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
    structured: brief.structured || null,
    developerPack: formatDeveloperPackSummary(brief.developerPack),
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
    structured: snapshot.structured || null,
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
  const reqs = await Requirement.find({ project: projectId }).lean();
  const liveSnapshot = buildBriefSnapshot(
    project,
    reqs,
    project.pendingQuestions || []
  );

  if (!latest) {
    return {
      brief: {
        id: null,
        project: project._id.toString(),
        version: 0,
        ...liveSnapshot,
        developerPack: formatDeveloperPackSummary(null),
        isStaleComparedToLive: false,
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

  const formatted = formatBriefVersion(latest);
  // Check whether requirements/questions were modified after latest BriefVersion was saved
  const latestReqTs = reqs.reduce(
    (max, r) => Math.max(max, new Date(r.updatedAt || 0).getTime()),
    0
  );
  const briefTs = new Date(latest.createdAt || 0).getTime();
  const isStaleComparedToLive =
    latestReqTs > briefTs + 2000 ||
    JSON.stringify(liveSnapshot.openQuestions || []) !==
      JSON.stringify(latest.openQuestions || []);

  if (!formatted.structured) {
    formatted.structured = liveSnapshot.structured;
  }
  formatted.isStaleComparedToLive = isStaleComparedToLive;
  formatted.liveStructured = liveSnapshot.structured;

  return {
    brief: formatted,
    approval: formatApproval(approval),
  };
}

export async function updateBrief(ownerId, projectId, edits) {
  const project = await assertProjectOwned(ownerId, projectId);
  const latest = await BriefVersion.findOne({ project: projectId })
    .sort({ version: -1 })
    .lean();

  let base;
  const reqs = await Requirement.find({ project: projectId }).lean();
  const liveBase = buildBriefSnapshot(project, reqs, project.pendingQuestions || []);
  if (latest) {
    base = {
      title: latest.title || project.title,
      summary: latest.summary || '',
      sections: { ...(latest.sections || {}) },
      confirmedChecklist: [...(latest.confirmedChecklist || [])],
      openQuestions: [...(latest.openQuestions || [])],
      structured: latest.structured || liveBase.structured,
    };
  } else {
    base = liveBase;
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
    structured: base.structured || null,
  };
  if (mergedSnapshot.structured) {
    mergedSnapshot.structured = {
      ...mergedSnapshot.structured,
      problemSummary: mergedSnapshot.summary || mergedSnapshot.structured.problemSummary,
      budget: mergedSnapshot.sections.budget || mergedSnapshot.structured.budget,
      deadline: mergedSnapshot.sections.deadline || mergedSnapshot.structured.deadline,
      pagesOrScreens: mergedSnapshot.sections.pages || mergedSnapshot.structured.pagesOrScreens,
      acceptance: mergedSnapshot.sections.acceptance || mergedSnapshot.structured.acceptance,
      support: mergedSnapshot.sections.responsibilities || mergedSnapshot.structured.support,
      design: {
        ...(mergedSnapshot.structured.design || {}),
        style:
          edits.sections?.design !== undefined
            ? edits.sections.design
            : mergedSnapshot.structured.design?.style || 'To be confirmed',
      },
      summaryStrip: {
        ...(mergedSnapshot.structured.summaryStrip || {}),
        budget: mergedSnapshot.sections.budget || mergedSnapshot.structured.summaryStrip?.budget || 'To be confirmed',
        goLive: mergedSnapshot.sections.deadline || mergedSnapshot.structured.summaryStrip?.goLive || 'To be confirmed',
        support: mergedSnapshot.sections.responsibilities || mergedSnapshot.structured.summaryStrip?.support || 'To be confirmed',
      },
    };
  }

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
