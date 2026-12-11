import { BriefVersion } from '../models/BriefVersion.mjs';
import { Message } from '../models/Message.mjs';
import { Project } from '../models/Project.mjs';
import { Requirement } from '../models/Requirement.mjs';
import { AppError } from '../utils/AppError.mjs';
import { logError, logInfo } from '../utils/logger.mjs';
import { formatQuestionForClientText } from '../utils/questionFormatter.mjs';
import { runProjectAnalysis } from './analyzeService.mjs';
import {
  buildBriefSnapshot,
  createBriefVersion,
  formatBriefVersion,
} from './briefService.mjs';
import {
  sendAutoClarifyQuestionEmail,
  syncGmailThreadReplies,
} from './gmailService.mjs';
import { formatProject } from './projectService.mjs';
import { ensureProjectRequirements } from './requirementService.mjs';

export const AUTO_CLARIFY_POLL_INTERVAL_MS = 60 * 1000;
export const AUTO_CLARIFY_MAX_QUESTIONS = 10;
const POLL_LOCK_STALE_MS = 2 * 60 * 1000;

const IMPORTANT_SLOTS = new Set([
  'features',
  'core_flow',
  'deliverables',
  'budget',
  'deadline',
  'design',
  'acceptance',
]);

const SLOT_PRIORITY_BONUS = {
  goal: 10,
  goal_and_users: 10,
  target_users: 10,
  features: 9,
  core_flow: 8,
  integrations: 7,
  constraints: 6,
  deadline: 6,
  budget: 5,
  content_ownership: 4,
  deliverables: 4,
  design: 3,
  acceptance: 2,
  responsibilities: 2,
  pages: 1,
};

const STOP_WORDS = new Set([
  'a', 'an', 'the', 'is', 'are', 'was', 'were', 'be', 'been', 'to', 'of',
  'for', 'in', 'on', 'at', 'with', 'or', 'and', 'do', 'does', 'did', 'you',
  'your', 'we', 'our', 'would', 'like', 'any', 'what', 'which', 'how', 'when',
  'where', 'who', 'can', 'could', 'need', 'needs', 'want', 'should', 'will',
  'please', 'share', 'let', 'know', 'if', 'about', 'there', 'this', 'that',
]);

const TECH_JARGON_TERMS = [
  'api',
  'rest',
  'graphql',
  'oauth',
  'jwt',
  'postgresql',
  'postgres',
  'mongodb',
  'redis',
  'docker',
  'kubernetes',
  'ci/cd',
  'microservice',
  'microservices',
  'webhook',
  'webhooks',
  'schema',
  'orm',
  'sdk',
  'ssr',
  'spa',
];

const GREETING_BY_LANG = {
  es: 'Hola',
  fr: 'Bonjour',
  de: 'Hallo',
  pt: 'Ola',
  hi: 'Namaste',
  en: 'Hi',
};

const SIGNOFF_BY_LANG = {
  es: 'Saludos cordiales,',
  fr: 'Cordialement,',
  de: 'Viele Gruesse,',
  pt: 'Atenciosamente,',
  hi: 'Dhanyavaad,',
  en: 'Best regards,',
};

