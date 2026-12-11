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
let setTelegramTransport;
let resetTelegramTransport;
let processTelegramUpdate;
let Project;
let Message;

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

function mockAiResponse(msgId) {
  return {
    requirements: SLOTS.map((slot) => ({
      id: `req-${slot}`,
      slot,
      label: slot,
      value: slot === 'deliverables' ? 'restaurant website' : '',
      status: slot === 'deliverables' ? 'confirmed' : 'missing',
      sources:
        slot === 'deliverables' && msgId
          ? [{ messageId: msgId, quote: 'restaurant website' }]
          : [],
      needsReview: false,
      conflict: false,
      deferred: false,
    })),
    conflicts: [],
    questions: [
      {
        id: 'q-pages',
        slot: 'pages',
        text: 'Which pages do you want included?',
        reason: 'Scope',
        impact: 90,
      },
    ],
    action: 'ask',
    meta: { mode: 'mock', cached: false, durationMs: 2 },
  };
}

async function registerAgent(email) {
  const agent = request.agent(app);
  const res = await agent.post('/api/auth/register').send({
    name: 'Telegram Tester',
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
  process.env.TELEGRAM_BOT_TOKEN = '';
  process.env.TELEGRAM_BOT_USERNAME = 'briefready_test_bot';

  ({ resetEnvCache } = await import('../configs/env.mjs'));
  resetEnvCache();

  ({ connectDB, disconnectDB } = await import('../configs/db.mjs'));
  await connectDB(process.env.MONGODB_URI);

  ({ Project } = await import('../models/Project.mjs'));
  ({ Message } = await import('../models/Message.mjs'));
  await Message.syncIndexes();

  ({ setAiFetch, resetAiFetch } = await import('../services/aiClientService.mjs'));
  ({
    setTelegramTransport,
    resetTelegramTransport,
    processTelegramUpdate,
  } = await import('../services/telegramService.mjs'));

  const { createApp } = await import('../app.mjs');
  app = createApp();
});

after(async () => {
  resetAiFetch();
  resetTelegramTransport();
  await disconnectDB();
  if (mongod) {
    await mongod.stop();
  }
});

beforeEach(async () => {
  resetAiFetch();
  resetTelegramTransport();
  const collections = mongoose.connection.collections;
  for (const key of Object.keys(collections)) {
    await collections[key].deleteMany({});
  }
});

afterEach(() => {
  resetAiFetch();
  resetTelegramTransport();
});

describe('Telegram connector', () => {
  it('reports Not configured when TELEGRAM_BOT_TOKEN is unset and rejects send gracefully', async () => {
    const owner = await registerAgent('tg-noconf@example.com');
    const projRes = await owner.post('/api/projects').send({
      title: 'TG No Conf',
      clientName: 'Marco',
      channel: 'telegram',
    });
    const projectId = projRes.body.project.id;

    const statusRes = await owner.get(
      `/api/projects/${projectId}/connectors/telegram/status`
    );
    assert.equal(statusRes.status, 200);
    assert.equal(statusRes.body.telegram.configured, false);
    assert.equal(statusRes.body.telegram.connected, false);

    const sendRes = await owner
      .post(`/api/projects/${projectId}/connectors/telegram/send`)
      .send({ type: 'questions', confirmRecipient: '12345' });
    assert.equal(sendRes.status, 503);
    assert.equal(sendRes.body.error.code, 'CONNECTOR_NOT_CONFIGURED');
  });

  it('handles invite creation, expiry, single-use reuse, wrong chat, duplicate update, and paused projects', async () => {
    const sentMessages = [];
    setTelegramTransport({
      sendMessage: async (chatId, text) => {
        sentMessages.push({ chatId: String(chatId), text });
      },
      sendDocument: async () => {},
      answerCbQuery: async () => {},
    });

    let aiCalls = 0;
    setAiFetch(async (_url, init) => {
      aiCalls += 1;
      const body = JSON.parse(init.body);
      return new Response(JSON.stringify(mockAiResponse(body.messages[0]?.id)), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });

    const owner = await registerAgent('tg-flow@example.com');
    const other = await registerAgent('tg-other@example.com');

    const projRes = await owner.post('/api/projects').send({
      title: 'TG Bistro',
      clientName: 'Marco',
      channel: 'telegram',
      aiConsent: true,
    });
    const projectId = projRes.body.project.id;

    // Owner isolation on invite
    const otherInvite = await other.post(
      `/api/projects/${projectId}/connectors/telegram/invite`
    );
    assert.equal(otherInvite.status, 404);

    // 1. Expired invitation rejected
    const inv1 = await owner.post(
      `/api/projects/${projectId}/connectors/telegram/invite`
    );
    assert.equal(inv1.status, 200);
    assert.match(inv1.body.inviteUrl, /^https:\/\/t\.me\/briefready_test_bot\?start=/);

    await Project.updateOne(
      { _id: projectId },
      { $set: { 'channelLinks.telegramInviteExpiresAt': new Date(Date.now() - 1000) } }
    );
    const expiredRes = await processTelegramUpdate({
      update_id: 1001,
      message: {
        message_id: 1,
        chat: { id: 777001 },
        text: `/start ${inv1.body.inviteToken}`,
      },
    });
    assert.equal(expiredRes.handled, false);
    assert.equal(expiredRes.reason, 'invite_expired');
    assert.match(sentMessages[sentMessages.length - 1].text, /expired/i);

    // 2. Fresh invitation binds chat and sends consent notice; reuse rejected
    const inv2 = await owner.post(
      `/api/projects/${projectId}/connectors/telegram/invite`
    );
    const bindRes = await processTelegramUpdate({
      update_id: 1002,
      message: {
        message_id: 2,
        chat: { id: 777001 },
        text: `/start ${inv2.body.inviteToken}`,
      },
    });
    assert.equal(bindRes.handled, true);
    assert.equal(bindRes.action, 'bound');
    assert.match(sentMessages[sentMessages.length - 1].text, /Consent notice/i);

    const reuseRes = await processTelegramUpdate({
      update_id: 1003,
      message: {
        message_id: 3,
        chat: { id: 888999 },
        text: `/start ${inv2.body.inviteToken}`,
      },
    });
    assert.equal(reuseRes.handled, false);
    assert.equal(reuseRes.reason, 'invite_already_used');

    // 3. Unbound/wrong chat rejected politely, no message stored
    const wrongChatRes = await processTelegramUpdate({
      update_id: 1004,
      message: {
        message_id: 4,
        chat: { id: 999999 },
        text: 'Hello from wrong chat',
      },
    });
    assert.equal(wrongChatRes.handled, false);
    assert.equal(wrongChatRes.reason, 'unbound_chat');
    assert.match(sentMessages[sentMessages.length - 1].text, /not linked/i);

    // 4. Text reply from bound chat saves & triggers AI; duplicate update_id ignored
    const msgUpdate = {
      update_id: 1005,
      message: {
        message_id: 5,
        chat: { id: 777001 },
        text: 'I need a restaurant website.',
        date: Math.floor(Date.now() / 1000),
      },
    };
    const msgRes = await processTelegramUpdate(msgUpdate);
    assert.equal(msgRes.handled, true);
    assert.equal(aiCalls, 1);

    const dupUpdate = await processTelegramUpdate(msgUpdate);
    assert.equal(dupUpdate.handled, false);
    assert.equal(dupUpdate.reason, 'duplicate_update');
    assert.equal(aiCalls, 1);

    // 5. Paused project saves message without running AI
    await owner.patch(`/api/projects/${projectId}`).send({ paused: true });
    const pausedRes = await processTelegramUpdate({
      update_id: 1006,
      message: {
        message_id: 6,
        chat: { id: 777001 },
        text: 'Also add Home and Menu pages.',
      },
    });
    assert.equal(pausedRes.handled, true);
    assert.equal(pausedRes.result.analysis.skipped, true);
    assert.equal(pausedRes.result.analysis.reason, 'paused');
    assert.equal(aiCalls, 1);

    const listMsgs = await owner.get(`/api/projects/${projectId}/messages`);
    assert.equal(listMsgs.body.messages.length, 2);
  });

  it('requires approval and recipient confirmation to send, handles failed send retry, and validates callback version & chat', async () => {
    let shouldFailSend = false;
    const sentDocs = [];
    const cbAnswers = [];

    setTelegramTransport({
      sendMessage: async () => {
        if (shouldFailSend) throw new Error('Network error 502');
      },
      sendDocument: async (chatId, doc, extra) => {
        sentDocs.push({ chatId: String(chatId), doc, extra });
      },
      answerCbQuery: async (cbId, text) => {
        cbAnswers.push({ cbId, text });
      },
    });

    setAiFetch(async (_url, init) => {
      const body = JSON.parse(init.body);
      return new Response(JSON.stringify(mockAiResponse(body.messages[0]?.id)), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });

    const owner = await registerAgent('tg-send@example.com');
    const projRes = await owner.post('/api/projects').send({
      title: 'TG Approval',
      clientName: 'Marco',
      channel: 'telegram',
      aiConsent: true,
    });
    const projectId = projRes.body.project.id;

    // Bind chat
    const inv = await owner.post(`/api/projects/${projectId}/connectors/telegram/invite`);
    await processTelegramUpdate({
      update_id: 2001,
      message: {
        message_id: 10,
        chat: { id: 555111 },
        text: `/start ${inv.body.inviteToken}`,
      },
    });

    // Analyze initial message -> creates v1 and pending question (approved: false)
    await processTelegramUpdate({
      update_id: 2002,
      message: {
        message_id: 11,
        chat: { id: 555111 },
        text: 'I need a restaurant website.',
      },
    });

    // Nothing sent without approval
    const unapprovedSend = await owner
      .post(`/api/projects/${projectId}/connectors/telegram/send`)
      .send({ type: 'questions', confirmRecipient: '555111' });
    assert.equal(unapprovedSend.status, 400);
    assert.equal(unapprovedSend.body.error.code, 'NO_APPROVED_QUESTIONS');

    // Approve questions, but fail recipient confirmation
    await owner
      .patch(`/api/projects/${projectId}/questions`)
      .send({ action: 'approve' });

    const wrongRecipSend = await owner
      .post(`/api/projects/${projectId}/connectors/telegram/send`)
      .send({ type: 'questions', confirmRecipient: '999999' });
    assert.equal(wrongRecipSend.status, 400);
    assert.equal(wrongRecipSend.body.error.code, 'UNAUTHORIZED_RECIPIENT');

    // Failed send records failed status (never auto-retries)
    shouldFailSend = true;
    const failedSend = await owner
      .post(`/api/projects/${projectId}/connectors/telegram/send`)
      .send({ type: 'questions', confirmRecipient: '555111' });
    assert.equal(failedSend.status, 502);

    const statusAfterFail = await owner.get(
      `/api/projects/${projectId}/connectors/telegram/status`
    );
    assert.equal(statusAfterFail.body.telegram.lastDelivery.status, 'failed');

    // Manual retry succeeds
    shouldFailSend = false;
    const retrySend = await owner
      .post(`/api/projects/${projectId}/connectors/telegram/send`)
      .send({ type: 'questions', confirmRecipient: '555111' });
    assert.equal(retrySend.status, 200);
    assert.equal(retrySend.body.delivery.status, 'sent');
    assert.equal(retrySend.body.project.stage, 'wait');

    // Edit brief to v2 and send PDF
    await owner.patch(`/api/projects/${projectId}/brief`).send({
      sections: { pages: 'Home, Menu and Contact' },
      changeNote: 'Added pages',
    });

    const pdfSend = await owner
      .post(`/api/projects/${projectId}/connectors/telegram/send`)
      .send({ type: 'brief_pdf', confirmRecipient: '555111' });
    assert.equal(pdfSend.status, 200);
    assert.equal(sentDocs.length, 1);
    assert.equal(sentDocs[0].doc.source.subarray(0, 5).toString(), '%PDF-');
    assert.equal(
      sentDocs[0].extra.reply_markup.inline_keyboard[0][0].callback_data,
      `brief_approve:${projectId}:2`
    );

    // Wrong chat trying to approve via callback rejected
    const wrongCb = await processTelegramUpdate({
      update_id: 2003,
      callback_query: {
        id: 'cb-wrong',
        from: { username: 'hacker' },
        data: `brief_approve:${projectId}:2`,
        message: { chat: { id: 999000 }, message_id: 20 },
      },
    });
    assert.equal(wrongCb.handled, false);
    assert.equal(wrongCb.reason, 'unbound_chat');

    // Stale version v1 callback rejected
    const staleCb = await processTelegramUpdate({
      update_id: 2004,
      callback_query: {
        id: 'cb-stale',
        from: { username: 'marco' },
        data: `brief_approve:${projectId}:1`,
        message: { chat: { id: 555111 }, message_id: 21 },
      },
    });
    assert.equal(staleCb.handled, false);
    assert.equal(staleCb.reason, 'stale_version');

    // Valid current version v2 callback approves brief!
    const validCb = await processTelegramUpdate({
      update_id: 2005,
      callback_query: {
        id: 'cb-ok',
        from: { username: 'marco' },
        data: `brief_approve:${projectId}:2`,
        message: { chat: { id: 555111 }, message_id: 22 },
      },
    });
    assert.equal(validCb.handled, true);
    assert.equal(validCb.action, 'approved');

    const briefAfter = await owner.get(`/api/projects/${projectId}/brief`);
    assert.equal(briefAfter.body.brief.approved, true);
    assert.equal(briefAfter.body.approval.method, 'telegram');
    assert.equal(briefAfter.body.approval.verified, true);

    // Disconnect clears link
    const disc = await owner.post(
      `/api/projects/${projectId}/connectors/telegram/disconnect`
    );
    assert.equal(disc.status, 200);
    assert.equal(disc.body.project.channelLinks.telegramConnected, false);
  });

  it('persists approvals across re-analysis, resets edited approved questions to Draft, blocks double sends & already-sent re-sends, and keeps approval on failure', async () => {
    const sentPayloads = [];
    let sendMode = 'ok';

    setTelegramTransport({
      sendMessage: async (chatId, text) => {
        if (sendMode === 'blocked') {
          const err = new Error('Forbidden: bot was blocked by the user');
          err.response = { error_code: 403, description: 'Forbidden: bot was blocked by the user' };
          throw err;
        }
        if (sendMode === 'slow') {
          await new Promise((r) => setTimeout(r, 80));
        }
        sentPayloads.push({ chatId: String(chatId), text });
      },
      sendDocument: async () => {},
      answerCbQuery: async () => {},
    });

    const owner = await registerAgent('tg-approval@example.com');
    const projRes = await owner.post('/api/projects').send({
      title: 'TG Send Workflow',
      clientName: 'Sam',
      channel: 'telegram',
      aiConsent: true,
    });
    const projectId = projRes.body.project.id;

    // Bind chat
    const inv = await owner.post(`/api/projects/${projectId}/connectors/telegram/invite`);
    await processTelegramUpdate({
      update_id: 3001,
      message: {
        message_id: 1,
        chat: { id: 888999 },
        text: `/start ${inv.body.inviteToken}`,
      },
    });

    setAiFetch(async (_url, init) => {
      const body = JSON.parse(init.body);
      const base = mockAiResponse(body.messages[0]?.id);
      base.questions = [
        { id: 'q-1', slot: 'features', text: 'First approved question?', reason: 'Scope', impact: 95 },
        { id: 'q-2', slot: 'budget', text: 'Second approved question?', reason: 'Budget', impact: 85 },
        { id: 'q-3', slot: 'deadline', text: 'Third draft question?', reason: 'Date', impact: 80 },
      ];
      return new Response(JSON.stringify(base), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });

    // Run analysis -> 3 pending questions
    await owner.post(`/api/projects/${projectId}/messages`).send({
      sender: 'client',
      text: 'I need a restaurant website.',
    });

    // Single-question approve q-1 & q-2, leave q-3 draft
    const approveSome = await owner
      .patch(`/api/projects/${projectId}/questions`)
      .send({ action: 'approve', questionIds: ['q-1', 'q-2'] });
    assert.equal(approveSome.status, 200);
    assert.equal(approveSome.body.questions[0].approved, true);
    assert.equal(approveSome.body.questions[1].approved, true);
    assert.equal(approveSome.body.questions[2].approved, false);

    // New analysis preserves approvals on unchanged questions (q-1 & q-2 remain approved)
    const reAnalyze = await owner.post(`/api/projects/${projectId}/analyze`);
    assert.equal(reAnalyze.status, 200);
    assert.equal(reAnalyze.body.questions[0].approved, true);
    assert.equal(reAnalyze.body.questions[0].status, 'approved');
    assert.equal(reAnalyze.body.questions[1].approved, true);
    assert.equal(reAnalyze.body.questions[2].approved, false);

    // Editing an approved question returns it to Draft
    const editedRes = await owner
      .patch(`/api/projects/${projectId}/questions`)
      .send({
        questions: reAnalyze.body.questions.map((q) =>
          q.id === 'q-2' ? { ...q, text: 'Edited second question?' } : q
        ),
      });
    assert.equal(editedRes.status, 200);
    assert.equal(editedRes.body.questions[0].approved, true);
    assert.equal(editedRes.body.questions[1].approved, false);
    assert.equal(editedRes.body.questions[1].status, 'pending');

    // Re-approve q-2
    await owner
      .patch(`/api/projects/${projectId}/questions`)
      .send({ action: 'approve', questionIds: ['q-2'] });

    // Bot blocked error preserves approved state & sets readable error
    sentPayloads.length = 0;
    sendMode = 'blocked';
    const failBlocked = await owner
      .post(`/api/projects/${projectId}/connectors/telegram/send`)
      .send({ type: 'questions', confirmRecipient: '888999' });
    assert.equal(failBlocked.status, 502);
    assert.equal(failBlocked.body.error.code, 'TELEGRAM_BOT_BLOCKED');
    assert.match(failBlocked.body.error.message, /blocked/i);
    assert.equal(sentPayloads.length, 0);

    const afterFailProj = await owner.get(`/api/projects/${projectId}`);
    assert.equal(afterFailProj.body.project.pendingQuestions[0].approved, true);
    assert.equal(afterFailProj.body.project.pendingQuestions[0].status, 'approved');

    // Concurrent double-click sends ONLY once and sends only approved unsent questions (q-1 & q-2)
    sendMode = 'slow';
    const [r1, r2] = await Promise.all([
      owner
        .post(`/api/projects/${projectId}/connectors/telegram/send`)
        .send({ type: 'questions', confirmRecipient: '888999' }),
      owner
        .post(`/api/projects/${projectId}/connectors/telegram/send`)
        .send({ type: 'questions', confirmRecipient: '888999' }),
    ]);

    const statuses = [r1.status, r2.status].sort((a, b) => a - b);
    assert.deepEqual(statuses, [200, 409]);
    assert.equal(sentPayloads.length, 1);
    assert.equal(sentPayloads[0].chatId, '888999');
    assert.match(sentPayloads[0].text, /1\. First approved question\?/);
    assert.match(sentPayloads[0].text, /2\. Edited second question\?/);
    assert.doesNotMatch(sentPayloads[0].text, /Third draft question/);

    // Subsequent send rejected since all approved questions are already sent
    const resendAfter = await owner
      .post(`/api/projects/${projectId}/connectors/telegram/send`)
      .send({ type: 'questions', confirmRecipient: '888999' });
    assert.equal(resendAfter.status, 400);
    assert.equal(resendAfter.body.error.code, 'NO_UNSENT_APPROVED_QUESTIONS');
    assert.equal(sentPayloads.length, 1);

    const finalProj = await owner.get(`/api/projects/${projectId}`);
    assert.equal(finalProj.body.project.pendingQuestions[0].status, 'sent');
    assert.equal(finalProj.body.project.pendingQuestions[0].sentChannel, 'telegram');
    assert.equal(finalProj.body.project.pendingQuestions[0].sentRecipient, '888999');
    assert.equal(finalProj.body.project.pendingQuestions[2].status, 'pending');
  });
});
