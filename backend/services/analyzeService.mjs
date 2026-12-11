import mongoose from 'mongoose';
import { Project } from '../models/Project.mjs';
import { Message } from '../models/Message.mjs';
import {
  GROUP_TO_LEGACY_SLOT,
  LEGACY_SLOT_TO_GROUP,
  Requirement,
} from '../models/Requirement.mjs';
import { AppError } from '../utils/AppError.mjs';
import { logError, logInfo } from '../utils/logger.mjs';
import {
  ensureDescriptiveValue,
  quoteSupportsItem,
} from '../utils/requirementGuard.mjs';
import { callAiAnalyze } from './aiClientService.mjs';
import {
  buildBriefSnapshot,
  createBriefVersion,
  formatBriefVersion,
  getLatestBrief,
} from './briefService.mjs';
import { BriefVersion } from '../models/BriefVersion.mjs';
import { buildRuleBasedFallbackChecklist } from './fallbackService.mjs';
import { formatProject } from './projectService.mjs';
import {
  ensureLegacySlotRequirements,
  ensureProjectRequirements,
  formatRequirement,
} from './requirementService.mjs';

const MAJOR_SLOTS = new Set([
  'features',
  'core_flow',
  'deliverables',
  'pages',
  'design',
  'content_ownership',
  'budget',
  'deadline',
  'acceptance',
]);

function dedupSources(sources) {
  const seenQuotes = new Set();
  const out = [];
  for (const s of sources) {
    const qKey = (s.quote || '').trim();
    if (!qKey || seenQuotes.has(qKey)) continue;
    seenQuotes.add(qKey);
    out.push(s);
  }
  return out;
}

function normalizeComparable(val) {
  return (val || '').trim().toLowerCase().replace(/\s+/g, ' ');
}

function findExactQuoteSpan(quote, sourceText) {
  if (!quote || !sourceText) return null;
  if (sourceText.includes(quote)) return quote;
  const trimmed = quote.trim();
  if (trimmed && sourceText.includes(trimmed)) return trimmed;

  const normChars = [];
  const idxMap = [];
  let prevSpace = false;
  for (let i = 0; i < sourceText.length; i += 1) {
    let ch = sourceText[i];
    if (ch === '’' || ch === '‘' || ch === '`') ch = "'";
    else if (ch === '“' || ch === '”') ch = '"';
    else if (ch === '–' || ch === '—') ch = '-';
    else if (/\s/.test(ch)) ch = ' ';

    if (ch === ' ') {
      if (prevSpace || normChars.length === 0) continue;
      prevSpace = true;
    } else {
      prevSpace = false;
    }
    normChars.push(ch.toLowerCase());
    idxMap.push(i);
  }

  const normSource = normChars.join('').trimEnd();
  const normQChars = [];
  let prevSpaceQ = false;
  for (let i = 0; i < trimmed.length; i += 1) {
    let ch = trimmed[i];
    if (ch === '’' || ch === '‘' || ch === '`') ch = "'";
    else if (ch === '“' || ch === '”') ch = '"';
    else if (ch === '–' || ch === '—') ch = '-';
    else if (/\s/.test(ch)) ch = ' ';
    if (ch === ' ') {
      if (prevSpaceQ || normQChars.length === 0) continue;
      prevSpaceQ = true;
    } else {
      prevSpaceQ = false;
    }
    normQChars.push(ch.toLowerCase());
  }
  const normQuote = normQChars.join('').trimEnd();
  if (!normQuote) return null;

  const pos = normSource.indexOf(normQuote);
  if (pos === -1) return null;

  const startIdx = idxMap[pos];
  const endIdx = idxMap[Math.min(pos + normQuote.length - 1, idxMap.length - 1)] + 1;
  const span = sourceText.slice(startIdx, endIdx);
  return span && sourceText.includes(span) ? span : null;
}

function briefSnapshotsMatch(a, b) {
  if (!a || !b) return false;
  return (
    a.summary === b.summary &&
    JSON.stringify(a.sections || {}) === JSON.stringify(b.sections || {}) &&
    JSON.stringify(a.confirmedChecklist || []) ===
      JSON.stringify(b.confirmedChecklist || []) &&
    JSON.stringify(a.openQuestions || []) ===
      JSON.stringify(b.openQuestions || []) &&
    JSON.stringify(a.structured || null) === JSON.stringify(b.structured || null)
  );
}