function normalizeComparable(value) {
  return String(value || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

function tokenizeContentWords(text) {
  return new Set(
    normalizeComparable(text)
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter((word) => word && !STOP_WORDS.has(word) && word.length > 2)
  );
}

export function isQuestionSimilar(candidateText, previousTexts = []) {
  const normCandidate = normalizeComparable(candidateText);
  if (!normCandidate) return true;
  const candidateTokens = tokenizeContentWords(normCandidate);

  for (const prev of previousTexts) {
    const normPrev = normalizeComparable(prev);
    if (!normPrev) continue;
    if (normCandidate === normPrev) return true;
    if (
      normCandidate.length > 15 &&
      (normPrev.includes(normCandidate) || normCandidate.includes(normPrev))
    ) {
      return true;
    }

    const prevTokens = tokenizeContentWords(normPrev);
    if (candidateTokens.size === 0 || prevTokens.size === 0) continue;

    let intersection = 0;
    for (const token of candidateTokens) {
      if (prevTokens.has(token)) intersection += 1;
    }
    const union = candidateTokens.size + prevTokens.size - intersection;
    if (union > 0 && intersection / union >= 0.55) {
      return true;
    }
  }
  return false;
}

function usesUnmentionedJargon(questionText, clientMessages = []) {
  const qLower = normalizeComparable(questionText);
  const clientCorpus = normalizeComparable(
    clientMessages.map((m) => m.text || '').join(' ')
  );
  for (const term of TECH_JARGON_TERMS) {
    const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const regex = new RegExp(`\\b${escaped}\\b`, 'i');
    if (regex.test(qLower) && !regex.test(clientCorpus)) {
      return term;
    }
  }
  return null;
}

function isTargetRelevantInUnderstanding(targetKey, slot, understanding) {
  const details = Array.isArray(understanding?.neededDetails)
    ? understanding.neededDetails
    : [];
  if (details.length === 0) return true;

  const keyLower = normalizeComparable(targetKey);
  const slotLower = normalizeComparable(slot);
  for (const detail of details) {
    const dKey = normalizeComparable(detail.key);
    const dSlot = normalizeComparable(detail.slot);
    if (
      (keyLower && dKey === keyLower) ||
      (slotLower && dSlot === slotLower)
    ) {
      if (detail.status === 'not_relevant' || detail.needed === false) {
        return false;
      }
      if (detail.status === 'confirmed' && dSlot !== 'features') {
        return false;
      }
    }
  }
  return true;
}

function isSlotOpenInRequirements(targetKeyOrSlot, requirements = []) {
  const matching = requirements.filter(
    (r) => r.itemKey === targetKeyOrSlot || r.slot === targetKeyOrSlot
  );
  if (matching.length === 0) return true;

  if (matching.every((r) => Boolean(r.deferred) || r.status === 'not_relevant' || r.status === 'delegated')) {
    return false;
  }

  const active = matching.filter(
    (r) => !r.deferred && r.status !== 'not_relevant' && r.status !== 'delegated'
  );
  if (active.some((r) => r.status === 'unclear' || r.status === 'missing')) {
    return true;
  }
  return false;
}

export function validateClarifyQuestion(
  question,
  requirements = [],
  askedQuestions = [],
  clientMessages = [],
  understanding = null
) {
  if (!question || typeof question.text !== 'string') {
    return { valid: false, reason: 'missing_question_text' };
  }

  const text = question.text.trim();
  if (!text) {
    return { valid: false, reason: 'empty_question_text' };
  }

  if (text.toLowerCase().includes('final decision')) {
    return { valid: false, reason: 'banned_template' };
  }

  const wordCount = text.split(/\s+/).filter(Boolean).length;
  if (wordCount >= 25) {
    return { valid: false, reason: 'exceeds_25_words' };
  }

  const questionMarks = (text.match(/\?/g) || []).length;
  if (questionMarks > 1) {
    return { valid: false, reason: 'multiple_questions' };
  }

  const jargon = usesUnmentionedJargon(text, clientMessages);
  if (jargon) {
    return { valid: false, reason: `unmentioned_jargon:${jargon}` };
  }

  const slot = question.slot === 'booking_or_core_flow' ? 'core_flow' : question.slot;
  const targetKey = question.targetItemId || question.targetDetailKey || slot;

  if (!isTargetRelevantInUnderstanding(targetKey, slot, understanding)) {
    return { valid: false, reason: 'target_not_relevant_or_confirmed' };
  }

  if (targetKey && !isSlotOpenInRequirements(targetKey, requirements)) {
    return { valid: false, reason: 'target_already_confirmed_or_deferred' };
  }

  // Ask about colours only after project & design style are understood
  if (
    targetKey.toLowerCase().includes('colour') ||
    targetKey.toLowerCase().includes('color') ||
    targetKey.toLowerCase().includes('palette')
  ) {
    const styleReqs = requirements.filter(
      (r) =>
        (r.group === 'design' || r.slot === 'design') &&
        !(r.itemKey || r.label || '').toLowerCase().includes('colour') &&
        !(r.itemKey || r.label || '').toLowerCase().includes('color')
    );
    const styleReady =
      styleReqs.length === 0 ||
      styleReqs.every(
        (r) =>
          r.deferred ||
          ['confirmed', 'delegated', 'not_relevant'].includes(r.status)
      );
    if (!styleReady) {
      return { valid: false, reason: 'colours_before_style_understood' };
    }
  }

  // Keep pages deferred until main scope is confirmed
  if (slot === 'pages' || question.group === 'pages_or_screens') {
    const scopeReqs = requirements.filter(
      (r) =>
        ['goal_and_users', 'features', 'user_flow'].includes(r.group) ||
        ['features', 'core_flow', 'deliverables'].includes(r.slot)
    );
    const hasOpenScope = scopeReqs.some(
      (r) =>
        !r.deferred &&
        r.importance === 'must' &&
        !['confirmed', 'delegated', 'not_relevant'].includes(r.status)
    );
    if (hasOpenScope) {
      return { valid: false, reason: 'pages_before_scope_confirmed' };
    }
  }

  const previousTexts = askedQuestions.map((q) => q.text).filter(Boolean);
  if (isQuestionSimilar(text, previousTexts)) {
    return { valid: false, reason: 'similar_to_earlier_question' };
  }

  return { valid: true, reason: null, targetKey, slot };
}

function selectBestValidQuestion(
  questions = [],
  requirements = [],
  askedQuestions = [],
  clientMessages = [],
  understanding = null
) {
  const scored = (questions || []).map((q, index) => {
    const slot = q.slot === 'booking_or_core_flow' ? 'core_flow' : q.slot;
    const bonus = SLOT_PRIORITY_BONUS[q.targetDetailKey] ?? SLOT_PRIORITY_BONUS[slot] ?? 2;
    return { q, bonus, index };
  });
  // Preserve higher ranker impact, breaking ties by priority bonus
  scored.sort((a, b) => (b.q.impact || 0) - (a.q.impact || 0) || b.bonus - a.bonus || a.index - b.index);

  const rejections = [];
  for (const item of scored) {
    if (item.q?.status === 'sent') {
      rejections.push({ questionId: item.q.id, reason: 'already_sent', targetKey: item.q.targetDetailKey || item.q.slot });
      continue;
    }
    const check = validateClarifyQuestion(
      item.q,
      requirements,
      askedQuestions,
      clientMessages,
      understanding
    );
    if (check.valid) {
      return { question: item.q, targetKey: check.targetKey, slot: check.slot, rejections };
    }
    rejections.push({ questionId: item.q.id, reason: check.reason, targetKey: item.q.targetDetailKey || item.q.slot });
  }
  return { question: null, targetKey: null, slot: null, rejections };
}

function detectClientPauseTriggers(newMessages = [], signals = null) {
  if (signals?.hasStopRequest) {
    return {
      code: 'STOP_REQUESTED',
      reason: 'Client asked to pause or stop automated emails.',
    };
  }
  if (signals?.hasPriceOrLegalNegotiation) {
    return {
      code: 'PRICE_OR_LEGAL',
      reason: 'Client raised pricing negotiation, contract, NDA, or legal terms.',
    };
  }
  if (signals?.hasClientQuestionToUs) {
    return {
      code: 'CLIENT_QUESTION',
      reason: 'Client asked a direct question that needs a human reply.',
    };
  }

  const combined = newMessages.map((m) => m.text || '').join('\n');
  if (!combined.trim()) return null;

  if (
    /\b(stop emailing|stop sending|unsubscribe|do not email|don't email|stop this|no more emails|talk to a human|speak to someone|call me instead)\b/i.test(
      combined
    )
  ) {
    return {
      code: 'STOP_REQUESTED',
      reason: 'Client asked to pause or stop automated emails.',
    };
  }

  if (
    /\b(contract|nda|non-disclosure|legal|liability|indemnif|intellectual property|ip clause|terms and conditions|lawyer|attorney|discount|lower the price|lower your rate|hourly rate|fixed fee|milestone payment|penalt(?:y|ies)|refund|sla)\b/i.test(
      combined
    )
  ) {
    return {
      code: 'PRICE_OR_LEGAL',
      reason: 'Client raised pricing negotiation, contract, or legal terms.',
    };
  }

  if (
    /\b(can|could|do|does|did|will|would|are|is|what|when|where|who|whom|whose|why|how|should)\b[^.!?\n]*\?/i.test(
      combined
    )
  ) {
    return {
      code: 'CLIENT_QUESTION',
      reason: 'Client asked a question back to the team; paused for manual reply.',
    };
  }

  return null;
}

function getCandidateQuestions(analysis) {
  const aiList = Array.isArray(analysis?.aiQuestions) ? analysis.aiQuestions : [];
  if (aiList.length > 0) return aiList;
  return Array.isArray(analysis?.questions) ? analysis.questions : [];
}

function shouldCompleteClarification({
  analysis,
  requirements = [],
  askedQuestions = [],
  clientMessages = [],
}) {
  const conflicts = analysis.conflicts || [];
  if (conflicts.length > 0) return false;
  if (requirements.some((r) => !r.deferred && (r.conflict || r.needsReview))) {
    return false;
  }
  if (requirements.some((r) => !r.deferred && r.status === 'unclear')) {
    return false;
  }

  const understanding = analysis.understanding || null;
  const candidateQuestions = getCandidateQuestions(analysis);
  const candidateSelection = selectBestValidQuestion(
    candidateQuestions,
    requirements,
    askedQuestions,
    clientMessages,
    understanding
  );

  // If there is still a valid question targeting an open important detail, keep clarifying unless action is draft
  if (analysis.action === 'draft' && candidateQuestions.length === 0) {
    return true;
  }

  if (!candidateSelection.question && candidateQuestions.length === 0) {
    const isDynamicChecklist =
      Boolean(analysis?.project?.planningComplete) ||
      Boolean(understanding?.projectTypeLabel || understanding?.industry) ||
      requirements.some((r) => Boolean(r.itemKey) && !['features', 'core_flow', 'deliverables', 'pages', 'design', 'content_ownership', 'budget', 'deadline', 'constraints', 'responsibilities', 'acceptance'].includes(r.itemKey));
    if (isDynamicChecklist) {
      const hasConfirmedAny = requirements.some(
        (r) => r.status === 'confirmed' || r.status === 'delegated'
      );
      if (!hasConfirmedAny) return false;
      const openMustOrShould = requirements.filter(
        (r) =>
          !r.deferred &&
          ['must', 'should'].includes(r.importance) &&
          !['confirmed', 'delegated', 'not_relevant'].includes(r.status)
      );
      return openMustOrShould.length === 0;
    }

    // Legacy 11-slot fallback check
    const hasConfirmedCore = requirements.some(
      (r) =>
        (r.slot === 'features' || r.slot === 'core_flow') &&
        (r.status === 'confirmed' || r.status === 'delegated' || r.deferred)
    );
    if (!hasConfirmedCore) return false;

    const neededDetails = Array.isArray(understanding?.neededDetails)
      ? understanding.neededDetails
      : [];
    if (neededDetails.length > 0) {
      const openDetails = neededDetails.filter(
        (d) => d.status !== 'confirmed' && d.status !== 'not_relevant' && d.needed !== false
      );
      if (openDetails.length === 0) {
        return true;
      }
    }

    const openImportant = requirements.filter(
      (r) =>
        IMPORTANT_SLOTS.has(r.slot) &&
        !r.deferred &&
        !['confirmed', 'delegated', 'not_relevant'].includes(r.status) &&
        isTargetRelevantInUnderstanding(r.slot, r.slot, understanding)
    );
    return openImportant.length === 0;
  }

  return false;
}

export function buildAutoClarifyEmailText({ project, understanding, question }) {
  const lang = normalizeComparable(understanding?.clientLanguage || 'en').slice(0, 2);
  const greetingWord = GREETING_BY_LANG[lang] || GREETING_BY_LANG.en;
  const signOff = SIGNOFF_BY_LANG[lang] || SIGNOFF_BY_LANG.en;

  const clientFirstName = (project.clientName || '').trim() || 'there';
  const rawSummary = (understanding?.understoodSummary || '').trim();
  let understoodLine = '';
  if (rawSummary) {
    understoodLine = rawSummary.endsWith('.') ? rawSummary : `${rawSummary}.`;
  } else {
    understoodLine = `Thank you for sharing the details so far for ${project.title}.`;
  }

  let qText = (question?.text || '').trim();
  if (qText && !qText.endsWith('?')) {
    qText = `${qText}?`;
  }
  const formattedQuestionBlock = formatQuestionForClientText({
    ...question,
    text: qText,
  });

  return [
    `${greetingWord} ${clientFirstName},`,
    '',
    understoodLine,
    '',
    formattedQuestionBlock,
    '',
    signOff,
    `${project.title} Team`,
  ].join('\n');
}

function appendActivity(project, type, message, meta = {}) {
  if (!Array.isArray(project.autoClarify.activity)) {
    project.autoClarify.activity = [];
  }
  project.autoClarify.activity.push({
    type,
    message,
    meta,
    at: new Date(),
  });
  if (project.autoClarify.activity.length > 50) {
    project.autoClarify.activity = project.autoClarify.activity.slice(-50);
  }
}

function setPausedState(project, { code, reason, title = 'Auto Clarify paused', severity = 'warning', now = new Date() }) {
  project.autoClarify.enabled = false;
  project.autoClarify.status = 'paused';
  project.autoClarify.pauseCode = code;
  project.autoClarify.pauseReason = reason;
  project.autoClarify.nextPollAt = null;
  project.autoClarify.developerNotification = {
    title,
    message: reason,
    severity,
    createdAt: now,
  };
  appendActivity(project, 'paused', reason, { code });
}

async function ensureUnapprovedDraftBrief(projectId, understanding) {
  const latest = await BriefVersion.findOne({ project: projectId })
    .sort({ version: -1 })
    .lean();

  if (latest && !latest.approved) {
    return formatBriefVersion(latest);
  }

  const project = await Project.findById(projectId).lean();
  const requirements = await ensureProjectRequirements(projectId);
  const snapshot = buildBriefSnapshot(
    project,
    requirements,
    project?.pendingQuestions || []
  );

  if (!snapshot.summary && understanding?.understoodSummary) {
    snapshot.summary = understanding.understoodSummary;
  }

  const created = await createBriefVersion({
    projectId,
    snapshot,
    createdBy: 'agent',
    changeNote: 'Auto Clarify completed draft brief for developer review',
  });
  return formatBriefVersion(created);
}

async function releasePollLock(projectId) {
  await Project.updateOne(
    { _id: projectId },
    {
      $set: {
        'autoClarify.pollingInProgress': false,
        'autoClarify.pollStartedAt': null,
      },
    }
  );
}

export async function enableAutoClarify(ownerId, projectId, { confirmRecipient, consentGranted }) {
  if (consentGranted !== true) {
    throw new AppError(400, 'CONSENT_REQUIRED', 'Please confirm AI and automatic email sending consent.');
  }

  const project = await Project.findOne({ _id: projectId, owner: ownerId });
  if (!project) {
    throw new AppError(404, 'PROJECT_NOT_FOUND', 'Project not found');
  }
  if (project.paused) {
    throw new AppError(409, 'PROJECT_PAUSED', 'Unpause the project before enabling Auto Clarify.');
  }
  if (!project.channelLinks?.gmailThreadId || !project.channelLinks?.gmailClientEmail) {
    throw new AppError(400, 'GMAIL_THREAD_NOT_SELECTED', 'Connect Gmail and select a thread first.');
  }

  const boundEmail = project.channelLinks.gmailClientEmail.trim().toLowerCase();
  if ((confirmRecipient || '').trim().toLowerCase() !== boundEmail) {
    throw new AppError(
      400,
      'RECIPIENT_MISMATCH',
      `Confirmed recipient must match the bound client email (${project.channelLinks.gmailClientEmail}).`
    );
  }

  const now = new Date();
  if (!project.autoClarify) project.autoClarify = {};

  project.aiConsent = {
    granted: true,
    grantedAt: project.aiConsent?.grantedAt || now,
    grantedBy: project.aiConsent?.grantedBy || ownerId,
  };
  project.autoClarify.enabled = true;
  project.autoClarify.status = project.autoClarify.awaitingReply ? 'waiting' : 'analysing';
  project.autoClarify.pauseReason = null;
  project.autoClarify.pauseCode = null;
  project.autoClarify.confirmedRecipient = project.channelLinks.gmailClientEmail.trim();
  project.autoClarify.consentConfirmedAt = now;
  project.autoClarify.developerNotification = {
    title: null,
    message: null,
    severity: null,
    createdAt: null,
  };
  project.autoClarify.nextPollAt = new Date(now.getTime() + AUTO_CLARIFY_POLL_INTERVAL_MS);

  appendActivity(
    project,
    'enabled',
    `Auto Clarify enabled for ${project.channelLinks.gmailClientEmail.trim()}`,
    { recipient: project.channelLinks.gmailClientEmail.trim() }
  );
  await project.save();

  logInfo('gmail_autoclarify_enabled', {
    projectId: project._id.toString(),
    threadId: project.channelLinks.gmailThreadId,
  });

  // Immediately execute the initial sync / analysis / single-question step
  return pollAutoClarifyProject(project._id.toString(), ownerId, {
    isInitialEnable: true,
  });
}

export async function stopAutoClarify(ownerId, projectId, reason = 'Stopped by developer') {
  const project = await Project.findOne({ _id: projectId, owner: ownerId });
  if (!project) {
    throw new AppError(404, 'PROJECT_NOT_FOUND', 'Project not found');
  }

  const now = new Date();
  if (!project.autoClarify) project.autoClarify = {};
  project.autoClarify.enabled = false;
  project.autoClarify.status = 'paused';
  project.autoClarify.pauseCode = 'STOPPED_BY_USER';
  project.autoClarify.pauseReason = reason;
  project.autoClarify.nextPollAt = null;
  project.autoClarify.developerNotification = {
    title: 'Auto Clarify stopped',
    message: reason,
    severity: 'info',
    createdAt: now,
  };
  appendActivity(project, 'stopped', reason);
  await project.save();

  logInfo('gmail_autoclarify_stopped', {
    projectId: project._id.toString(),
    questionsSentCount: project.autoClarify.questionsSentCount || 0,
  });

  return {
    outcome: 'stopped',
    project: formatProject(project),
  };
}

export async function checkAutoClarifyNow(ownerId, projectId) {
  const project = await Project.findOne({ _id: projectId, owner: ownerId }).lean();
  if (!project) {
    throw new AppError(404, 'PROJECT_NOT_FOUND', 'Project not found');
  }
  if (!project.autoClarify?.enabled) {
    throw new AppError(
      409,
      'AUTO_CLARIFY_NOT_ACTIVE',
      'Turn Auto Clarify on before checking for replies.'
    );
  }
  return pollAutoClarifyProject(projectId, ownerId, { isInitialEnable: false });
}

export async function pollAutoClarifyProject(
  projectId,
  ownerId = null,
  { isInitialEnable = false } = {}
) {
  const lockCutoff = new Date(Date.now() - POLL_LOCK_STALE_MS);
  const query = {
    _id: projectId,
    ...(ownerId ? { owner: ownerId } : {}),
    'autoClarify.enabled': true,
    $or: [
      { 'autoClarify.pollingInProgress': { $ne: true } },
      { 'autoClarify.pollStartedAt': { $lt: lockCutoff } },
    ],
  };

  const locked = await Project.findOneAndUpdate(
    query,
    {
      $set: {
        'autoClarify.pollingInProgress': true,
        'autoClarify.pollStartedAt': new Date(),
      },
    },
    { new: true }
  );

  if (!locked) {
    const existing = await Project.findById(projectId).lean();
    if (!existing) {
      throw new AppError(404, 'PROJECT_NOT_FOUND', 'Project not found');
    }
    return {
      outcome: 'skipped',
      reason: existing.autoClarify?.pollingInProgress ? 'poll_in_progress' : 'not_enabled',
      project: formatProject(existing),
      aiCalled: false,
      emailSent: false,
    };
  }

  const effectiveOwnerId = ownerId || locked.owner.toString();

  try {
    const now = new Date();
    const ac = locked.autoClarify || {};

    if (locked.paused) {
      setPausedState(locked, {
        code: 'PROJECT_PAUSED',
        reason: 'Project was paused; Auto Clarify paused safely.',
        now,
      });
      await locked.save();
      return {
        outcome: 'paused',
        pauseCode: 'PROJECT_PAUSED',
        project: formatProject(locked),
        aiCalled: false,
        emailSent: false,
      };
    }

    if (!locked.channelLinks?.gmailThreadId || !locked.channelLinks?.gmailClientEmail) {
      setPausedState(locked, {
        code: 'GMAIL_THREAD_NOT_SELECTED',
        reason: 'Gmail thread or recipient is missing; Auto Clarify paused.',
        now,
      });
      await locked.save();
      return {
        outcome: 'paused',
        pauseCode: 'GMAIL_THREAD_NOT_SELECTED',
        project: formatProject(locked),
        aiCalled: false,
        emailSent: false,
      };
    }

    // 1. Sync Gmail thread safely, skipping already visited IDs
    const processedSet = new Set(ac.processedGmailMessageIds || []);
    let syncResult;
    try {
      syncResult = await syncGmailThreadReplies(effectiveOwnerId, projectId, {
        skipAutoAnalyze: true,
        skipIds: processedSet,
      });
    } catch (err) {
      setPausedState(locked, {
        code: err.code || 'GMAIL_SYNC_FAILED',
        reason: err.message || 'Gmail sync failed; please check connection.',
        now,
      });
      await locked.save();
      logError('gmail_autoclarify_paused', {
        projectId,
        pauseCode: locked.autoClarify.pauseCode,
      });
      return {
        outcome: 'paused',
        pauseCode: locked.autoClarify.pauseCode,
        project: formatProject(locked),
        aiCalled: false,
        emailSent: false,
      };
    }

    // Persist newly inspected Gmail message IDs so they are never processed twice
    const mergedIds = Array.from(
      new Set([...(ac.processedGmailMessageIds || []), ...(syncResult.visitedIds || [])])
    ).slice(-500);

    const newReplies = syncResult.imported || [];
    locked.autoClarify.processedGmailMessageIds = mergedIds;
    locked.autoClarify.lastCheckedAt = now;
    locked.channelLinks.gmailLastSyncAt = syncResult.lastSyncAt || now;

    const existingClientCount = await Message.countDocuments({
      project: projectId,
      sender: 'client',
    });

    if (newReplies.length > 0) {
      locked.autoClarify.awaitingReply = false;
      appendActivity(
        locked,
        'reply_received',
        `Received ${newReplies.length} new client ${newReplies.length === 1 ? 'reply' : 'replies'}`,
        { count: newReplies.length }
      );
    }

    // Safety: NEVER call AI or send again if we are still awaiting a client reply
    if (locked.autoClarify.awaitingReply) {
      locked.autoClarify.status = 'waiting';
      locked.autoClarify.nextPollAt = new Date(
        now.getTime() + AUTO_CLARIFY_POLL_INTERVAL_MS
      );
      await locked.save();
      logInfo('gmail_autoclarify_poll', {
        projectId,
        outcome: 'waiting',
        syncedCount: 0,
      });
      return {
        outcome: 'waiting',
        project: formatProject(locked),
        aiCalled: false,
        emailSent: false,
      };
    }

    // If polling on schedule (not initial enable) with no new reply, wait without calling AI
    if (!isInitialEnable && newReplies.length === 0) {
      locked.autoClarify.status = 'waiting';
      locked.autoClarify.nextPollAt = new Date(
        now.getTime() + AUTO_CLARIFY_POLL_INTERVAL_MS
      );
      await locked.save();
      logInfo('gmail_autoclarify_poll', {
        projectId,
        outcome: 'waiting',
        syncedCount: 0,
      });
      return {
        outcome: 'waiting',
        project: formatProject(locked),
        aiCalled: false,
        emailSent: false,
      };
    }

    // Need at least one client message in the thread/project
    if (existingClientCount === 0) {
      setPausedState(locked, {
        code: 'NO_CLIENT_MESSAGES',
        reason: 'No client messages found in the selected Gmail thread yet.',
        now,
      });
      await locked.save();
      return {
        outcome: 'paused',
        pauseCode: 'NO_CLIENT_MESSAGES',
        project: formatProject(locked),
        aiCalled: false,
        emailSent: false,
      };
    }

    // 2. Deterministic safety pause check on new client replies (stop/legal/question)
    const immediateTrigger = detectClientPauseTriggers(newReplies, null);
    if (immediateTrigger) {
      // Still analyze new messages into requirements for context if possible
      const previousQuestions = (locked.autoClarify.askedQuestions || []).map((q) => q.text);
      await locked.save();
      let analysis = null;
      try {
        analysis = await runProjectAnalysis(effectiveOwnerId, projectId, {
          mode: 'auto_clarify',
          previousQuestions,
        });
      } catch {
        // Ignore secondary error; pause trigger takes priority
      }
      const fresh = await Project.findById(projectId);
      if (analysis?.understanding) {
        fresh.autoClarify.lastUnderstanding = analysis.understanding;
      }
      setPausedState(fresh, {
        code: immediateTrigger.code,
        reason: immediateTrigger.reason,
        now,
      });
      await fresh.save();
      logInfo('gmail_autoclarify_paused', {
        projectId,
        pauseCode: immediateTrigger.code,
      });
      return {
        outcome: 'paused',
        pauseCode: immediateTrigger.code,
        project: formatProject(fresh),
        analysis,
        aiCalled: Boolean(analysis),
        emailSent: false,
      };
    }

    // 3. Mark Analysing & invoke AI analysis
    locked.autoClarify.status = 'analysing';
    await locked.save();

    const previousQuestions = (locked.autoClarify.askedQuestions || []).map((q) => q.text);
    const analysis = await runProjectAnalysis(effectiveOwnerId, projectId, {
      mode: 'auto_clarify',
      previousQuestions,
    });

    const fresh = await Project.findById(projectId);
    fresh.autoClarify.lastCheckedAt = now;
    fresh.autoClarify.processedGmailMessageIds = mergedIds;

    if (analysis.aiUnavailable) {
      setPausedState(fresh, {
        code: analysis.error?.code || 'AI_ERROR',
        reason: analysis.error?.message || 'AI service error; paused safely.',
        now,
      });
      await fresh.save();
      logError('gmail_autoclarify_paused', {
        projectId,
        pauseCode: fresh.autoClarify.pauseCode,
      });
      return {
        outcome: 'paused',
        pauseCode: fresh.autoClarify.pauseCode,
        project: formatProject(fresh),
        analysis,
        aiCalled: true,
        emailSent: false,
      };
    }

    if (analysis.understanding) {
      fresh.autoClarify.lastUnderstanding = analysis.understanding;
    }

    const clientMessages = await Message.find({
      project: projectId,
      sender: 'client',
    })
      .sort({ sentAt: 1 })
      .lean();

    // 4. Check AI signals & conflicts
    const aiTrigger = detectClientPauseTriggers(newReplies, analysis.signals || null);
    if (aiTrigger) {
      setPausedState(fresh, {
        code: aiTrigger.code,
        reason: aiTrigger.reason,
        now,
      });
      await fresh.save();
      logInfo('gmail_autoclarify_paused', {
        projectId,
        pauseCode: aiTrigger.code,
      });
      return {
        outcome: 'paused',
        pauseCode: aiTrigger.code,
        project: formatProject(fresh),
        analysis,
        aiCalled: true,
        emailSent: false,
      };
    }

    if (
      (analysis.conflicts || []).length > 0 ||
      (analysis.requirements || []).some((r) => !r.deferred && r.conflict)
    ) {
      setPausedState(fresh, {
        code: 'CONFLICT_DETECTED',
        reason: 'Conflicting client statements detected; please resolve in Requirements before continuing.',
        now,
      });
      await fresh.save();
      logInfo('gmail_autoclarify_paused', {
        projectId,
        pauseCode: 'CONFLICT_DETECTED',
      });
      return {
        outcome: 'paused',
        pauseCode: 'CONFLICT_DETECTED',
        project: formatProject(fresh),
        analysis,
        aiCalled: true,
        emailSent: false,
      };
    }

    // 5. Track twice-unclear replies on the previously asked topic
    const unclearCounts = { ...(fresh.autoClarify.unclearCountsByTarget || {}) };
    if (newReplies.length > 0 && fresh.autoClarify.lastSentTargetKey) {
      const targetKey = fresh.autoClarify.lastSentTargetKey;
      const targetSlot = fresh.autoClarify.lastSentQuestionSlot || targetKey;
      const matchingReqs = (analysis.requirements || []).filter(
        (r) => r.slot === targetSlot
      );
      const isUnclear =
        matchingReqs.length > 0 &&
        matchingReqs.some((r) => !r.deferred && r.status === 'unclear');
      const isSettled =
        matchingReqs.length > 0 &&
        matchingReqs.every((r) => Boolean(r.deferred) || r.status === 'confirmed');

      if (isUnclear) {
        unclearCounts[targetKey] = (unclearCounts[targetKey] || 0) + 1;
      } else if (isSettled) {
        unclearCounts[targetKey] = 0;
      }
      fresh.autoClarify.unclearCountsByTarget = unclearCounts;

      if ((unclearCounts[targetKey] || 0) >= 2) {
        setPausedState(fresh, {
          code: 'TWICE_UNCLEAR',
          reason: `Client replied ambiguously twice regarding "${targetSlot}"; paused for developer follow-up.`,
          now,
        });
        await fresh.save();
        logInfo('gmail_autoclarify_paused', {
          projectId,
          pauseCode: 'TWICE_UNCLEAR',
        });
        return {
          outcome: 'paused',
          pauseCode: 'TWICE_UNCLEAR',
          project: formatProject(fresh),
          analysis,
          aiCalled: true,
          emailSent: false,
        };
      }
    }

    // 6. Check completion (important items confirmed or deferred -> draft brief only)
    const requirements = analysis.requirements || [];
    if (
      shouldCompleteClarification({
        analysis,
        requirements,
        askedQuestions: fresh.autoClarify.askedQuestions || [],
        clientMessages,
      })
    ) {
      const draftBrief = await ensureUnapprovedDraftBrief(
        projectId,
        analysis.understanding
      );
      fresh.stage = 'approve';
      fresh.autoClarify.enabled = false;
      fresh.autoClarify.status = 'complete';
      fresh.autoClarify.awaitingReply = false;
      fresh.autoClarify.nextPollAt = null;
      fresh.autoClarify.pauseCode = null;
      fresh.autoClarify.pauseReason = null;
      fresh.autoClarify.developerNotification = {
        title: 'Brief draft ready for review',
        message:
          'All important items are confirmed or deferred. Please review the draft brief before approving or sending the PDF.',
        severity: 'success',
        createdAt: now,
      };
      appendActivity(
        fresh,
        'completed',
        'All key requirements clarified; unapproved draft brief created for developer review.',
        { briefVersion: draftBrief?.version || 1 }
      );
      await fresh.save();

      logInfo('gmail_autoclarify_completed', {
        projectId,
        questionsSentCount: fresh.autoClarify.questionsSentCount || 0,
      });
      return {
        outcome: 'complete',
        project: formatProject(fresh),
        brief: draftBrief,
        analysis,
        aiCalled: true,
        emailSent: false,
      };
    }

    // 7. Enforce hard limit of 10 automatic questions per project
    const sentCount = fresh.autoClarify.questionsSentCount || 0;
    const maxQuestions = fresh.autoClarify.maxQuestions || AUTO_CLARIFY_MAX_QUESTIONS;
    if (sentCount >= maxQuestions) {
      setPausedState(fresh, {
        code: 'MAX_QUESTIONS_REACHED',
        reason: `Reached the limit of ${maxQuestions} automatic questions for this project.`,
        now,
      });
      await fresh.save();
      logInfo('gmail_autoclarify_paused', {
        projectId,
        pauseCode: 'MAX_QUESTIONS_REACHED',
        questionsSentCount: sentCount,
      });
      return {
        outcome: 'paused',
        pauseCode: 'MAX_QUESTIONS_REACHED',
        project: formatProject(fresh),
        analysis,
        aiCalled: true,
        emailSent: false,
      };
    }

    // 8. Code-level validation of candidate question (with at most ONE regeneration)
    let activeAnalysis = analysis;
    const initialCandidates = getCandidateQuestions(activeAnalysis);
    let selection = selectBestValidQuestion(
      initialCandidates,
      requirements,
      fresh.autoClarify.askedQuestions || [],
      clientMessages,
      activeAnalysis.understanding
    );

    if (!selection.question) {
      const firstRejected = initialCandidates[0];
      const regenerateTarget =
        firstRejected?.targetDetailKey || firstRejected?.slot || 'next_open_detail';
      const regenAnalysis = await runProjectAnalysis(effectiveOwnerId, projectId, {
        mode: 'auto_clarify',
        previousQuestions,
        regenerateTarget,
      });

      if (regenAnalysis.aiUnavailable) {
        setPausedState(fresh, {
          code: regenAnalysis.error?.code || 'AI_ERROR',
          reason: regenAnalysis.error?.message || 'AI regeneration failed; paused safely.',
          now,
        });
        await fresh.save();
        return {
          outcome: 'paused',
          pauseCode: fresh.autoClarify.pauseCode,
          project: formatProject(fresh),
          analysis: regenAnalysis,
          aiCalled: true,
          emailSent: false,
        };
      }

      activeAnalysis = regenAnalysis;
      if (regenAnalysis.understanding) {
        fresh.autoClarify.lastUnderstanding = regenAnalysis.understanding;
      }

      selection = selectBestValidQuestion(
        getCandidateQuestions(regenAnalysis),
        regenAnalysis.requirements || requirements,
        fresh.autoClarify.askedQuestions || [],
        clientMessages,
        regenAnalysis.understanding
      );
    }

    if (!selection.question) {
      setPausedState(fresh, {
        code: 'QUESTION_VALIDATION_FAILED',
        reason: 'Generated question did not pass quality/novelty checks after retry; paused for manual review.',
        now,
      });
      await fresh.save();
      logInfo('gmail_autoclarify_paused', {
        projectId,
        pauseCode: 'QUESTION_VALIDATION_FAILED',
      });
      return {
        outcome: 'paused',
        pauseCode: 'QUESTION_VALIDATION_FAILED',
        project: formatProject(fresh),
        analysis: activeAnalysis,
        aiCalled: true,
        emailSent: false,
      };
    }

    // Persist intermediate understanding & unclear tracking before sending
    await fresh.save();

    // 9. Format & send ONE question email (no automatic retry on failure)
    const emailBody = buildAutoClarifyEmailText({
      project: fresh,
      understanding: activeAnalysis.understanding,
      question: selection.question,
    });

    let sendResult;
    try {
      sendResult = await sendAutoClarifyQuestionEmail(effectiveOwnerId, projectId, {
        bodyText: emailBody,
        questionIndex: sentCount + 1,
      });
    } catch (err) {
      const freshAfterSendErr = await Project.findById(projectId);
      setPausedState(freshAfterSendErr, {
        code: err.code || 'GMAIL_SEND_FAILED',
        reason: err.message || 'Sending Auto Clarify email failed; no automatic retry will run.',
        severity: 'error',
        now,
      });
      await freshAfterSendErr.save();
      logError('gmail_autoclarify_paused', {
        projectId,
        pauseCode: freshAfterSendErr.autoClarify.pauseCode,
      });
      return {
        outcome: 'paused',
        pauseCode: freshAfterSendErr.autoClarify.pauseCode,
        project: formatProject(freshAfterSendErr),
        analysis: activeAnalysis,
        aiCalled: true,
        emailSent: false,
      };
    }

    // 10. Persist sent state cleanly so server restart never resends
    const updatedProject = await Project.findById(projectId);
    const questionId = selection.question.id || `q-${selection.slot}-${sentCount + 1}`;
    const sentAt = sendResult.sentAt || new Date();

    updatedProject.autoClarify.status = 'waiting';
    updatedProject.autoClarify.questionsSentCount = sentCount + 1;
    updatedProject.autoClarify.awaitingReply = true;
    updatedProject.autoClarify.lastSentQuestionId = questionId;
    updatedProject.autoClarify.lastSentQuestionSlot = selection.slot;
    updatedProject.autoClarify.lastSentTargetKey = selection.targetKey;
    updatedProject.autoClarify.lastSentAt = sentAt;
    updatedProject.autoClarify.lastCheckedAt = now;
    updatedProject.autoClarify.nextPollAt = new Date(
      now.getTime() + AUTO_CLARIFY_POLL_INTERVAL_MS
    );
    updatedProject.autoClarify.askedQuestions.push({
      questionId,
      slot: selection.slot,
      targetDetailKey: selection.targetKey,
      text: selection.question.text,
      sentAt,
      gmailMessageId: sendResult.gmailMessageId || null,
    });

    // Record sent question in pendingQuestions for visibility in Questions tab
    const existingPQ = (updatedProject.pendingQuestions || []).find(
      (q) => q.id === questionId || normalizeComparable(q.text) === normalizeComparable(selection.question.text)
    );
    if (existingPQ) {
      existingPQ.approved = true;
      existingPQ.status = 'sent';
      existingPQ.sentAt = sentAt;
      existingPQ.sentChannel = 'gmail';
      existingPQ.sentRecipient = sendResult.recipient;
    } else {
      updatedProject.pendingQuestions.push({
        id: questionId,
        slot: selection.slot,
        text: selection.question.text,
        reason: selection.question.reason || '',
        impact: selection.question.impact || 5,
        approved: true,
        status: 'sent',
        sentAt,
        sentChannel: 'gmail',
        sentRecipient: sendResult.recipient,
      });
    }

    if (sendResult.gmailMessageId) {
      updatedProject.autoClarify.processedGmailMessageIds = Array.from(
        new Set([
          ...(updatedProject.autoClarify.processedGmailMessageIds || []),
          sendResult.gmailMessageId,
        ])
      ).slice(-500);
    }

    appendActivity(
      updatedProject,
      'question_sent',
      `Sent question ${sentCount + 1}/${maxQuestions} (${selection.slot}): "${selection.question.text}"`,
      { slot: selection.slot, questionIndex: sentCount + 1 }
    );
    await updatedProject.save();

    logInfo('gmail_autoclarify_sent', {
      projectId,
      questionsSentCount: updatedProject.autoClarify.questionsSentCount,
      threadId: updatedProject.channelLinks.gmailThreadId,
    });

    return {
      outcome: 'question_sent',
      questionSent: selection.question,
      project: formatProject(updatedProject),
      analysis: activeAnalysis,
      aiCalled: true,
      emailSent: true,
    };
  } finally {
    await releasePollLock(projectId);
  }
}

export async function pollDueAutoClarifyProjects() {
  const now = new Date();
  const dueProjects = await Project.find({
    'autoClarify.enabled': true,
    paused: { $ne: true },
    $or: [
      { 'autoClarify.nextPollAt': null },
      { 'autoClarify.nextPollAt': { $lte: now } },
    ],
  })
    .select('_id owner')
    .limit(20)
    .lean();

  const results = [];
  for (const proj of dueProjects) {
    try {
      const res = await pollAutoClarifyProject(
        proj._id.toString(),
        proj.owner.toString(),
        { isInitialEnable: false }
      );
      results.push({ projectId: proj._id.toString(), outcome: res.outcome });
    } catch (err) {
      logError('gmail_autoclarify_poll_error', {
        projectId: proj._id.toString(),
        errorCode: err.code || 'POLL_ERROR',
      });
      results.push({ projectId: proj._id.toString(), outcome: 'error' });
    }
  }
  return results;
}
