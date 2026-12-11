import crypto from 'node:crypto';
import { BriefVersion } from '../models/BriefVersion.mjs';
import { Project } from '../models/Project.mjs';
import { Requirement } from '../models/Requirement.mjs';
import { AppError } from '../utils/AppError.mjs';
import { logError, logInfo } from '../utils/logger.mjs';
import { callAiDeveloperPack } from './aiClientService.mjs';
import {
  buildBriefSnapshot,
  createBriefVersion,
  formatDeveloperPackSummary,
} from './briefService.mjs';
import { ensureProjectRequirements } from './requirementService.mjs';

export const DEVELOPER_PACK_BATCHES = [
  'product_and_flows',
  'architecture_and_design',
  'delivery_and_traceability',
];

function computeDevPackInputHash(project, briefDoc, reqs, structured) {
  const canonical = {
    version: briefDoc.version,
    title: briefDoc.title || project.title || '',
    projectType: project.projectUnderstanding?.projectType || 'other',
    summary: briefDoc.summary || '',
    reqs: reqs
      .map((r) => ({
        key: r.itemKey || r.slot || r._id.toString(),
        label: r.label,
        group: r.group,
        status: r.status,
        deferred: Boolean(r.deferred),
        value: r.value || '',
        quote: r.sources?.[0]?.quote || '',
        palettes: r.palettes || [],
      }))
      .sort((a, b) => a.key.localeCompare(b.key)),
    openPoints: (structured?.openPoints || []).map((o) => o.question),
  };
  return crypto
    .createHash('sha256')
    .update(JSON.stringify(canonical))
    .digest('hex')
    .slice(0, 24);
}

function collectProjectPalettes(reqs = []) {
  const out = [];
  const seen = new Set();
  for (const r of reqs) {
    for (const pal of r.palettes || []) {
      const key = `${pal.name}|${(pal.hexCodes || []).join(',')}`;
      if (!seen.has(key)) {
        seen.add(key);
        out.push({
          name: pal.name || 'Palette',
          colorNames: pal.colorNames || [],
          hexCodes: pal.hexCodes || [],
        });
      }
    }
  }
  return out;
}

function mapReqForAi(r) {
  return {
    key: r.itemKey || r.slot || r._id.toString(),
    label: r.label,
    group: r.group || 'other',
    status: r.status || 'confirmed',
    value: r.value || '',
    quote: r.sources?.[0]?.quote || '',
    sourceMessageId: r.sources?.[0]?.messageId
      ? r.sources[0].messageId.toString()
      : null,
  };
}

function buildAiBatchPayload(project, briefDoc, reqs, structured, batch, existingData) {
  const confirmedRequirements = reqs
    .filter((r) => !r.deferred && r.status === 'confirmed' && r.value?.trim())
    .map(mapReqForAi);
  const suggestedRequirements = reqs
    .filter((r) => !r.deferred && r.status === 'suggested')
    .map(mapReqForAi);
  const exclusions = reqs
    .filter((r) => r.status === 'not_relevant')
    .map(mapReqForAi);
  const openQuestions = (structured?.openPoints || []).map((q) => ({
    question: q.question,
    why: q.whyItMatters || q.why || '',
    impact: q.impact === 'high' || q.impact === 'low' ? q.impact : 'medium',
  }));

  const platformReqs = confirmedRequirements
    .filter(
      (r) =>
        r.group === 'technical_and_platform' ||
        r.key.includes('device') ||
        r.key.includes('platform')
    )
    .map((r) => r.value);

  const storyRefs =
    batch === 'delivery_and_traceability'
      ? (existingData?.productAndFlows?.userStories || []).map((s) => ({
          id: s.id || '',
          story: s.story || '',
          requirementKey: s.requirementKey || '',
        }))
      : [];

  return {
    projectId: project._id.toString(),
    projectName: briefDoc.title || project.title || 'Untitled project',
    clientName: project.clientName || '',
    projectType: project.projectUnderstanding?.projectType || 'other',
    summary: briefDoc.summary || '',
    briefVersion: briefDoc.version,
    batch,
    confirmedRequirements,
    suggestedRequirements,
    exclusions,
    openQuestions,
    palettes: collectProjectPalettes(reqs),
    constraints: {
      budget: structured?.budget || briefDoc.sections?.budget || '',
      timeline: structured?.deadline || briefDoc.sections?.deadline || '',
      deadlineText:
        structured?.deadline && !/to be confirmed/i.test(structured.deadline)
          ? structured.deadline
          : '',
      support: structured?.support || briefDoc.sections?.responsibilities || '',
      acceptance: structured?.acceptance || briefDoc.sections?.acceptance || '',
      platforms: platformReqs,
      feasibilityWarning: structured?.feasibilityWarning || '',
    },
    storyRefs,
  };
}

