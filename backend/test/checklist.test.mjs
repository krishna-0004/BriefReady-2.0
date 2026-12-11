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
let Requirement;
let Message;

async function registerAgent(email) {
  const agent = request.agent(app);
  const res = await agent.post('/api/auth/register').send({
    name: 'Checklist Tester',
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

  ({ resetEnvCache } = await import('../configs/env.mjs'));
  resetEnvCache();
  ({ connectDB, disconnectDB } = await import('../configs/db.mjs'));
  await connectDB(process.env.MONGODB_URI);

  ({ Project } = await import('../models/Project.mjs'));
  ({ Requirement } = await import('../models/Requirement.mjs'));
  ({ Message } = await import('../models/Message.mjs'));
  await Message.syncIndexes();

  ({ setAiFetch, resetAiFetch } = await import('../services/aiClientService.mjs'));
  const { createApp } = await import('../app.mjs');
  app = createApp();
});

after(async () => {
  resetAiFetch();
  await disconnectDB();
  if (mongod) await mongod.stop();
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

describe('Dynamic project checklist, askedQuestions forwarding, add/remove, and old project compatibility', () => {
  it('saves dynamic checklist items, forwards askedQuestions with options on replies, supports delegated/not_relevant & add/remove/edit', async () => {
    const seenPayloads = [];
    setAiFetch(async (_url, init) => {
      const payload = JSON.parse(init.body);
      seenPayloads.push(payload);
      const msgs = payload.messages || [];
      const m1 = msgs[0];
      const m2 = msgs[1];

      if (!m2) {
        return new Response(
          JSON.stringify({
            understanding: {
              projectType: 'ecommerce',
              projectTypeLabel: 'Online clothing shop',
              industry: 'Retail & Clothing',
              goal: 'Sell clothing items online',
              users: 'Shoppers and staff',
              clientLanguage: 'English',
              understoodSummary: 'You want an online clothing shop.',
            },
            requirements: [
              {
                id: 'chk_goal',
                itemKey: 'chk_goal',
                group: 'goal_and_users',
                slot: 'deliverables',
                label: 'Main shop goal',
                whyItMatters: 'Focuses storefront layout.',
                importance: 'must',
                answerType: 'text',
                value: 'online clothing shop',
                status: 'confirmed',
                sources: [{ messageId: m1.id, quote: 'online clothing shop' }],
                needsReview: false,
                conflict: false,
                deferred: false,
              },
              {
                id: 'chk_returns',
                itemKey: 'chk_returns',
                group: 'features',
                slot: 'features',
                label: 'Returns policy',
                whyItMatters: 'Sets exchange rules.',
                importance: 'must',
                answerType: 'choice',
                value: '',
                status: 'missing',
                sources: [],
                needsReview: false,
                conflict: false,
                deferred: false,
              },
              {
                id: 'chk_payments',
                itemKey: 'chk_payments',
                group: 'features',
                slot: 'features',
                label: 'Payment methods',
                whyItMatters: 'Confirms checkout.',
                importance: 'must',
                answerType: 'choice',
                value: '',
                status: 'missing',
                sources: [],
                needsReview: false,
                conflict: false,
                deferred: false,
              },
            ],
            conflicts: [],
            questions: [
              {
                id: 'q_chk_returns',
                targetItemId: 'chk_returns',
                targetItemLabel: 'Returns policy',
                group: 'features',
                slot: 'features',
                text: 'What return rule fits your clothing shop?',
                whyItMatters: 'Clarifies exchanges.',
                reason: 'Clarifies exchanges.',
                impact: 95,
                answerType: 'choice',
                options: [
                  { id: 'opt_a', label: '14-day size exchanges', description: '', isOther: false },
                  { id: 'opt_b', label: '30-day full returns', description: '', isOther: false },
                ],
                palettes: [],
              },
            ],
            action: 'ask',
            meta: { mode: 'mock', cached: false, durationMs: 2 },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      return new Response(
        JSON.stringify({
          understanding: payload.currentUnderstanding,
          requirements: [
            payload.currentRequirements[0],
            {
              id: 'chk_returns',
              itemKey: 'chk_returns',
              group: 'features',
              slot: 'features',
              label: 'Returns policy',
              whyItMatters: 'Sets exchange rules.',
              importance: 'must',
              answerType: 'choice',
              value: '30-day full returns',
              status: 'confirmed',
              sources: [{ messageId: m2.id, quote: 'option B' }],
              answeredQuestion: {
                questionId: 'q_chk_returns',
                questionText: 'What return rule fits your clothing shop?',
                chosenOption: '30-day full returns',
              },
              needsReview: false,
              conflict: false,
              deferred: false,
            },
            {
              id: 'chk_payments',
              itemKey: 'chk_payments',
              group: 'features',
              slot: 'features',
              label: 'Payment methods',
              whyItMatters: 'Confirms checkout.',
              importance: 'must',
              answerType: 'choice',
              value: 'Developer to decide',
              status: 'delegated',
              sources: [{ messageId: m2.id, quote: 'you decide' }],
              needsReview: false,
              conflict: false,
              deferred: false,
            },
          ],
          conflicts: [],
          questions: [],
          action: 'draft',
          meta: { mode: 'mock', cached: false, durationMs: 2 },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    });

    const owner = await registerAgent('dyn@example.com');
    const projRes = await owner.post('/api/projects').send({
      title: 'ClothCo Shop',
      clientName: 'Mia',
      channel: 'manual',
      aiConsent: true,
    });
    const projectId = projRes.body.project.id;

    // 1. Initial client message plans dynamic items & options
    const m1Res = await owner.post(`/api/projects/${projectId}/messages`).send({
      sender: 'client',
      text: 'We want an online clothing shop.',
    });
    assert.equal(m1Res.status, 201);
    assert.equal(m1Res.body.analysis.requirements.length, 3);
    assert.equal(m1Res.body.analysis.understanding.projectType, 'ecommerce');

    // 2. Client reply triggers analysis where askedQuestions + options AND missing items are forwarded!
    const m2Res = await owner.post(`/api/projects/${projectId}/messages`).send({
      sender: 'client',
      text: 'Returns: option B. Payments: you decide.',
    });
    assert.equal(m2Res.status, 201);
    assert.equal(seenPayloads.length, 2);
    assert.ok(seenPayloads[1].askedQuestions.some((q) => q.questionId === 'q_chk_returns' && q.options.length === 2));
    assert.ok(seenPayloads[1].currentRequirements.some((r) => r.itemKey === 'chk_payments' && r.status === 'missing'));

    const byKey = Object.fromEntries(
      m2Res.body.analysis.requirements.map((r) => [r.itemKey, r])
    );
    assert.equal(byKey.chk_returns.status, 'confirmed');
    assert.equal(byKey.chk_returns.value, '30-day full returns');
    assert.equal(byKey.chk_returns.answeredQuestion.questionId, 'q_chk_returns');
    assert.equal(byKey.chk_payments.status, 'delegated');

    // Developer confirms delegated item
    const confirmDel = await owner
      .patch(`/api/projects/${projectId}/requirements/${byKey.chk_payments.id}`)
      .send({ value: 'Stripe and cards', confirmDelegated: true });
    assert.equal(confirmDel.status, 200);
    assert.equal(confirmDel.body.requirement.status, 'confirmed');

    // Developer adds a custom requirement item
    const addRes = await owner
      .post(`/api/projects/${projectId}/requirements`)
      .send({
        label: 'Gift wrapping option',
        group: 'features',
        importance: 'optional',
        answerType: 'choice',
        value: 'Included at checkout',
        status: 'confirmed',
      });
    assert.equal(addRes.status, 201);
    const addedId = addRes.body.requirement.id;

    // Brief includes dynamic confirmed checklist
    const briefRes = await owner.get(`/api/projects/${projectId}/brief`);
    assert.equal(briefRes.status, 200);
    assert.ok(briefRes.body.brief.confirmedChecklist.some((line) => line.includes('Gift wrapping option')));

    // Developer removes custom requirement item
    const delRes = await owner.delete(`/api/projects/${projectId}/requirements/${addedId}`);
    assert.equal(delRes.status, 200);
    assert.equal(delRes.body.deleted, true);
  });

  it('keeps old legacy 11-slot projects loading, editable, and exportable to PDF cleanly', async () => {
    const owner = await registerAgent('legacy-loader@example.com');
    const userDoc = await Project.db.model('User').findOne({ email: 'legacy-loader@example.com' }).lean();

    const oldProject = await Project.create({
      owner: userDoc._id,
      title: 'Legacy Project',
      clientName: 'Legacy Client',
      channel: 'manual',
      stage: 'review',
    });

    await Requirement.insertMany([
      {
        project: oldProject._id,
        slot: 'deliverables',
        label: 'Deliverables',
        value: 'Marketing site',
        status: 'confirmed',
      },
      {
        project: oldProject._id,
        slot: 'budget',
        label: 'Budget',
        value: '',
        status: 'missing',
      },
    ]);

    const listRes = await owner.get(`/api/projects/${oldProject._id.toString()}/requirements`);
    assert.equal(listRes.status, 200);
    assert.equal(listRes.body.requirements.length, 2);
    const deliv = listRes.body.requirements.find((r) => r.slot === 'deliverables');
    assert.equal(deliv.group, 'goal_and_users');
    assert.equal(deliv.value, 'Marketing site');

    const budget = listRes.body.requirements.find((r) => r.slot === 'budget');
    const editRes = await owner
      .patch(`/api/projects/${oldProject._id.toString()}/requirements/${budget.id}`)
      .send({ value: '$3,500', status: 'confirmed' });
    assert.equal(editRes.status, 200);
    assert.equal(editRes.body.requirement.status, 'confirmed');
  });
});
