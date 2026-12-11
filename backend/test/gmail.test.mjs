import { after, afterEach, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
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
let setGmailClientFactory;
let resetGmailClientFactory;
let encryptToken;
let decryptToken;
let stripEmailReply;
let User;
let Approval;

const TEST_ENC_KEY = crypto.randomBytes(32).toString('hex');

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
      value: slot === 'pages' ? 'Home, Menu and Contact' : '',
      status: slot === 'pages' ? 'confirmed' : 'missing',
      sources:
        slot === 'pages' && msgId
          ? [{ messageId: msgId, quote: 'Home, Menu and Contact' }]
          : [],
      needsReview: false,
      conflict: false,
      deferred: false,
    })),
    conflicts: [],
    questions: [
      {
        id: 'q-budget',
        slot: 'budget',
        text: 'What budget range do you have in mind?',
        reason: 'Cost',
        impact: 85,
      },
    ],
    action: 'ask',
    meta: { mode: 'mock', cached: false, durationMs: 2 },
  };
}

function encodeBase64Url(str) {
  return Buffer.from(str, 'utf8').toString('base64url');
}

async function registerAgent(email) {
  const agent = request.agent(app);
  const res = await agent.post('/api/auth/register').send({
    name: 'Gmail Tester',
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
  process.env.GMAIL_CLIENT_ID = '';
  process.env.GMAIL_CLIENT_SECRET = '';
  process.env.GMAIL_REDIRECT_URI = 'http://localhost:5000/api/connectors/gmail/callback';
  process.env.TOKEN_ENCRYPTION_KEY = TEST_ENC_KEY;

  ({ resetEnvCache } = await import('../configs/env.mjs'));
  resetEnvCache();

  ({ connectDB, disconnectDB } = await import('../configs/db.mjs'));
  await connectDB(process.env.MONGODB_URI);

  ({ User } = await import('../models/User.mjs'));
  ({ Approval } = await import('../models/Approval.mjs'));
  const { Message } = await import('../models/Message.mjs');
  await Message.syncIndexes();

  ({ encryptToken, decryptToken } = await import('../utils/crypto.mjs'));
  ({ stripEmailReply } = await import('../utils/emailParser.mjs'));
  ({ setAiFetch, resetAiFetch } = await import('../services/aiClientService.mjs'));
  ({ setGmailClientFactory, resetGmailClientFactory } = await import(
    '../services/gmailService.mjs'
  ));

  const { createApp } = await import('../app.mjs');
  app = createApp();
});

after(async () => {
  resetAiFetch();
  resetGmailClientFactory();
  await disconnectDB();
  if (mongod) {
    await mongod.stop();
  }
});

beforeEach(async () => {
  resetAiFetch();
  resetGmailClientFactory();
  const collections = mongoose.connection.collections;
  for (const key of Object.keys(collections)) {
    await collections[key].deleteMany({});
  }
});

afterEach(() => {
  resetAiFetch();
  resetGmailClientFactory();
});

describe('Token encryption and email reply parsing', () => {
  it('encrypts and decrypts tokens with AES-256-GCM and rejects tampering', () => {
    const encrypted = encryptToken('refresh-secret-token', TEST_ENC_KEY);
    assert.ok(encrypted);
    assert.notEqual(encrypted, 'refresh-secret-token');
    assert.equal(encrypted.split(':').length, 3);

    const decrypted = decryptToken(encrypted, TEST_ENC_KEY);
    assert.equal(decrypted, 'refresh-secret-token');

    // Tamper ciphertext
    const parts = encrypted.split(':');
    const tampered = `${parts[0]}:${parts[1]}:${Buffer.from('tampered').toString('base64')}`;
    assert.throws(() => decryptToken(tampered, TEST_ENC_KEY));
  });

  it('strips quoted history and signatures safely while keeping original text', () => {
    const raw = [
      'Home, Menu and Contact. Budget is $4,500.',
      '',
      'On Tue, Dec 10, 2026 at 10:00 AM Alex <alex@studio.dev> wrote:',
      '> Please share your pages and budget.',
      '-- ',
      'Marco Rossi',
    ].join('\n');

    const { cleanedText, originalText } = stripEmailReply(raw);
    assert.equal(cleanedText, 'Home, Menu and Contact. Budget is $4,500.');
    assert.equal(originalText, raw);
  });
});

describe('Gmail OAuth, thread isolation, sync, send, and reconnect', () => {
  it('reports Not configured when OAuth credentials are unset', async () => {
    const owner = await registerAgent('gmail-noconf@example.com');
    const status = await owner.get('/api/connectors/gmail/status');
    assert.equal(status.status, 200);
    assert.equal(status.body.gmail.configured, false);

    const authUrlRes = await owner.get('/api/connectors/gmail/auth-url');
    assert.equal(authUrlRes.status, 503);
    assert.equal(authUrlRes.body.error.code, 'CONNECTOR_NOT_CONFIGURED');
  });

  it('enforces OAuth state check, stores encrypted tokens, syncs only selected thread, blocks unauthorized recipients, and revokes on disconnect', async () => {
    process.env.GMAIL_CLIENT_ID = 'client-id';
    process.env.GMAIL_CLIENT_SECRET = 'client-secret';
    resetEnvCache();

    const fetchedThreadIds = [];
    const sentEmails = [];
    const revokedTokens = [];
    let shouldFailSend = false;
    let simulateExpiredToken = false;

    const threadsDb = {
      'thread-1': {
        id: 'thread-1',
        snippet: 'Website request for Bella Bistro',
        messages: [
          {
            id: 'gm-1',
            internalDate: String(Date.now() - 60000),
            payload: {
              mimeType: 'text/plain',
              headers: [
                { name: 'Subject', value: 'Bella Bistro Website' },
                { name: 'From', value: 'Marco Rossi <marco@bistro.com>' },
                { name: 'Message-ID', value: '<msg1@bistro.com>' },
              ],
              body: {
                data: encodeBase64Url(
                  'Home, Menu and Contact.\n\nOn Mon, Dec 9 wrote:\n> Previous quote\n-- \nMarco'
                ),
              },
            },
          },
          {
            id: 'gm-dev',
            internalDate: String(Date.now() - 30000),
            payload: {
              mimeType: 'text/plain',
              headers: [
                { name: 'From', value: 'Alex Dev <alex@studio.dev>' },
                { name: 'Message-ID', value: '<dev1@studio.dev>' },
              ],
              body: { data: encodeBase64Url('Thanks, checking!') },
            },
          },
          {
            id: 'gm-intruder',
            internalDate: String(Date.now() - 20000),
            payload: {
              mimeType: 'text/plain',
              headers: [
                { name: 'From', value: 'Stranger <stranger@other.com>' },
                { name: 'Message-ID', value: '<str1@other.com>' },
              ],
              body: { data: encodeBase64Url('Fake budget $10') },
            },
          },
          {
            id: 'gm-2',
            internalDate: String(Date.now() - 10000),
            payload: {
              mimeType: 'text/plain',
              headers: [
                { name: 'From', value: 'Marco Rossi <marco@bistro.com>' },
                { name: 'Message-ID', value: '<msg2@bistro.com>' },
              ],
              // Even if client types "Approved!", never auto-creates an Approval!
              body: { data: encodeBase64Url('Approved! Looks good.') },
            },
          },
        ],
      },
      'thread-other': {
        id: 'thread-other',
        snippet: 'Unrelated private thread',
        messages: [
          {
            id: 'gm-other',
            payload: {
              mimeType: 'text/plain',
              headers: [
                { name: 'Subject', value: 'Private Tax Info' },
                { name: 'From', value: 'Accountant <tax@firm.com>' },
              ],
              body: { data: encodeBase64Url('Secret tax info') },
            },
          },
        ],
      },
    };

    setGmailClientFactory({
      createOAuthClient: () => ({
        generateAuthUrl: ({ state }) =>
          `https://accounts.google.com/o/oauth2/v2/auth?state=${encodeURIComponent(state)}`,
        getToken: async () => ({
          tokens: {
            access_token: 'plain-access-token',
            refresh_token: 'plain-refresh-token',
            expiry_date: Date.now() + 3600 * 1000,
          },
        }),
        setCredentials: () => {},
        revokeToken: async (tok) => {
          revokedTokens.push(tok);
        },
        on: () => {},
      }),
      createGmailApi: () => ({
        users: {
          getProfile: async () => ({ data: { emailAddress: 'alex@studio.dev' } }),
          threads: {
            list: async () => ({
              data: {
                threads: [{ id: 'thread-1' }, { id: 'thread-other' }],
              },
            }),
            get: async ({ id }) => {
              if (simulateExpiredToken) {
                const err = new Error('Token has been expired or revoked');
                err.code = 401;
                throw err;
              }
              fetchedThreadIds.push(id);
              return { data: threadsDb[id] };
            },
          },
          messages: {
            send: async ({ requestBody }) => {
              if (shouldFailSend) throw new Error('SMTP/API transient error');
              sentEmails.push(requestBody);
              return { data: { id: `sent-${sentEmails.length}` } };
            },
          },
        },
      }),
    });

    setAiFetch(async (_url, init) => {
      const body = JSON.parse(init.body);
      return new Response(JSON.stringify(mockAiResponse(body.messages[0]?.id)), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });

    const owner = await registerAgent('alex@studio.dev');
    const other = await registerAgent('other@studio.dev');
    const projRes = await owner.post('/api/projects').send({
      title: 'Gmail Bistro',
      clientName: 'Marco Rossi',
      channel: 'gmail',
      aiConsent: true,
    });
    const projectId = projRes.body.project.id;

    // 1. OAuth state mismatch rejected
    const badStateCb = await owner.get(
      '/api/connectors/gmail/callback?code=abc&state=tampered'
    );
    assert.equal(badStateCb.status, 400);
    assert.equal(badStateCb.body.error.code, 'INVALID_OAUTH_STATE');

    // 2. Valid OAuth flow stores encrypted tokens
    const authUrlRes = await owner.get(
      `/api/connectors/gmail/auth-url?projectId=${projectId}`
    );
    assert.equal(authUrlRes.status, 200);
    const cbRes = await owner.get(
      `/api/connectors/gmail/callback?code=valid-code&state=${encodeURIComponent(
        authUrlRes.body.state
      )}`
    );
    assert.equal(cbRes.status, 302);
    assert.match(cbRes.headers.location, /gmail=connected/);

    const userDoc = await User.findOne({ email: 'alex@studio.dev' })
      .select('+gmailAuth')
      .lean();
    assert.equal(userDoc.gmailAuth.email, 'alex@studio.dev');
    assert.notEqual(userDoc.gmailAuth.encryptedAccessToken, 'plain-access-token');
    assert.notEqual(userDoc.gmailAuth.encryptedRefreshToken, 'plain-refresh-token');

    // 3. List threads & select only thread-1
    const threadsRes = await owner.get(
      `/api/projects/${projectId}/connectors/gmail/threads`
    );
    assert.equal(threadsRes.status, 200);
    assert.equal(threadsRes.body.threads.length, 2);

    const selectRes = await owner
      .post(`/api/projects/${projectId}/connectors/gmail/select-thread`)
      .send({ threadId: 'thread-1' });
    assert.equal(selectRes.status, 200);
    assert.equal(selectRes.body.project.channelLinks.gmailThreadId, 'thread-1');
    assert.equal(
      selectRes.body.project.channelLinks.gmailClientEmail,
      'marco@bistro.com'
    );

    // 4. Sync replies reads ONLY thread-1, strips quotes/sigs, ignores dev & stranger, never auto-approves
    fetchedThreadIds.length = 0;
    const syncRes = await owner.post(
      `/api/projects/${projectId}/connectors/gmail/sync`
    );
    assert.equal(syncRes.status, 200);
    assert.deepEqual(fetchedThreadIds, ['thread-1']);
    assert.equal(syncRes.body.syncedCount, 2);

    const msgsRes = await owner.get(`/api/projects/${projectId}/messages`);
    assert.equal(msgsRes.body.messages.length, 2);
    assert.equal(msgsRes.body.messages[0].text, 'Home, Menu and Contact.');
    assert.match(msgsRes.body.messages[0].rawText, /On Mon, Dec 9 wrote/);
    assert.equal(await Approval.countDocuments({ project: projectId }), 0);

    // Duplicate sync does not re-import
    const dupSync = await owner.post(
      `/api/projects/${projectId}/connectors/gmail/sync`
    );
    assert.equal(dupSync.status, 200);
    assert.equal(dupSync.body.syncedCount, 0);

    // 5. Nothing sent without approval & unauthorized recipient rejected
    const unapprovedSend = await owner
      .post(`/api/projects/${projectId}/connectors/gmail/send`)
      .send({ type: 'questions', confirmRecipient: 'marco@bistro.com' });
    assert.equal(unapprovedSend.status, 400);
    assert.equal(unapprovedSend.body.error.code, 'NO_APPROVED_QUESTIONS');

    await owner
      .patch(`/api/projects/${projectId}/questions`)
      .send({ action: 'approve' });

    const wrongRecipient = await owner
      .post(`/api/projects/${projectId}/connectors/gmail/send`)
      .send({ type: 'questions', confirmRecipient: 'attacker@evil.com' });
    assert.equal(wrongRecipient.status, 400);
    assert.equal(wrongRecipient.body.error.code, 'UNAUTHORIZED_RECIPIENT');

    // Failed send records failed status; retry succeeds
    shouldFailSend = true;
    const failSend = await owner
      .post(`/api/projects/${projectId}/connectors/gmail/send`)
      .send({ type: 'questions', confirmRecipient: 'marco@bistro.com' });
    assert.equal(failSend.status, 502);

    shouldFailSend = false;
    const okSend = await owner
      .post(`/api/projects/${projectId}/connectors/gmail/send`)
      .send({ type: 'questions', confirmRecipient: 'marco@bistro.com' });
    assert.equal(okSend.status, 200);
    assert.equal(okSend.body.delivery.status, 'sent');
    assert.equal(okSend.body.project.stage, 'wait');
    assert.equal(sentEmails[0].threadId, 'thread-1');

    // Send PDF inside thread
    const pdfSend = await owner
      .post(`/api/projects/${projectId}/connectors/gmail/send`)
      .send({ type: 'brief_pdf', confirmRecipient: 'marco@bistro.com' });
    assert.equal(pdfSend.status, 200);
    const decodedMime = Buffer.from(sentEmails[1].raw, 'base64url').toString('utf8');
    assert.match(decodedMime, /application\/pdf/i);
    assert.match(decodedMime, /In-Reply-To:/i);

    // Owner isolation
    assert.equal(
      (await other.get(`/api/projects/${projectId}/connectors/gmail/threads`)).status,
      404
    );

    // 6. Expired token sets needsReconnect=true and returns 401 GMAIL_RECONNECT_REQUIRED
    simulateExpiredToken = true;
    const expiredSync = await owner.post(
      `/api/projects/${projectId}/connectors/gmail/sync`
    );
    assert.equal(expiredSync.status, 401);
    assert.equal(expiredSync.body.error.code, 'GMAIL_RECONNECT_REQUIRED');

    const statusReconnect = await owner.get(
      `/api/projects/${projectId}/connectors/gmail/status`
    );
    assert.equal(statusReconnect.body.gmail.needsReconnect, true);

    // 7. Disconnect revokes and deletes encrypted tokens
    const discRes = await owner.post('/api/connectors/gmail/disconnect');
    assert.equal(discRes.status, 200);
    assert.equal(revokedTokens.length, 1);

    const userAfterDisc = await User.findOne({ email: 'alex@studio.dev' })
      .select('+gmailAuth')
      .lean();
    assert.equal(userAfterDisc.gmailAuth.encryptedAccessToken, null);
    assert.equal(userAfterDisc.gmailAuth.encryptedRefreshToken, null);
    assert.equal(userAfterDisc.gmailAuth.email, null);
  });

  it('sends only approved unsent questions to bound email thread, blocks double clicks, and preserves approval on 403 permission error', async () => {
    const sentEmails = [];
    let sendBehavior = 'permission_denied';

    setGmailClientFactory({
      createOAuthClient: () => ({
        generateAuthUrl: ({ state }) =>
          `https://accounts.google.com/o/oauth2/v2/auth?state=${encodeURIComponent(state)}`,
        getToken: async () => ({
          tokens: {
            access_token: 'tok-a',
            refresh_token: 'tok-r',
            expiry_date: Date.now() + 3600 * 1000,
          },
        }),
        setCredentials: () => {},
        revokeToken: async () => {},
        on: () => {},
      }),
      createGmailApi: () => ({
        users: {
          getProfile: async () => ({ data: { emailAddress: 'dev@studio.dev' } }),
          threads: {
            list: async () => ({ data: { threads: [{ id: 't-1' }] } }),
            get: async () => ({
              data: {
                id: 't-1',
                snippet: 'App details',
                messages: [
                  {
                    id: 'gm-1',
                    payload: {
                      mimeType: 'text/plain',
                      headers: [
                        { name: 'Subject', value: 'App Project' },
                        { name: 'From', value: 'Client <client@co.com>' },
                        { name: 'Message-ID', value: '<c1@co.com>' },
                      ],
                      body: { data: Buffer.from('Need an app.').toString('base64url') },
                    },
                  },
                ],
              },
            }),
          },
          messages: {
            send: async ({ requestBody }) => {
              if (sendBehavior === 'permission_denied') {
                const err = new Error('Request had insufficient authentication scopes');
                err.code = 403;
                throw err;
              }
              if (sendBehavior === 'slow') {
                await new Promise((r) => setTimeout(r, 80));
              }
              sentEmails.push(requestBody);
              return { data: { id: `m-${sentEmails.length}` } };
            },
          },
        },
      }),
    });

    setAiFetch(async (_url, init) => {
      const parsed = JSON.parse(init.body);
      const base = mockAiResponse(parsed.messages[0]?.id);
      base.questions = [
        { id: 'q-a', slot: 'features', text: 'Core feature Q?', reason: 'Scope', impact: 95 },
        { id: 'q-b', slot: 'budget', text: 'Budget Q?', reason: 'Cost', impact: 85 },
      ];
      return new Response(JSON.stringify(base), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });

    const owner = await registerAgent('dev@studio.dev');
    const projRes = await owner.post('/api/projects').send({
      title: 'Gmail Send Check',
      clientName: 'Client Co',
      channel: 'gmail',
      aiConsent: true,
    });
    const projectId = projRes.body.project.id;

    // Connect OAuth + select thread + analyze
    const urlRes = await owner.get(`/api/connectors/gmail/auth-url?projectId=${projectId}`);
    await owner.get(`/api/connectors/gmail/callback?code=c&state=${encodeURIComponent(urlRes.body.state)}`);
    await owner.post(`/api/projects/${projectId}/connectors/gmail/select-thread`).send({ threadId: 't-1' });
    await owner.post(`/api/projects/${projectId}/messages`).send({ sender: 'client', text: 'Need a restaurant website.' });

    // Approve q-a only
    await owner.patch(`/api/projects/${projectId}/questions`).send({ action: 'approve', questionIds: ['q-a'] });

    // Failure due to missing permission keeps approval intact
    const permFail = await owner
      .post(`/api/projects/${projectId}/connectors/gmail/send`)
      .send({ type: 'questions', confirmRecipient: 'client@co.com' });
    assert.equal(permFail.status, 403);
    assert.equal(permFail.body.error.code, 'GMAIL_PERMISSION_DENIED');
    assert.match(permFail.body.error.message, /permission/i);

    const afterFail = await owner.get(`/api/projects/${projectId}`);
    assert.equal(afterFail.body.project.pendingQuestions[0].approved, true);
    assert.equal(afterFail.body.project.pendingQuestions[0].status, 'approved');
    assert.equal(sentEmails.length, 0);

    // Concurrent double-click sends once & only to bound client email inside thread t-1
    sendBehavior = 'slow';
    const [s1, s2] = await Promise.all([
      owner.post(`/api/projects/${projectId}/connectors/gmail/send`).send({ type: 'questions', confirmRecipient: 'client@co.com' }),
      owner.post(`/api/projects/${projectId}/connectors/gmail/send`).send({ type: 'questions', confirmRecipient: 'client@co.com' }),
    ]);
    assert.deepEqual([s1.status, s2.status].sort((a, b) => a - b), [200, 409]);
    assert.equal(sentEmails.length, 1);
    assert.equal(sentEmails[0].threadId, 't-1');

    const decodedEmail = Buffer.from(sentEmails[0].raw, 'base64url').toString('utf8');
    assert.match(decodedEmail, /To: client@co\.com/i);
    assert.match(decodedEmail, /1\. Core feature Q\?/);
    assert.doesNotMatch(decodedEmail, /Budget Q\?/);

    const finalProj = await owner.get(`/api/projects/${projectId}`);
    assert.equal(finalProj.body.project.pendingQuestions[0].status, 'sent');
    assert.equal(finalProj.body.project.pendingQuestions[0].sentChannel, 'gmail');
    assert.equal(finalProj.body.project.pendingQuestions[0].sentRecipient, 'client@co.com');
    assert.equal(finalProj.body.project.pendingQuestions[1].status, 'pending');
  });
});