function buildCombinedSections(data = {}) {
  const paf = data.productAndFlows || {};
  const aad = data.architectureAndDesign || {};
  const dat = data.deliveryAndTraceability || {};
  return {
    includedSections: paf.includedSections || [],
    userStories: paf.userStories || [],
    priorities: paf.priorities || { must: [], should: [], optional: [] },
    userFlows: paf.userFlows || [],
    screens: paf.screens || [],
    businessRules: paf.businessRules || [],
    dataModel: aad.dataModel || [],
    apiEndpoints: aad.apiEndpoints || [],
    techStack: aad.techStack || [],
    nonFunctional: aad.nonFunctional || {
      security: [],
      privacy: [],
      performance: [],
      accessibility: [],
      devices: [],
    },
    designGuide: aad.designGuide || { mood: '', fonts: [], colors: [], notes: [] },
    buildPlan: dat.buildPlan || {
      totalEffortWeeks: '',
      deadlineNote: '',
      feasibilityWarning: '',
      phases: [],
    },
    testChecklist: dat.testChecklist || [],
    risksAndOpen: dat.risksAndOpen || {
      risks: [],
      assumptions: [],
      dependencies: [],
      openQuestions: [],
    },
    traceability: dat.traceability || [],
  };
}

async function resolveTargetBriefVersion(ownerId, projectId, versionQuery) {
  const project = await Project.findOne({ _id: projectId, owner: ownerId });
  if (!project) {
    throw new AppError(404, 'PROJECT_NOT_FOUND', 'Project not found');
  }

  let briefDoc;
  if (versionQuery !== undefined && versionQuery !== null && versionQuery !== '') {
    const num = Number(versionQuery);
    if (!Number.isInteger(num) || num < 1) {
      throw new AppError(400, 'INVALID_VERSION', 'Invalid brief version number');
    }
    briefDoc = await BriefVersion.findOne({ project: projectId, version: num });
    if (!briefDoc) {
      throw new AppError(404, 'BRIEF_VERSION_NOT_FOUND', `Brief version v${num} not found`);
    }
  } else {
    briefDoc = await BriefVersion.findOne({ project: projectId }).sort({ version: -1 });
  }

  return { project, briefDoc };
}

export async function getDeveloperPack(ownerId, projectId, versionQuery) {
  const { project, briefDoc } = await resolveTargetBriefVersion(
    ownerId,
    projectId,
    versionQuery
  );
  const reqs = await ensureProjectRequirements(projectId);
  const liveSnapshot = buildBriefSnapshot(
    project.toObject(),
    reqs,
    project.pendingQuestions || []
  );

  if (!briefDoc) {
    return {
      briefVersion: 0,
      isStaleComparedToLive: false,
      developerPack: formatDeveloperPackSummary(null),
    };
  }

  const structured = briefDoc.structured || liveSnapshot.structured;
  const currentHash = computeDevPackInputHash(project, briefDoc, reqs, structured);
  const dp = formatDeveloperPackSummary(briefDoc.developerPack);
  const inputHashChanged =
    Boolean(dp.inputHash) && dp.inputHash !== currentHash;

  return {
    briefVersion: briefDoc.version,
    isStaleComparedToLive: inputHashChanged,
    developerPack: dp,
  };
}

