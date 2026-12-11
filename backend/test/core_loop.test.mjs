import { after, afterEach, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';

let mongod;
let app;
let connectDB;
let disconnectDB;
let resetEnvCache;
let setAiFetch;
let resetAiFetch;
let Project;
let Message;
let Requirement;
let BriefVersion;
let Approval;

const SLOTS = [
  'features',
  'core_flow',
  'deliverables',
  'pages',
  'design',
  'content_ownership',
  'budget',
  'deadline',
  'constraints',
  'responsibilities',
  'acceptance',
];

function buildMockAiResponse({
  overrides = {},
  questions = [],
  conflicts = [],
  action = 'ask',
} = {}) {
  const requirements = SLOTS.map((slot) => {
    const patch = overrides[slot] || {};
    return {
      id: `req-${slot}`,
      slot,
      label: slot,
      value: patch.value ?? '',
      status: patch.status ?? 'missing',
      sources: patch.sources ?? [],
      needsReview: patch.needsReview ?? false,
      conflict: patch.conflict ?? false,
      deferred: patch.deferred ?? false,
    };
  });
  return {
    requirements,
    conflicts,
    questions,
    action,
    meta: { mode: 'mock', cached: false, durationMs: 3 },
  };
}

function makeJsonResponse(status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

async function registerAgent(email, name = 'Dev User') {
  const agent = request.agent(app);
  const res = await agent.post('/api/auth/register').send({
    name,
    email,
    password: 'password123',
  });
  assert.equal(res.status, 201);
  return agent;
}

before(async () => {
  mongod = await MongoMemoryServer.create();
  process.env.NODE_ENV = 'test';
  process.env.PORT = '5000';
  process.env.MONGODB_URI = mongod.getUri();
  process.env.JWT_SECRET = 'test-secret-key-at-least-16-chars';
  process.env.JWT_EXPIRES_IN = '1d';
  process.env.FRONTEND_URL = 'http://localhost:5173';
  process.env.AI_SERVICE_URL = 'http://127.0.0.1:8000';
  process.env.AI_SHARED_SECRET = 'test-ai-secret';
  process.env.AI_TIMEOUT_MS = '5000';

  const envMod = await import('../configs/env.mjs');
  resetEnvCache = envMod.resetEnvCache;
  resetEnvCache();

  const dbMod = await import('../configs/db.mjs');
  connectDB = dbMod.connectDB;
  disconnectDB = dbMod.disconnectDB;
  await connectDB(process.env.MONGODB_URI);

  ({ Project } = await import('../models/Project.mjs'));
  ({ Message } = await import('../models/Message.mjs'));
  ({ Requirement } = await import('../models/Requirement.mjs'));
  ({ BriefVersion } = await import('../models/BriefVersion.mjs'));
  ({ Approval } = await import('../models/Approval.mjs'));
  await Message.syncIndexes();

  ({ setAiFetch, resetAiFetch } = await import('../services/aiClientService.mjs'));
  const { createApp } = await import('../app.mjs');
  app = createApp();
});

after(async () => {
  resetAiFetch();
  await disconnectDB();
  if (mongod) {
    await mongod.stop();
  }
});

beforeEach(async () => {
  resetAiFetch();
  const collections = mongoose.connection.collections;
  for (const key of Object.keys(collections)) {
    await collections[key].deleteMany({});
  }
});

afterEach(() => {
  resetAiFetch();
});

describe('Consent, pause, and duplicate messages', () => {
  it('blocks AI calls without consent and preserves original message text verbatim', async () => {
    let aiCalls = 0;
    setAiFetch(async () => {
      aiCalls += 1;
      return makeJsonResponse(200, buildMockAiResponse());
    });

    const owner = await registerAgent('consent@example.com');
    const projRes = await owner.post('/api/projects').send({
      title: 'Bistro Site',
      clientName: 'Marco',
      channel: 'manual',
    });
    const projectId = projRes.body.project.id;
    assert.equal(projRes.body.project.aiConsent.granted, false);

    // POST /analyze rejected without consent
    const analyzeNoConsent = await owner.post(`/api/projects/${projectId}/analyze`);
    assert.equal(analyzeNoConsent.status, 403);
    assert.equal(analyzeNoConsent.body.error.code, 'AI_CONSENT_REQUIRED');
    assert.equal(aiCalls, 0);

    // POST /messages saves verbatim text (including leading/trailing whitespace) and skips AI
    const rawText = '  I need a restaurant website.  ';
    const msgRes = await owner.post(`/api/projects/${projectId}/messages`).send({
      sender: 'client',
      text: rawText,
    });
    assert.equal(msgRes.status, 201);
    assert.equal(msgRes.body.message.text, rawText);
    assert.equal(msgRes.body.analysis.skipped, true);
    assert.equal(msgRes.body.analysis.reason, 'no_consent');
    assert.equal(aiCalls, 0);

    // Grant consent with timestamp
    const consentRes = await owner
      .post(`/api/projects/${projectId}/consent`)
      .send({ granted: true });
    assert.equal(consentRes.status, 200);
    assert.equal(consentRes.body.project.aiConsent.granted, true);
    assert.ok(consentRes.body.project.aiConsent.grantedAt);
  });

  it('deduplicates replies by channel + externalId and skips analysis when paused', async () => {
    let aiCalls = 0;
    setAiFetch(async () => {
      aiCalls += 1;
      return makeJsonResponse(200, buildMockAiResponse());
    });

    const owner = await registerAgent('dup@example.com');
    const projRes = await owner.post('/api/projects').send({
      title: 'Clinic Site',
      clientName: 'Dr. Lee',
      channel: 'telegram',
      aiConsent: true,
    });
    const projectId = projRes.body.project.id;

    const first = await owner.post(`/api/projects/${projectId}/messages`).send({
      sender: 'client',
      channel: 'telegram',
      externalId: 'tg-msg-1',
      text: 'Need an appointment site.',
    });
    assert.equal(first.status, 201);
    assert.equal(first.body.duplicate, false);
    assert.equal(aiCalls, 1);

    // Duplicate reply does not create a second message or trigger AI
    const dup = await owner.post(`/api/projects/${projectId}/messages`).send({
      sender: 'client',
      channel: 'telegram',
      externalId: 'tg-msg-1',
      text: 'Need an appointment site.',
    });
    assert.equal(dup.status, 200);
    assert.equal(dup.body.duplicate, true);
    assert.equal(dup.body.analysis.reason, 'duplicate');
    assert.equal(aiCalls, 1);

    const listMsgs = await owner.get(`/api/projects/${projectId}/messages`);
    assert.equal(listMsgs.body.messages.length, 1);

    // Pause stops automatic analysis on new replies
    await owner.patch(`/api/projects/${projectId}`).send({ paused: true });
    const pausedReply = await owner.post(`/api/projects/${projectId}/messages`).send({
      sender: 'client',
      channel: 'telegram',
      externalId: 'tg-msg-2',
      text: 'Add a contact page.',
    });
    assert.equal(pausedReply.status, 201);
    assert.equal(pausedReply.body.analysis.skipped, true);
    assert.equal(pausedReply.body.analysis.reason, 'paused');
    assert.equal(aiCalls, 1);
  });
});

describe('AI failure fallbacks, Node QuoteGuard+, and parallel analyze lock', () => {
  it('handles AI down, timeout, quota, and invalid AI response with rule-based fallback without losing messages', async () => {
    const owner = await registerAgent('fallback@example.com');
    const projRes = await owner.post('/api/projects').send({
      title: 'Fallback App',
      clientName: 'Sara',
      channel: 'manual',
      aiConsent: true,
    });
    const projectId = projRes.body.project.id;

    // 1. Seed a valid brief first
    setAiFetch(async (_url, init) => {
      const reqBody = JSON.parse(init.body);
      const msgId = reqBody.messages[0].id;
      return makeJsonResponse(
        200,
        buildMockAiResponse({
          overrides: {
            deliverables: {
              value: 'restaurant website',
              status: 'confirmed',
              sources: [{ messageId: msgId, quote: 'restaurant website' }],
            },
            deadline: {
              value: 'ASAP',
              status: 'unclear',
              sources: [{ messageId: msgId, quote: 'ASAP' }],
            },
          },
        })
      );
    });
    const m1Res = await owner.post(`/api/projects/${projectId}/messages`).send({
      sender: 'client',
      text: 'I need a restaurant website ASAP.',
    });
    assert.equal(m1Res.status, 201);
    assert.equal(m1Res.body.analysis.brief.version, 1);

    // 2. AI down (network error) via POST /messages -> message STILL saved + fallback returned
    setAiFetch(async () => {
      throw new TypeError('fetch failed: ECONNREFUSED');
    });
    const m2Res = await owner.post(`/api/projects/${projectId}/messages`).send({
      sender: 'client',
      text: 'Include Home and Menu.',
    });
    assert.equal(m2Res.status, 201);
    assert.equal(m2Res.body.analysis.aiUnavailable, true);
    assert.equal(m2Res.body.analysis.fallback, true);
    assert.equal(m2Res.body.analysis.error.code, 'AI_UNAVAILABLE');
    assert.ok(Array.isArray(m2Res.body.analysis.fallbackChecklist));
    assert.ok(m2Res.body.analysis.fallbackChecklist.length > 0);
    assert.equal(m2Res.body.analysis.brief.version, 1);

    const msgs = await owner.get(`/api/projects/${projectId}/messages`);
    assert.equal(msgs.body.messages.length, 2);

    // 3. Timeout
    setAiFetch(async () => {
      const err = new Error('The operation timed out');
      err.name = 'TimeoutError';
      throw err;
    });
    const timeoutRes = await owner.post(`/api/projects/${projectId}/analyze`);
    assert.equal(timeoutRes.status, 200);
    assert.equal(timeoutRes.body.aiUnavailable, true);
    assert.equal(timeoutRes.body.error.code, 'AI_TIMEOUT');

    // 4. Quota / rate limit
    setAiFetch(async () =>
      makeJsonResponse(429, {
        error: { code: 'AI_RATE_LIMIT', message: 'Quota exceeded' },
      })
    );
    const quotaRes = await owner.post(`/api/projects/${projectId}/analyze`);
    assert.equal(quotaRes.status, 200);
    assert.equal(quotaRes.body.aiUnavailable, true);
    assert.equal(quotaRes.body.error.code, 'AI_RATE_LIMIT');

    // 5. Invalid AI response (fails Zod validation)
    setAiFetch(async () =>
      makeJsonResponse(200, { invalidShape: true, requirements: 'not-an-array' })
    );
    const badRes = await owner.post(`/api/projects/${projectId}/analyze`);
    assert.equal(badRes.status, 200);
    assert.equal(badRes.body.aiUnavailable, true);
    assert.equal(badRes.body.error.code, 'AI_BAD_OUTPUT');
  });

  it('re-checks every quote in Node and rejects false/altered/developer quotes', async () => {
    const owner = await registerAgent('quotecheck@example.com');
    const projRes = await owner.post('/api/projects').send({
      title: 'Quote Check',
      clientName: 'Nina',
      channel: 'manual',
      aiConsent: true,
    });
    const projectId = projRes.body.project.id;

    // Pause temporarily to store messages cleanly first
    await owner.patch(`/api/projects/${projectId}`).send({ paused: true });
    const clientMsg = await owner.post(`/api/projects/${projectId}/messages`).send({
      sender: 'client',
      text: 'Build a coffee shop website.',
    });
    const devMsg = await owner.post(`/api/projects/${projectId}/messages`).send({
      sender: 'developer',
      text: 'Budget might be $9,000.',
    });
    const clientId = clientMsg.body.message.id;
    const devId = devMsg.body.message.id;

    setAiFetch(async () =>
      makeJsonResponse(
        200,
        buildMockAiResponse({
          overrides: {
            deliverables: {
              value: 'coffee shop website',
              status: 'confirmed',
              sources: [{ messageId: clientId, quote: 'coffee shop website' }],
            },
            budget: {
              value: '$9,000',
              status: 'confirmed',
              // Developer message is NOT valid client evidence
              sources: [{ messageId: devId, quote: '$9,000' }],
            },
            pages: {
              value: '5 pages',
              status: 'confirmed',
              // Altered/invented quote not present in client message
              sources: [{ messageId: clientId, quote: 'exactly 5 pages' }],
            },
          },
          action: 'draft',
        })
      )
    );

    const analyzeRes = await owner.post(`/api/projects/${projectId}/analyze`);
    assert.equal(analyzeRes.status, 200);

    const bySlot = Object.fromEntries(
      analyzeRes.body.requirements.map((r) => [r.slot, r])
    );
    assert.equal(bySlot.deliverables.status, 'confirmed');
    assert.equal(bySlot.deliverables.needsReview, false);

    // False quotes rejected in Node
    assert.equal(bySlot.budget.status, 'unclear');
    assert.equal(bySlot.budget.needsReview, true);
    assert.deepEqual(bySlot.budget.sources, []);

    assert.equal(bySlot.pages.status, 'unclear');
    assert.equal(bySlot.pages.needsReview, true);
    assert.deepEqual(bySlot.pages.sources, []);

    // Confirmed checklist contains ONLY confirmed items
    assert.equal(analyzeRes.body.brief.confirmedChecklist.length, 1);
    assert.match(analyzeRes.body.brief.confirmedChecklist[0], /coffee shop website/);
    assert.equal(analyzeRes.body.brief.sections.budget, 'To be confirmed');
    assert.equal(analyzeRes.body.brief.sections.pages, 'To be confirmed');
    assert.equal(analyzeRes.body.action, 'ask');
  });

  it('allows only one running analysis per project (rejects parallel analyze with 409)', async () => {
    const owner = await registerAgent('parallel@example.com');
    const projRes = await owner.post('/api/projects').send({
      title: 'Parallel Lock',
      clientName: 'Tom',
      channel: 'manual',
      aiConsent: true,
    });
    const projectId = projRes.body.project.id;

    setAiFetch(async () => {
      await new Promise((r) => setTimeout(r, 150));
      return makeJsonResponse(200, buildMockAiResponse());
    });

    const [res1, res2] = await Promise.all([
      owner.post(`/api/projects/${projectId}/analyze`),
      owner.post(`/api/projects/${projectId}/analyze`),
    ]);

    const statuses = [res1.status, res2.status].sort((a, b) => a - b);
    assert.deepEqual(statuses, [200, 409]);
    const conflictRes = res1.status === 409 ? res1 : res2;
    assert.equal(conflictRes.body.error.code, 'ANALYSIS_IN_PROGRESS');
  });
});

describe('Developer edits, questions, versions, approvals, PDF, owner isolation, and delete cascade', () => {
  it('preserves developer edits, records audit history, handles versions/approvals, and generates PDF', async () => {
    const owner = await registerAgent('workflow@example.com', 'Alex');
    const other = await registerAgent('intruder@example.com', 'Eve');

    const projRes = await owner.post('/api/projects').send({
      title: 'Bella Bistro',
      clientName: 'Marco Rossi',
      channel: 'manual',
      aiConsent: true,
    });
    const projectId = projRes.body.project.id;

    // Initial AI run
    setAiFetch(async (_url, init) => {
      const body = JSON.parse(init.body);
      const mId = body.messages[0].id;
      return makeJsonResponse(
        200,
        buildMockAiResponse({
          overrides: {
            deliverables: {
              value: 'restaurant website',
              status: 'confirmed',
              sources: [{ messageId: mId, quote: 'restaurant website' }],
            },
            budget: {
              value: '$3,000',
              status: 'confirmed',
              sources: [{ messageId: mId, quote: '$3,000' }],
            },
          },
          questions: [
            {
              id: 'q-pages',
              slot: 'pages',
              text: 'Which pages do you want?',
              reason: 'Scope',
              impact: 90,
            },
            {
              id: 'q-deadline',
              slot: 'deadline',
              text: 'When do you need launch?',
              reason: 'Schedule',
              impact: 85,
            },
          ],
          action: 'ask',
        })
      );
    });

    const m1 = await owner.post(`/api/projects/${projectId}/messages`).send({
      sender: 'client',
      text: 'I need a restaurant website. Budget is $3,000.',
    });
    assert.equal(m1.status, 201);
    assert.equal(m1.body.analysis.project.stage, 'review');

    // Developer edits requirement (deadline) -> never shown as client quote, audit history recorded
    const reqsRes = await owner.get(`/api/projects/${projectId}/requirements`);
    const deadlineReq = reqsRes.body.requirements.find((r) => r.slot === 'deadline');
    const patchReqRes = await owner
      .patch(`/api/projects/${projectId}/requirements/${deadlineReq.id}`)
      .send({
        value: '20 December 2026',
        status: 'confirmed',
        changeNote: 'Confirmed over kickoff call',
      });
    assert.equal(patchReqRes.status, 200);
    assert.equal(patchReqRes.body.requirement.editedByDeveloper, true);
    assert.deepEqual(patchReqRes.body.requirement.sources, []);
    assert.equal(patchReqRes.body.requirement.editHistory.length, 1);
    assert.equal(patchReqRes.body.briefVersion, 2);

    // Subsequent AI run does NOT mention deadline -> developer edit preserved intact
    setAiFetch(async (_url, init) => {
      const body = JSON.parse(init.body);
      const mId = body.messages[0].id;
      return makeJsonResponse(
        200,
        buildMockAiResponse({
          overrides: {
            deliverables: {
              value: 'restaurant website',
              status: 'confirmed',
              sources: [{ messageId: mId, quote: 'restaurant website' }],
            },
            budget: {
              value: '$3,000',
              status: 'confirmed',
              sources: [{ messageId: mId, quote: '$3,000' }],
            },
            // Simulate AI returning empty/missing deadline -> Node preserves dev edit!
            deadline: { value: '', status: 'missing', sources: [] },
          },
          questions: [
            {
              id: 'q-pages',
              slot: 'pages',
              text: 'Which pages do you want?',
              reason: 'Scope',
              impact: 90,
            },
          ],
        })
      );
    });
    const reAnalyze = await owner.post(`/api/projects/${projectId}/analyze`);
    assert.equal(reAnalyze.status, 200);
    const versionAfterReAnalyze = reAnalyze.body.brief.version;
    const preservedDeadline = reAnalyze.body.requirements.find(
      (r) => r.slot === 'deadline'
    );
    assert.equal(preservedDeadline.value, '20 December 2026');
    assert.equal(preservedDeadline.status, 'confirmed');
    assert.deepEqual(preservedDeadline.sources, []);

    // Questions: edit, reorder/remove, mark copied -> stage moves to 'wait'
    const qRes = await owner
      .patch(`/api/projects/${projectId}/questions`)
      .send({
        questions: [
          {
            id: 'q-pages',
            slot: 'pages',
            text: 'Could you list the exact pages needed?',
            impact: 95,
          },
        ],
        action: 'copy',
      });
    assert.equal(qRes.status, 200);
    assert.equal(qRes.body.stage, 'wait');
    assert.equal(qRes.body.questions[0].status, 'copied');

    // New client reply moves stage forward out of 'wait'
    await owner.patch(`/api/projects/${projectId}`).send({ paused: true });
    const replyWhilePaused = await owner
      .post(`/api/projects/${projectId}/messages`)
      .send({ sender: 'client', text: 'Home, Menu and Contact.' });
    assert.equal(replyWhilePaused.status, 201);
    const projAfterReply = await owner.get(`/api/projects/${projectId}`);
    assert.equal(projAfterReply.body.project.stage, 'review');

    // Brief edit creates a new version with long text for PDF wrap test
    const longParagraph = 'Custom design system with editorial typography and responsive mobile views. '.repeat(
      25
    );
    const patchBrief = await owner.patch(`/api/projects/${projectId}/brief`).send({
      summary: longParagraph,
      sections: { pages: 'Home, Menu and Contact' },
      changeNote: 'Added page list and detailed summary',
    });
    assert.equal(patchBrief.status, 200);
    const currentVersion = patchBrief.body.brief.version;
    assert.equal(currentVersion, versionAfterReAnalyze + 1);

    // Request changes reopens clarification
    const changesRes = await owner.post(`/api/projects/${projectId}/approve`).send({
      version: currentVersion,
      clientIdentifier: 'Marco Rossi',
      status: 'changes_requested',
      confirmationText: 'Please verify hosting responsibility.',
    });
    assert.equal(changesRes.status, 200);
    assert.equal(changesRes.body.brief.approved, false);

    // Approve current version
    const approveRes = await owner.post(`/api/projects/${projectId}/approve`).send({
      version: currentVersion,
      clientIdentifier: 'Marco Rossi',
      status: 'approved',
      method: 'manual',
      confirmationText: 'Looks great, approved!',
    });
    assert.equal(approveRes.status, 200);
    assert.equal(approveRes.body.brief.approved, true);
    assert.equal(approveRes.body.approval.verified, false);

    // Reject approval of an old version (v1)
    const staleApprove = await owner.post(`/api/projects/${projectId}/approve`).send({
      version: 1,
      clientIdentifier: 'Marco Rossi',
      status: 'approved',
    });
    assert.equal(staleApprove.status, 409);
    assert.equal(staleApprove.body.error.code, 'STALE_VERSION');

    // Download PDF for approved version
    const pdfRes = await owner
      .get(`/api/projects/${projectId}/brief/pdf?version=${currentVersion}`)
      .buffer(true)
      .parse((res, cb) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      });
    assert.equal(pdfRes.status, 200);
    assert.equal(pdfRes.headers['content-type'], 'application/pdf');
    assert.equal(pdfRes.body.subarray(0, 5).toString(), '%PDF-');
    assert.ok(pdfRes.body.length > 1500);

    // Scope edit invalidates earlier approval and keeps approved version immutable
    const afterApproveEdit = await owner
      .patch(`/api/projects/${projectId}/brief`)
      .send({
        sections: { budget: '$4,200' },
        changeNote: 'Adjusted budget scope',
      });
    assert.equal(afterApproveEdit.status, 200);
    const nextVersion = afterApproveEdit.body.brief.version;
    assert.equal(nextVersion, currentVersion + 1);
    assert.equal(afterApproveEdit.body.brief.approved, false);

    const versionsRes = await owner.get(`/api/projects/${projectId}/brief/versions`);
    const prevInHistory = versionsRes.body.versions.find(
      (v) => v.version === currentVersion
    );
    const nextInHistory = versionsRes.body.versions.find(
      (v) => v.version === nextVersion
    );
    assert.equal(prevInHistory.approved, true);
    assert.equal(prevInHistory.approval.active, false);
    assert.equal(prevInHistory.approval.invalidatedByVersion, nextVersion);
    assert.equal(nextInHistory.approved, false);

    // Other user blocked (404) on EVERY route
    const otherChecks = [
      other.post(`/api/projects/${projectId}/consent`).send({ granted: true }),
      other.get(`/api/projects/${projectId}/messages`),
      other.post(`/api/projects/${projectId}/messages`).send({ text: 'hi' }),
      other.post(`/api/projects/${projectId}/analyze`),
      other.get(`/api/projects/${projectId}/requirements`),
      other
        .patch(`/api/projects/${projectId}/requirements/${deadlineReq.id}`)
        .send({ value: 'hack' }),
      other.get(`/api/projects/${projectId}/questions`),
      other.patch(`/api/projects/${projectId}/questions`).send({ action: 'copy' }),
      other.get(`/api/projects/${projectId}/brief`),
      other.patch(`/api/projects/${projectId}/brief`).send({ title: 'hack' }),
      other.get(`/api/projects/${projectId}/brief/versions`),
      other.get(`/api/projects/${projectId}/brief/pdf`),
      other.post(`/api/projects/${projectId}/approve`).send({
        version: 4,
        clientIdentifier: 'Eve',
      }),
    ];
    const otherResults = await Promise.all(otherChecks);
    for (const r of otherResults) {
      assert.equal(r.status, 404);
    }

    // Delete cascade removes all related data
    const delRes = await owner.delete(`/api/projects/${projectId}`);
    assert.equal(delRes.status, 200);
    assert.equal(await Project.countDocuments({ _id: projectId }), 0);
    assert.equal(await Message.countDocuments({ project: projectId }), 0);
    assert.equal(await Requirement.countDocuments({ project: projectId }), 0);
    assert.equal(await BriefVersion.countDocuments({ project: projectId }), 0);
    assert.equal(await Approval.countDocuments({ project: projectId }), 0);
  });
});