/**
 * Re-check every quote returned by AI in Node against stored client messages.
 * Developer messages are never accepted as evidence.
 */
function recheckAiSources(aiItem, clientMessageMap) {
  if (aiItem.status === 'suggested') {
    return {
      validSources: [],
      status: 'suggested',
      needsReview: false,
      rejectedAny: false,
      cleanValue: ensureDescriptiveValue(aiItem.value, aiItem.label, 'suggested'),
    };
  }

  const validSources = [];
  let rejectedAny = false;

  for (const src of aiItem.sources || []) {
    const clientText = clientMessageMap.get(src.messageId);
    const exactSpan =
      clientText !== undefined ? findExactQuoteSpan(src.quote, clientText) : null;
    if (exactSpan) {
      validSources.push({
        messageId: new mongoose.Types.ObjectId(src.messageId),
        quote: exactSpan,
      });
    } else {
      rejectedAny = true;
    }
  }

  let status = aiItem.status;
  let needsReview = Boolean(aiItem.needsReview);
  const group = aiItem.group || LEGACY_SLOT_TO_GROUP[aiItem.slot] || 'features';
  const itemKey = aiItem.itemKey || aiItem.id || aiItem.slot || '';
  const hasAnsweredQuestion = Boolean(aiItem.answeredQuestion?.questionText);

  if (rejectedAny) {
    needsReview = true;
  }
  if (
    ['confirmed', 'unclear', 'delegated', 'not_relevant'].includes(status) &&
    validSources.length === 0
  ) {
    needsReview = true;
    if (status === 'confirmed') {
      status = 'unclear';
    }
  } else if (status === 'confirmed' && validSources.length > 0) {
    const supported = quoteSupportsItem({
      group,
      itemKey,
      label: aiItem.label,
      value: aiItem.value,
      quote: validSources[0].quote,
      hasAnsweredQuestion,
    });
    if (!supported) {
      validSources.length = 0;
      needsReview = true;
      status = 'suggested';
    }
  } else if (status === 'unclear' && validSources.length > 0) {
    const supported = quoteSupportsItem({
      group,
      itemKey,
      label: aiItem.label,
      value: aiItem.value,
      quote: validSources[0].quote,
      hasAnsweredQuestion,
    });
    if (!supported) {
      validSources.length = 0;
      needsReview = true;
    }
  }

  const deduped = dedupSources(validSources);
  const cleanValue = ensureDescriptiveValue(
    aiItem.value,
    aiItem.label,
    status,
    deduped[0]?.quote || '',
    aiItem.answeredQuestion?.questionText || ''
  );

  return {
    validSources: deduped,
    status,
    needsReview,
    rejectedAny,
    cleanValue,
  };
}

function buildAskedQuestionsPayload(lockedProject, extraFlatPrev = []) {
  const history = (lockedProject.askedQuestionHistory || []).map((q) => ({
    questionId: q.questionId,
    targetItemId: q.targetItemId || '',
    targetLabel: q.targetLabel || '',
    text: q.text,
    options: q.options || [],
    palettes: q.palettes || [],
    answered: Boolean(q.answered),
  }));
  const byId = new Map(history.map((h) => [h.questionId, h]));

  for (const q of lockedProject.pendingQuestions || []) {
    if (!q.text) continue;
    if (!byId.has(q.id)) {
      const entry = {
        questionId: q.id,
        targetItemId: q.targetItemId || q.targetDetailKey || q.slot || '',
        targetLabel: q.targetItemLabel || '',
        text: q.text,
        options: q.options || [],
        palettes: q.palettes || [],
        answered: q.status === 'answered',
      };
      byId.set(q.id, entry);
      history.push(entry);
    }
  }

  const prevSet = new Set(extraFlatPrev.filter(Boolean));
  for (const h of history) {
    if (h.text) prevSet.add(h.text);
  }
  for (const acQ of lockedProject.autoClarify?.askedQuestions || []) {
    if (acQ.text) prevSet.add(acQ.text);
  }

  return {
    askedQuestions: history.slice(-20),
    previousQuestions: Array.from(prevSet),
  };
}

