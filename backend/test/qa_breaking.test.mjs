import { after, afterEach, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';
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
let AUTH_COOKIE_NAME;
let User;
let Project;
let Message;
let Requirement;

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

  ({ resetEnvCache } = await import('../configs/env.mjs'));
  resetEnvCache();

  ({ connectDB, disconnectDB } = await import('../configs/db.mjs'));
  await connectDB(process.env.MONGODB_URI);

  ({ User } = await import('../models/User.mjs'));
  ({ Project } = await import('../models/Project.mjs'));
  ({ Message } = await import('../models/Message.mjs'));
  ({ Requirement } = await import('../models/Requirement.mjs'));
  await Message.syncIndexes();

  ({ AUTH_COOKIE_NAME } = await import('../middlewares/auth.mjs'));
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

async function registerAgent(email) {
  const agent = request.agent(app);
  const res = await agent.post('/api/auth/register').send({
    name: 'QA User',
    email,
    password: 'password123',
  });
  assert.equal(res.status, 201);
  return agent;
}

describe('Phase 6 QA breaking tests', () => {
  it('rejects empty inputs and preserves very long messages even when AI rejects INPUT_TOO_LARGE', async () => {
    const owner = await registerAgent('qa-empty@example.com');
    const projRes = await owner.post('/api/projects').send({
      title: 'QA Limits',
      clientName: 'Client',
      channel: 'manual',
      aiConsent: true,
    });
    const projectId = projRes.body.project.id;

    // Empty & whitespace message
    const emptyMsg = await owner
      .post(`/api/projects/${projectId}/messages`)
      .send({ sender: 'client', text: '   ' });
    assert.equal(emptyMsg.status, 400);
    assert.equal(emptyMsg.body.error.code, 'VALIDATION_ERROR');

    // Oversized > 20,000 char message rejected cleanly
    const tooLong = await owner
      .post(`/api/projects/${projectId}/messages`)
      .send({ sender: 'client', text: 'x'.repeat(20001) });
    assert.equal(tooLong.status, 400);

    // 15,000 char message saved verbatim even if AI service rejects INPUT_TOO_LARGE
    setAiFetch(async () =>
      new Response(
        JSON.stringify({
          error: { code: 'INPUT_TOO_LARGE', message: 'Prompt exceeds token limit' },
        }),
        { status: 413, headers: { 'Content-Type': 'application/json' } }
      )
    );
    const longValidText = `Website scope: ${'details '.repeat(1800)}`;
    const savedLong = await owner
      .post(`/api/projects/${projectId}/messages`)
      .send({ sender: 'client', text: longValidText });
    assert.equal(savedLong.status, 201);
    assert.equal(savedLong.body.message.text, longValidText);
    assert.equal(savedLong.body.analysis.aiUnavailable, true);
    assert.equal(savedLong.body.analysis.error.code, 'INPUT_TOO_LARGE');

    // Refresh mid-flow: project state retains lastAiError & saved message
    const refreshedProj = await owner.get(`/api/projects/${projectId}`);
    assert.equal(refreshedProj.status, 200);
    assert.equal(refreshedProj.body.project.lastAiError.code, 'INPUT_TOO_LARGE');
    const refreshedMsgs = await owner.get(`/api/projects/${projectId}/messages`);
    assert.equal(refreshedMsgs.body.messages.length, 1);
  });

  it('handles Hindi and mixed-language text verbatim and exports Unicode PDF cleanly', async () => {
    const owner = await registerAgent('qa-hindi@example.com');
    const projRes = await owner.post('/api/projects').send({
      title: 'रेस्टोरेंट वेबसाइट — Bella Bistro',
      clientName: 'राहुल शर्मा',
      channel: 'manual',
      aiConsent: true,
    });
    const projectId = projRes.body.project.id;

    const mixedText =
      'हमें अपने restaurant के लिए modern website चाहिए with online booking, budget ₹50,000.';
    setAiFetch(async (_url, init) => {
      const parsed = JSON.parse(init.body);
      const mId = parsed.messages[0].id;
      return new Response(
        JSON.stringify({
          requirements: [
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
          ].map((slot) => ({
            id: `req-${slot}`,
            slot,
            label: slot,
            value: slot === 'budget' ? '₹50,000' : '',
            status: slot === 'budget' ? 'confirmed' : 'missing',
            sources:
              slot === 'budget' ? [{ messageId: mId, quote: '₹50,000' }] : [],
            needsReview: false,
            conflict: false,
            deferred: false,
          })),
          conflicts: [],
          questions: [],
          action: 'ask',
          meta: { mode: 'mock', cached: false, durationMs: 2 },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    });

    const msgRes = await owner
      .post(`/api/projects/${projectId}/messages`)
      .send({ sender: 'client', text: mixedText });
    assert.equal(msgRes.status, 201);
    assert.equal(msgRes.body.message.text, mixedText);
    const budgetReq = msgRes.body.analysis.requirements.find(
      (r) => r.slot === 'budget'
    );
    assert.equal(budgetReq.status, 'confirmed');
    assert.equal(budgetReq.sources[0].quote, '₹50,000');

    const pdfRes = await owner
      .get(`/api/projects/${projectId}/brief/pdf`)
      .buffer(true)
      .parse((res, cb) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      });
    assert.equal(pdfRes.status, 200);
    assert.equal(pdfRes.body.subarray(0, 5).toString(), '%PDF-');
    assert.ok(pdfRes.body.length > 2000);
  });

  it('rejects expired JWT tokens and enforces owner check on gmail auth-url projectId', async () => {
    const owner = await registerAgent('qa-auth@example.com');
    const other = await registerAgent('qa-other@example.com');

    const projRes = await owner.post('/api/projects').send({
      title: 'Auth Check',
      clientName: 'Client',
      channel: 'gmail',
    });
    const projectId = projRes.body.project.id;

    // Owner check on GET /api/connectors/gmail/auth-url?projectId=...
    const otherAuthUrl = await other.get(
      `/api/connectors/gmail/auth-url?projectId=${projectId}`
    );
    assert.equal(otherAuthUrl.status, 404);

    // Expired JWT token rejected with 401 UNAUTHORIZED
    const userDoc = await User.findOne({ email: 'qa-auth@example.com' }).lean();
    const expiredToken = jwt.sign(
      { sub: userDoc._id.toString() },
      process.env.JWT_SECRET,
      { expiresIn: -10 }
    );
    const expiredRes = await request(app)
      .get('/api/auth/me')
      .set('Cookie', [`${AUTH_COOKIE_NAME}=${expiredToken}`]);
    assert.equal(expiredRes.status, 401);
    assert.equal(expiredRes.body.error.code, 'UNAUTHORIZED');
  });

  it('deduplicates concurrent double-click message submissions with externalId', async () => {
    const owner = await registerAgent('qa-dbl@example.com');
    const projRes = await owner.post('/api/projects').send({
      title: 'Double Click',
      clientName: 'Client',
      channel: 'manual',
    });
    const projectId = projRes.body.project.id;

    const [r1, r2] = await Promise.all([
      owner.post(`/api/projects/${projectId}/messages`).send({
        sender: 'client',
        text: 'Hello',
        externalId: 'dbl-1',
      }),
      owner.post(`/api/projects/${projectId}/messages`).send({
        sender: 'client',
        text: 'Hello',
        externalId: 'dbl-1',
      }),
    ]);

    const statuses = [r1.status, r2.status].sort((a, b) => a - b);
    assert.deepEqual(statuses, [200, 201]);
    assert.equal(await Message.countDocuments({ project: projectId }), 1);
  });

  it('rejects duplicate messages with normalized whitespace, stores separate features cleanly, and migrates legacy booking_or_core_flow data', async () => {
    let aiCalls = 0;
    const owner = await registerAgent('qa-dup-msg@example.com');
    const projRes = await owner.post('/api/projects').send({
      title: 'Team Clarifier',
      clientName: 'Sam',
      channel: 'manual',
      aiConsent: true,
    });
    const projectId = projRes.body.project.id;

    setAiFetch(async (_url, init) => {
      aiCalls += 1;
      const parsed = JSON.parse(init.body);
      const mId = parsed.messages[0].id;
      const slots = [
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
      return new Response(
        JSON.stringify({
          requirements: [
            {
              id: 'req-features-1',
              slot: 'features',
              label: 'Feature: email',
              value: 'email',
              status: 'confirmed',
              sources: [
                { messageId: mId, quote: 'email' },
                { messageId: mId, quote: 'email' },
              ],
              needsReview: false,
              conflict: false,
              deferred: false,
            },
            {
              id: 'req-features-2',
              slot: 'features',
              label: 'Optional feature: WhatsApp',
              value: 'maybe WhatsApp',
              status: 'unclear',
              sources: [{ messageId: mId, quote: 'maybe WhatsApp' }],
              needsReview: false,
              conflict: false,
              deferred: false,
            },
            ...slots.map((slot) => ({
              id: `req-${slot}`,
              slot,
              label: slot === 'core_flow' ? 'Core user flow' : slot,
              value: slot === 'deliverables' ? 'web app' : '',
              status: slot === 'deliverables' ? 'confirmed' : 'missing',
              sources:
                slot === 'deliverables' ? [{ messageId: mId, quote: 'web app' }] : [],
              needsReview: false,
              conflict: false,
              deferred: false,
            })),
          ],
          conflicts: [],
          questions: [],
          action: 'ask',
          meta: { mode: 'mock', cached: false, durationMs: 3 },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    });

    const first = await owner.post(`/api/projects/${projectId}/messages`).send({
      sender: 'client',
      text: 'Build a web app with email and maybe WhatsApp.',
    });
    assert.equal(first.status, 201);
    assert.equal(aiCalls, 1);
    assert.equal(first.body.analysis.aiMode, 'mock');

    // Duplicate manual paste with extra spaces/newlines must be rejected (409 DUPLICATE_MESSAGE)
    const dupRes = await owner.post(`/api/projects/${projectId}/messages`).send({
      sender: 'client',
      text: '  Build a   web app with email\nand maybe WhatsApp.  ',
    });
    assert.equal(dupRes.status, 409);
    assert.equal(dupRes.body.error.code, 'DUPLICATE_MESSAGE');
    assert.equal(aiCalls, 1);
    assert.equal(await Message.countDocuments({ project: projectId }), 1);

    // Both separate feature items exist cleanly without duplicated quote strings
    const reqsRes = await owner.get(`/api/projects/${projectId}/requirements`);
    const featureReqs = reqsRes.body.requirements.filter((r) => r.slot === 'features');
    assert.equal(featureReqs.length, 2);
    assert.equal(featureReqs[0].sources.length, 1);
    assert.equal(featureReqs[0].sources[0].quote, 'email');
    assert.equal(featureReqs[1].status, 'unclear');

    // Simulate legacy DB record with 'booking_or_core_flow'
    const legacyProj = await Project.create({
      owner: (await User.findOne({ email: 'qa-dup-msg@example.com' }))._id,
      title: 'Legacy Project',
      clientName: 'Legacy Client',
      channel: 'manual',
      pendingQuestions: [
        {
          id: 'q-booking_or_core_flow',
          slot: 'booking_or_core_flow',
          text: 'Old question',
          reason: '',
          impact: 95,
        },
      ],
    });
    await Requirement.collection.insertOne({
      project: legacyProj._id,
      slot: 'booking_or_core_flow',
      label: 'Booking or core flow',
      value: 'Step 1 -> Step 2',
      status: 'confirmed',
      sources: [],
      needsReview: false,
      conflict: false,
      conflictValues: [],
      deferred: false,
      editedByDeveloper: false,
      editHistory: [],
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    const migratedProj = await owner.get(`/api/projects/${legacyProj._id.toString()}`);
    assert.equal(migratedProj.status, 200);
    assert.equal(migratedProj.body.project.pendingQuestions[0].slot, 'core_flow');
    assert.equal(migratedProj.body.project.pendingQuestions[0].id, 'q-core_flow');

    const migratedReqs = await owner.get(
      `/api/projects/${legacyProj._id.toString()}/requirements`
    );
    const coreFlowReq = migratedReqs.body.requirements.find((r) => r.slot === 'core_flow');
    assert.ok(coreFlowReq);
    assert.equal(coreFlowReq.label, 'Core user flow');
    assert.equal(coreFlowReq.value, 'Step 1 -> Step 2');
    assert.equal(
      migratedReqs.body.requirements.some((r) => r.slot === 'booking_or_core_flow'),
      false
    );
  });
});