export async function generateDeveloperPack(
  ownerId,
  projectId,
  { version, batch, force = false } = {}
) {
  let { project, briefDoc } = await resolveTargetBriefVersion(
    ownerId,
    projectId,
    version
  );

  if (!project.aiConsent?.granted) {
    throw new AppError(
      403,
      'AI_CONSENT_REQUIRED',
      'Enable AI analysis consent on the project before generating a Developer Pack'
    );
  }

  const reqs = await ensureProjectRequirements(projectId);
  const liveSnapshot = buildBriefSnapshot(
    project.toObject(),
    reqs,
    project.pendingQuestions || []
  );

  if (!briefDoc) {
    briefDoc = await createBriefVersion({
      projectId,
      snapshot: liveSnapshot,
      createdBy: 'agent',
      changeNote: 'Initial draft before Developer Pack generation',
    });
  }

  const structured = briefDoc.structured || liveSnapshot.structured;
  const inputHash = computeDevPackInputHash(project, briefDoc, reqs, structured);

  if (!briefDoc.developerPack) {
    briefDoc.developerPack = {
      status: 'idle',
      inputHash,
      batches: {
        product_and_flows: 'pending',
        architecture_and_design: 'pending',
        delivery_and_traceability: 'pending',
      },
      failedBatch: null,
      error: { code: null, message: null, at: null },
      data: {},
      generatedAt: null,
    };
  }

  const dp = briefDoc.developerPack;
  const hashChanged = Boolean(dp.inputHash) && dp.inputHash !== inputHash;
  if (force || hashChanged) {
    if (!batch || batch === 'product_and_flows' || hashChanged) {
      dp.inputHash = inputHash;
      dp.status = 'idle';
      dp.batches = {
        product_and_flows: 'pending',
        architecture_and_design: 'pending',
        delivery_and_traceability: 'pending',
      };
      dp.failedBatch = null;
      dp.error = { code: null, message: null, at: null };
      dp.data = {};
      dp.generatedAt = null;
    }
  } else {
    dp.inputHash = inputHash;
  }

  const targetBatches = batch
    ? [batch]
    : DEVELOPER_PACK_BATCHES.filter((b) => dp.batches?.[b] !== 'completed');

  if (targetBatches.length === 0 && dp.status === 'completed') {
    return {
      briefVersion: briefDoc.version,
      cached: true,
      developerPack: formatDeveloperPackSummary(dp),
    };
  }

  let anyCached = false;
  for (const currentBatch of targetBatches) {
    if (!force && dp.batches?.[currentBatch] === 'completed') {
      anyCached = true;
      continue;
    }

    const aiPayload = buildAiBatchPayload(
      project,
      briefDoc,
      reqs,
      structured,
      currentBatch,
      dp.data || {}
    );

    const started = Date.now();
    try {
      const result = await callAiDeveloperPack(aiPayload);
      if (result.meta?.cached) anyCached = true;

      const currentData = { ...(dp.data || {}) };
      if (currentBatch === 'product_and_flows') {
        currentData.productAndFlows = result.productAndFlows || {};
      } else if (currentBatch === 'architecture_and_design') {
        currentData.architectureAndDesign = result.architectureAndDesign || {};
      } else if (currentBatch === 'delivery_and_traceability') {
        currentData.deliveryAndTraceability = result.deliveryAndTraceability || {};
      }
      dp.data = {
        ...currentData,
        ...buildCombinedSections(currentData),
      };

      dp.batches[currentBatch] = 'completed';
      if (dp.failedBatch === currentBatch) {
        dp.failedBatch = null;
        dp.error = { code: null, message: null, at: null };
      }

      const allCompleted = DEVELOPER_PACK_BATCHES.every(
        (b) => dp.batches?.[b] === 'completed'
      );
      dp.status = allCompleted ? 'completed' : 'partial';
      if (allCompleted) {
        dp.generatedAt = new Date();
      }

      briefDoc.markModified('developerPack');
      await briefDoc.save();

      logInfo('Developer pack batch generated', {
        projectId: project._id.toString(),
        version: briefDoc.version,
        batch: currentBatch,
        cached: Boolean(result.meta?.cached),
        durationMs: Date.now() - started,
      });
    } catch (err) {
      dp.batches[currentBatch] = 'failed';
      dp.failedBatch = currentBatch;
      dp.error = {
        code: err.code || 'AI_UNAVAILABLE',
        message: err.message || 'Failed to generate Developer Pack section',
        at: new Date(),
      };
      const anyDone = DEVELOPER_PACK_BATCHES.some(
        (b) => dp.batches?.[b] === 'completed'
      );
      dp.status = anyDone ? 'partial' : 'failed';

      briefDoc.markModified('developerPack');
      await briefDoc.save();

      logError('Developer pack batch failed', {
        projectId: project._id.toString(),
        version: briefDoc.version,
        batch: currentBatch,
        errorCode: err.code || 'AI_UNAVAILABLE',
      });
      throw err;
    }
  }

  return {
    briefVersion: briefDoc.version,
    cached: anyCached && targetBatches.every((b) => dp.batches?.[b] === 'completed'),
    developerPack: formatDeveloperPackSummary(dp),
  };
}