export async function runProjectAnalysis(ownerId, projectId, options = {}) {
  if (!mongoose.Types.ObjectId.isValid(projectId)) {
    throw new AppError(404, 'PROJECT_NOT_FOUND', 'Project not found');
  }

  // Atomic per-project lock allowing at most one running analysis
  const lockedProject = await Project.findOneAndUpdate(
    {
      _id: projectId,
      owner: ownerId,
      analysisInProgress: { $ne: true },
    },
    {
      $set: {
        analysisInProgress: true,
        analysisStartedAt: new Date(),
      },
    },
    { new: true }
  );

  if (!lockedProject) {
    const existing = await Project.findOne({
      _id: projectId,
      owner: ownerId,
    }).lean();
    if (!existing) {
      throw new AppError(404, 'PROJECT_NOT_FOUND', 'Project not found');
    }
    throw new AppError(
      409,
      'ANALYSIS_IN_PROGRESS',
      'An analysis is already running for this project'
    );
  }

  try {
    if (!lockedProject.aiConsent?.granted) {
      throw new AppError(
        403,
        'AI_CONSENT_REQUIRED',
        'AI consent is required before analyzing project messages'
      );
    }

    const [messages, reqDocs] = await Promise.all([
      Message.find({ project: projectId }).sort({ sentAt: 1, createdAt: 1 }).lean(),
      ensureProjectRequirements(projectId),
    ]);

    const clientMessageMap = new Map();
    for (const msg of messages) {
      if (msg.sender === 'client') {
        clientMessageMap.set(msg._id.toString(), msg.text);
      }
    }

    const { askedQuestions, previousQuestions } = buildAskedQuestionsPayload(
      lockedProject,
      options.previousQuestions || []
    );

    const formattedCurrentReqs = reqDocs.map(formatRequirement);
    const aiPayload = {
      projectId: lockedProject._id.toString(),
      mode: options.mode === 'auto_clarify' ? 'auto_clarify' : 'manual',
      messages: messages.map((m) => ({
        id: m._id.toString(),
        sender: m.sender === 'system' ? 'developer' : m.sender,
        text: m.text,
        sentAt: new Date(m.sentAt || m.createdAt).toISOString(),
      })),
      currentRequirements: formattedCurrentReqs.map((r) => ({
        id: r.itemKey || r.id,
        itemKey: r.itemKey || r.id,
        slot: r.slot,
        group: r.group,
        label: r.label,
        whyItMatters: r.whyItMatters || '',
        importance: r.importance || 'should',
        answerType: r.answerType || 'text',
        order: r.order || 0,
        value: r.value || '',
        status: r.status,
        sources: r.sources || [],
        answeredQuestion: r.answeredQuestion || null,
        options: r.options || [],
        palettes: r.palettes || [],
        needsReview: Boolean(r.needsReview),
        conflict: Boolean(r.conflict),
        deferred: Boolean(r.deferred),
        editedByDeveloper: Boolean(r.editedByDeveloper),
      })),
      currentUnderstanding: lockedProject.projectUnderstanding || null,
      askedQuestions,
      previousQuestions,
      ...(options.regenerateTarget ? { regenerateTarget: options.regenerateTarget } : {}),
    };

    let aiResult;
    try {
      aiResult = await callAiAnalyze(aiPayload);
    } catch (err) {
      const errorCode = err?.code || 'AI_UNAVAILABLE';
      const errorMessage = err?.message || 'AI analysis unavailable';
      logError('ai_analyze_failed', {
        projectId: lockedProject._id.toString(),
        errorCode,
        statusCode: err?.statusCode || 503,
      });

      lockedProject.lastAiError = {
        code: errorCode,
        message: errorMessage,
        at: new Date(),
      };
      lockedProject.lastAiMode = 'fallback';
      lockedProject.lastAiModeAt = new Date();
      if (lockedProject.stage === 'wait') {
        lockedProject.stage = 'review';
      }
      await lockedProject.save();

      const fallbackChecklist = buildRuleBasedFallbackChecklist(reqDocs, messages);
      const latestBriefData = await getLatestBrief(ownerId, projectId);

      return {
        aiUnavailable: true,
        fallback: true,
        aiMode: 'fallback',
        message: 'AI analysis unavailable',
        error: { code: errorCode, message: errorMessage },
        project: formatProject(lockedProject),
        requirements: formattedCurrentReqs,
        brief: latestBriefData.brief,
        approval: latestBriefData.approval,
        fallbackChecklist,
      };
    }

    // Determine whether response uses the new dynamic checklist model vs legacy 11-slot test mock
    const isDynamicResponse =
      Boolean(aiResult.understanding?.projectTypeLabel || aiResult.understanding?.industry) ||
      aiResult.requirements.some((r) => Boolean(r.itemKey));

    // Re-verify conflict values against stored client quotes
    const verifiedConflictsMap = new Map();
    for (const conflict of aiResult.conflicts || []) {
      const key = conflict.itemId || conflict.slot;
      const checkedValues = (conflict.values || []).map((cv) => {
        if (cv.messageId === 'developer' || cv.messageId === 'previous') {
          return cv;
        }
        const text = clientMessageMap.get(cv.messageId);
        const exact = text && cv.quote ? findExactQuoteSpan(cv.quote, text) : null;
        if (exact) {
          return { value: cv.value, messageId: cv.messageId, quote: exact };
        }
        return { value: cv.value, messageId: cv.messageId, quote: '' };
      });
      verifiedConflictsMap.set(key, checkedValues);
    }

    if (isDynamicResponse) {
      // Remove unedited empty legacy placeholder docs if transitioning cleanly to a planned checklist
      const emptyLegacyIds = reqDocs
        .filter((r) => !r.itemKey && !r.editedByDeveloper && r.status === 'missing' && !r.value?.trim())
        .map((r) => r._id);
      if (emptyLegacyIds.length > 0) {
        await Requirement.deleteMany({ _id: { $in: emptyLegacyIds } });
      }

      const existingByKey = new Map();
      const existingById = new Map();
      for (const r of reqDocs) {
        existingById.set(r._id.toString(), r);
        if (r.itemKey) existingByKey.set(r.itemKey, r);
      }

      for (let idx = 0; idx < aiResult.requirements.length; idx += 1) {
        const aiItem = aiResult.requirements[idx];
        const key = aiItem.itemKey || aiItem.id;
        const checked = recheckAiSources(aiItem, clientMessageMap);
        const existing = existingByKey.get(key) || existingById.get(aiItem.id);
        const conflictValues =
          verifiedConflictsMap.get(key) || verifiedConflictsMap.get(aiItem.slot) || [];
        const hasConflict = Boolean(aiItem.conflict) || conflictValues.length > 0;
        const group = aiItem.group || LEGACY_SLOT_TO_GROUP[aiItem.slot] || 'features';
        const slot = aiItem.slot || GROUP_TO_LEGACY_SLOT[group] || 'features';

        if (!existing) {
          await Requirement.create({
            project: projectId,
            itemKey: key,
            group,
            slot,
            label: aiItem.label,
            whyItMatters: aiItem.whyItMatters || '',
            importance: aiItem.importance || 'should',
            answerType: aiItem.answerType || 'text',
            order: typeof aiItem.order === 'number' ? aiItem.order : idx,
            value: checked.status === 'missing' ? '' : checked.cleanValue,
            status: hasConflict ? 'unclear' : checked.status,
            sources: checked.status === 'missing' || checked.status === 'suggested' ? [] : checked.validSources,
            answeredQuestion: aiItem.answeredQuestion || null,
            options: aiItem.options || [],
            palettes: aiItem.palettes || [],
            needsReview: checked.needsReview || hasConflict,
            conflict: hasConflict,
            conflictValues: hasConflict ? conflictValues : [],
            deferred: Boolean(aiItem.deferred),
            editedByDeveloper: false,
          });
          continue;
        }

        if (existing.editedByDeveloper) {
          const devValNorm = normalizeComparable(existing.value);
          const aiValNorm = normalizeComparable(aiItem.value);
          const aiHasDifferentValue =
            Boolean(aiValNorm) &&
            aiItem.status !== 'missing' &&
            aiValNorm !== devValNorm &&
            checked.validSources.length > 0;

          const existingValidSources = dedupSources(
            (existing.sources || []).filter((s) => {
              const t = clientMessageMap.get(s.messageId.toString());
              return t && s.quote && findExactQuoteSpan(s.quote, t);
            })
          );

          if (aiHasDifferentValue || aiItem.conflict) {
            const mergedConflictValues =
              conflictValues.length > 0
                ? conflictValues
                : [
                    {
                      value: existing.value,
                      messageId: 'developer',
                      quote: existing.value,
                    },
                    ...checked.validSources.map((s) => ({
                      value: aiItem.value,
                      messageId: s.messageId.toString(),
                      quote: s.quote,
                    })),
                  ];
            verifiedConflictsMap.set(key, mergedConflictValues);
            await Requirement.updateOne(
              { _id: existing._id },
              {
                $set: {
                  itemKey: existing.itemKey || key,
                  group,
                  whyItMatters: existing.whyItMatters || aiItem.whyItMatters || '',
                  importance: existing.importance || aiItem.importance || 'should',
                  answerType: existing.answerType || aiItem.answerType || 'text',
                  options: aiItem.options?.length ? aiItem.options : existing.options || [],
                  palettes: aiItem.palettes?.length ? aiItem.palettes : existing.palettes || [],
                  status: 'unclear',
                  conflict: true,
                  conflictValues: mergedConflictValues,
                  needsReview: true,
                  sources: dedupSources([...existingValidSources, ...checked.validSources]),
                  editedByDeveloper: true,
                },
              }
            );
          } else {
            await Requirement.updateOne(
              { _id: existing._id },
              {
                $set: {
                  itemKey: existing.itemKey || key,
                  group: existing.group || group,
                  whyItMatters: existing.whyItMatters || aiItem.whyItMatters || '',
                  options: aiItem.options?.length ? aiItem.options : existing.options || [],
                  palettes: aiItem.palettes?.length ? aiItem.palettes : existing.palettes || [],
                  sources: existingValidSources,
                  editedByDeveloper: true,
                },
              }
            );
          }
          continue;
        }

        await Requirement.updateOne(
          { _id: existing._id },
          {
            $set: {
              itemKey: key,
              group,
              slot,
              label: aiItem.label || existing.label,
              whyItMatters: aiItem.whyItMatters || existing.whyItMatters || '',
              importance: aiItem.importance || existing.importance || 'should',
              answerType: aiItem.answerType || existing.answerType || 'text',
              order: typeof aiItem.order === 'number' ? aiItem.order : idx,
              value: checked.status === 'missing' ? '' : checked.cleanValue,
              status: hasConflict ? 'unclear' : checked.status,
              sources: checked.status === 'missing' || checked.status === 'suggested' ? [] : checked.validSources,
              answeredQuestion:
                aiItem.answeredQuestion || existing.answeredQuestion || null,
              options: aiItem.options?.length ? aiItem.options : existing.options || [],
              palettes: aiItem.palettes?.length ? aiItem.palettes : existing.palettes || [],
              needsReview: checked.needsReview || hasConflict,
              conflict: hasConflict,
              conflictValues: hasConflict ? conflictValues : [],
              deferred: Boolean(existing.deferred || aiItem.deferred),
            },
          }
        );
      }

      if (aiResult.understanding) {
        lockedProject.projectUnderstanding = aiResult.understanding;
      }
      lockedProject.planningComplete = true;
    } else {
      // Legacy 11-slot compatibility path for existing mocked backend tests & old slot projects
      const workingDocs =
        reqDocs.length > 0 ? reqDocs : await ensureLegacySlotRequirements(projectId);
      const reqBySlot = new Map();
      const existingFeatures = [];
      for (const r of workingDocs) {
        if (r.slot === 'features') existingFeatures.push(r);
        else if (!reqBySlot.has(r.slot)) reqBySlot.set(r.slot, r);
      }

      const matchedFeatureIds = new Set();
      const findMatchingFeatureDoc = (aiItem, validSources) => {
        for (const f of existingFeatures) {
          if (!matchedFeatureIds.has(f._id.toString()) && f._id.toString() === aiItem.id) {
            return f;
          }
        }
        const aiNorm = normalizeComparable(aiItem.value);
        const aiQuotes = new Set(validSources.map((s) => (s.quote || '').trim().toLowerCase()));
        for (const f of existingFeatures) {
          if (matchedFeatureIds.has(f._id.toString()) || f.status === 'missing') continue;
          if (aiNorm && normalizeComparable(f.value) === aiNorm) return f;
          const fQuotes = (f.sources || []).map((s) => (s.quote || '').trim().toLowerCase());
          if (fQuotes.some((q) => aiQuotes.has(q))) return f;
        }
        for (const f of existingFeatures) {
          if (
            !matchedFeatureIds.has(f._id.toString()) &&
            !f.editedByDeveloper &&
            f.status === 'missing' &&
            !f.value?.trim()
          ) {
            return f;
          }
        }
        return null;
      };

      for (const aiItem of aiResult.requirements) {
        const slotName = aiItem.slot === 'booking_or_core_flow' ? 'core_flow' : aiItem.slot;
        const checked = recheckAiSources(aiItem, clientMessageMap);

        if (slotName === 'features') {
          if (checked.status === 'missing' && !aiItem.value?.trim() && !checked.needsReview) {
            const emptyExisting = existingFeatures.find(
              (f) => !matchedFeatureIds.has(f._id.toString()) && f.status === 'missing'
            );
            if (emptyExisting) matchedFeatureIds.add(emptyExisting._id.toString());
            continue;
          }
          const existing = findMatchingFeatureDoc(aiItem, checked.validSources);
          const conflictValues = verifiedConflictsMap.get('features') || [];
          const hasConflict = Boolean(aiItem.conflict) || conflictValues.length > 0;
          if (!existing) {
            const created = await Requirement.create({
              project: projectId,
              slot: 'features',
              group: 'features',
              label: aiItem.label || 'Features',
              value: checked.status === 'missing' ? '' : checked.cleanValue,
              status: hasConflict ? 'unclear' : checked.status,
              sources: checked.status === 'missing' || checked.status === 'suggested' ? [] : checked.validSources,
              needsReview: checked.needsReview || hasConflict,
              conflict: hasConflict,
              conflictValues: hasConflict ? conflictValues : [],
              deferred: Boolean(aiItem.deferred),
              editedByDeveloper: false,
            });
            matchedFeatureIds.add(created._id.toString());
          } else {
            matchedFeatureIds.add(existing._id.toString());
            if (!existing.editedByDeveloper) {
              await Requirement.updateOne(
                { _id: existing._id },
                {
                  $set: {
                    label: aiItem.label || existing.label,
                    value: checked.status === 'missing' ? '' : checked.cleanValue,
                    status: hasConflict ? 'unclear' : checked.status,
                    sources: checked.status === 'missing' || checked.status === 'suggested' ? [] : checked.validSources,
                    needsReview: checked.needsReview || hasConflict,
                    conflict: hasConflict,
                    conflictValues: hasConflict ? conflictValues : [],
                    deferred: Boolean(existing.deferred || aiItem.deferred),
                  },
                }
              );
            }
          }
          continue;
        }

        const existing = reqBySlot.get(slotName);
        if (!existing) continue;

        if (existing.editedByDeveloper) {
          const devValNorm = normalizeComparable(existing.value);
          const aiValNorm = normalizeComparable(aiItem.value);
          const aiHasDifferentValue =
            Boolean(aiValNorm) &&
            aiItem.status !== 'missing' &&
            aiValNorm !== devValNorm &&
            checked.validSources.length > 0;

          const existingValidSources = dedupSources(
            (existing.sources || []).filter((s) => {
              const t = clientMessageMap.get(s.messageId.toString());
              return t && s.quote && findExactQuoteSpan(s.quote, t);
            })
          );

          if (aiHasDifferentValue || aiItem.conflict) {
            const conflictValues = verifiedConflictsMap.get(slotName) || [
              {
                value: existing.value,
                messageId: 'developer',
                quote: existing.value,
              },
              ...checked.validSources.map((s) => ({
                value: aiItem.value,
                messageId: s.messageId.toString(),
                quote: s.quote,
              })),
            ];
            verifiedConflictsMap.set(slotName, conflictValues);
            await Requirement.updateOne(
              { _id: existing._id },
              {
                $set: {
                  status: 'unclear',
                  conflict: true,
                  conflictValues,
                  needsReview: true,
                  sources: dedupSources([...existingValidSources, ...checked.validSources]),
                  editedByDeveloper: true,
                },
              }
            );
          } else {
            await Requirement.updateOne(
              { _id: existing._id },
              {
                $set: {
                  sources: existingValidSources,
                  editedByDeveloper: true,
                },
              }
            );
          }
          continue;
        }

        const conflictValues = verifiedConflictsMap.get(slotName) || [];
        const hasConflict = Boolean(aiItem.conflict) || conflictValues.length > 0;
        const safeLabel =
          slotName === 'core_flow' &&
          (!aiItem.label || aiItem.label.trim().toLowerCase() === 'booking or core flow')
            ? 'Core user flow'
            : aiItem.label || existing.label;

        await Requirement.updateOne(
          { _id: existing._id },
          {
            $set: {
              label: safeLabel,
              value: checked.status === 'missing' ? '' : checked.cleanValue,
              status: hasConflict ? 'unclear' : checked.status,
              sources: checked.status === 'missing' || checked.status === 'suggested' ? [] : checked.validSources,
              needsReview: checked.needsReview || hasConflict,
              conflict: hasConflict,
              conflictValues: hasConflict ? conflictValues : [],
              deferred: Boolean(existing.deferred || aiItem.deferred),
            },
          }
        );
      }

      const currentFeatureDocs = await Requirement.find({
        project: projectId,
        slot: 'features',
      }).lean();
      if (currentFeatureDocs.some((f) => f.status !== 'missing' || f.editedByDeveloper)) {
        const emptyIds = currentFeatureDocs
          .filter((f) => !f.editedByDeveloper && f.status === 'missing' && !f.value?.trim())
          .map((f) => f._id);
        if (emptyIds.length > 0) {
          await Requirement.deleteMany({ _id: { $in: emptyIds } });
        }
      }
    }

    const updatedReqs = await ensureProjectRequirements(projectId);
    const verifiedConflicts = Array.from(verifiedConflictsMap.entries()).map(
      ([slotOrId, values]) => ({
        itemId: slotOrId,
        slot: LEGACY_SLOT_TO_GROUP[slotOrId] ? slotOrId : (updatedReqs.find((r) => r.itemKey === slotOrId)?.slot || slotOrId),
        group: updatedReqs.find((r) => r.itemKey === slotOrId)?.group || LEGACY_SLOT_TO_GROUP[slotOrId] || 'features',
        values,
      })
    );

    const hasOpenImportantOrConflict = updatedReqs.some((r) => {
      if (r.deferred || r.status === 'not_relevant' || r.status === 'suggested') return false;
      if (r.conflict || r.needsReview || r.status === 'unclear') return true;
      if (isDynamicResponse) {
        return (
          ['must', 'should'].includes(r.importance) &&
          !['confirmed', 'delegated', 'not_relevant', 'suggested'].includes(r.status)
        );
      }
      return MAJOR_SLOTS.has(r.slot) && r.status !== 'confirmed';
    });

    const settledTargetIds = new Set(
      updatedReqs
        .filter((r) => ['confirmed', 'delegated', 'not_relevant', 'suggested'].includes(r.status) || r.deferred)
        .map((r) => r.itemKey || r._id.toString())
    );

    const effectiveAction = hasOpenImportantOrConflict ? 'ask' : aiResult.action;
    const nextStage = effectiveAction === 'draft' ? 'approve' : 'review';

    const prevQuestions = (lockedProject.pendingQuestions || []).map((q) =>
      typeof q.toObject === 'function' ? q.toObject() : { ...q }
    );
    const prevById = new Map(prevQuestions.map((q) => [q.id, q]));
    const prevByText = new Map(
      prevQuestions.map((q) => [`${q.targetItemId || q.slot}::${normalizeComparable(q.text)}`, q])
    );

    lockedProject.pendingQuestions = (aiResult.questions || [])
      .filter((q) => {
        const targetId = q.targetItemId || q.targetDetailKey || q.slot || '';
        return !targetId || !settledTargetIds.has(targetId);
      })
      .map((q) => {
      const targetId = q.targetItemId || q.targetDetailKey || q.slot || '';
      const exactPrev =
        prevById.get(q.id) ||
        prevByText.get(`${targetId}::${normalizeComparable(q.text)}`);
      const textUnchanged =
        exactPrev &&
        normalizeComparable(exactPrev.text) === normalizeComparable(q.text);

      return {
        id: q.id,
        targetItemId: targetId,
        targetItemLabel: q.targetItemLabel || '',
        group: q.group || 'features',
        slot: q.slot || 'features',
        text: q.text,
        whyItMatters: q.whyItMatters || q.reason || '',
        reason: q.reason || q.whyItMatters || '',
        impact: q.impact ?? 50,
        answerType: q.answerType || 'choice',
        options: q.options || [],
        palettes: q.palettes || [],
        isConflictResolution: Boolean(q.isConflictResolution),
        approved: textUnchanged ? Boolean(exactPrev.approved) : false,
        status: textUnchanged ? exactPrev.status || 'pending' : 'pending',
        copiedAt: textUnchanged ? exactPrev.copiedAt || null : null,
        sentAt: textUnchanged ? exactPrev.sentAt || null : null,
        sentChannel: textUnchanged ? exactPrev.sentChannel || null : null,
        sentRecipient: textUnchanged ? exactPrev.sentRecipient || null : null,
      };
    });

    // Update askedQuestionHistory: mark settled targets answered + append newly generated questions with options
    const nextHistory = (lockedProject.askedQuestionHistory || []).map((hq) => {
      const plain = typeof hq.toObject === 'function' ? hq.toObject() : { ...hq };
      if (plain.targetItemId && settledTargetIds.has(plain.targetItemId)) {
        return { ...plain, answered: true };
      }
      return plain;
    });
    const histById = new Set(nextHistory.map((h) => h.questionId));
    for (const q of lockedProject.pendingQuestions) {
      if (!histById.has(q.id)) {
        nextHistory.push({
          questionId: q.id,
          targetItemId: q.targetItemId || '',
          targetLabel: q.targetItemLabel || '',
          text: q.text,
          options: q.options || [],
          palettes: q.palettes || [],
          answered: false,
          askedAt: new Date(),
        });
        histById.add(q.id);
      }
    }
    lockedProject.askedQuestionHistory = nextHistory.slice(-50);

    lockedProject.conflicts = verifiedConflicts;
    lockedProject.stage = nextStage;
    lockedProject.lastAiError = { code: null, message: null, at: null };
    lockedProject.lastAiMode = aiResult.meta?.mode || 'mock';
    lockedProject.lastAiModeAt = new Date();
    await lockedProject.save();

    const snapshot = buildBriefSnapshot(
      lockedProject,
      updatedReqs,
      lockedProject.pendingQuestions
    );
    const latestBrief = await BriefVersion.findOne({ project: projectId })
      .sort({ version: -1 })
      .lean();

    let activeBrief;
    if (!latestBrief || !briefSnapshotsMatch(snapshot, latestBrief)) {
      activeBrief = await createBriefVersion({
        projectId,
        snapshot,
        createdBy: 'agent',
        changeNote: latestBrief
          ? 'Updated after client message analysis'
          : 'Initial draft from requirement analysis',
      });
    } else {
      activeBrief = latestBrief;
    }

    logInfo('ai_analyze_completed', {
      projectId: lockedProject._id.toString(),
      stage: nextStage,
      action: effectiveAction,
      durationMs: aiResult.meta?.durationMs,
      cached: aiResult.meta?.cached,
    });

    const formattedProject = formatProject(lockedProject);
    return {
      aiUnavailable: false,
      fallback: false,
      aiMode: lockedProject.lastAiMode,
      project: formattedProject,
      requirements: updatedReqs.map(formatRequirement),
      conflicts: verifiedConflicts,
      questions: formattedProject.pendingQuestions,
      aiQuestions: aiResult.questions || [],
      action: effectiveAction,
      understanding: aiResult.understanding || lockedProject.projectUnderstanding || null,
      signals: aiResult.signals || {
        hasClientQuestionToUs: false,
        hasPriceOrLegalNegotiation: false,
        hasStopRequest: false,
      },
      brief: formatBriefVersion(activeBrief),
      meta: aiResult.meta,
    };
  } finally {
    await Project.updateOne(
      { _id: projectId },
      { $set: { analysisInProgress: false, analysisStartedAt: null } }
    );
  }
}
