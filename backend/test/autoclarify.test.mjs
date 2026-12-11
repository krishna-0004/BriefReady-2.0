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
let pollDueAutoClarifyProjects;
let Project;
let BriefVersion;
let Approval;
let Message;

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

function encodeBase64Url(str) {
  return Buffer.from(str, 'utf8').toString('base64url');
}

function makeGmailMessage({
  id,
  from = 'Sam Client <client@acme.com>',
  subject = 'New App Project',
  text = '',
  labelIds = ['INBOX'],
  extraHeaders = [],
  internalDate = Date.now(),
}) {
  return {
    id,
    labelIds,
    internalDate: String(internalDate),
    payload: {
      mimeType: 'text/plain',
      headers: [
        { name: 'Subject', value: subject },
        { name: 'From', value: from },
        { name: 'Message-ID', value: `<${id}@acme.com>` },
        ...extraHeaders,
      ],
      body: { data: encodeBase64Url(text) },
    },
  };
}

function buildAiResponse({
  messages = [],
  overrides = {},
  conflicts = [],
  questions = [],
  action = 'ask',
  understanding = null,
  signals = null,
}) {
  const clientMsgs = messages.filter((m) => m.sender === 'client');
  const firstClient = clientMsgs[0];

  const requirements = SLOTS.map((slot) => {
    const ov = overrides[slot];
    if (ov) {
      const msg =
        clientMsgs.find((m) => ov.quote && m.text.includes(ov.quote)) ||
        clientMsgs[clientMsgs.length - 1] ||
        firstClient;
      const quoteText = ov.quote && msg?.text.includes(ov.quote) ? ov.quote : '';
      return {
        id: `req-${slot}`,
        slot,
        label: slot.replace(/_/g, ' '),
        value: ov.value ?? quoteText,
        status: ov.status ?? 'confirmed',
        sources:
          msg && quoteText ? [{ messageId: msg.id, quote: quoteText }] : [],
        needsReview: Boolean(ov.needsReview),
        conflict: Boolean(ov.conflict),
        deferred: Boolean(ov.deferred),
      };
    }
    return {
      id: `req-${slot}`,
      slot,
      label: slot.replace(/_/g, ' '),
      value: '',
      status: 'missing',
      sources: [],
      needsReview: false,
      conflict: false,
      deferred: false,
    };
  });

  return {
    requirements,
    conflicts,
    questions,
    action,
    understanding: understanding || {
      projectType: 'Internal team tool',
      goal: 'Help team manage client onboarding',
      targetUsers: 'Operations staff',
      clientLanguage: 'en',
      understoodSummary: 'You want an internal web tool for team onboarding.',
      neededDetails: [
        {
          key: 'features',
          slot: 'features',
          label: 'Core features',
          status: requirements.find((r) => r.slot === 'features')?.status || 'missing',
          needed: true,
        },
        {
          key: 'pages',
          slot: 'pages',
          label: 'Pages',
          status: 'not_relevant',
          needed: false,
        },
      ],
    },
    signals: signals || {
      hasClientQuestionToUs: false,
      hasPriceOrLegalNegotiation: false,
      hasStopRequest: false,
    },
    meta: { mode: 'mock', cached: false, durationMs: 4 },
  };
}

async function setupConnectedProject(ownerEmail = 'dev@studio.test') {
  const owner = request.agent(app);
  const reg = await owner.post('/api/auth/register').send({
    name: 'Dev User',
    email: ownerEmail,
    password: 'password123',
  });
  assert.equal(reg.status, 201);

  const projRes = await owner.post('/api/projects').send({
    title: 'Client Team Tool',
    clientName: 'Sam',
    channel: 'gmail',
    aiConsent: false,
  });
  assert.equal(projRes.status, 201);
  const project = projRes.body.project;

  // Complete Gmail OAuth against mock factory
  const authUrlRes = await owner.get(
    `/api/connectors/gmail/auth-url?projectId=${project.id}`
  );
  assert.equal(authUrlRes.status, 200);
  const parsed = new URL(authUrlRes.body.authUrl);
  const state = parsed.searchParams.get('state');
  const cb = await owner.get(
    `/api/connectors/gmail/callback?code=ok-code&state=${encodeURIComponent(state)}`
  );
  assert.equal(cb.status, 302);

  const sel = await owner
    .post(`/api/projects/${project.id}/connectors/gmail/select-thread`)
    .send({ threadId: 'thread-ac-1' });
  assert.equal(sel.status, 200);

  return { owner, projectId: project.id };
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
  process.env.GMAIL_CLIENT_ID = 'gmail-client-id';
  process.env.GMAIL_CLIENT_SECRET = 'gmail-client-secret';
  process.env.GMAIL_REDIRECT_URI = 'http://localhost:5000/api/connectors/gmail/callback';
  process.env.TOKEN_ENCRYPTION_KEY = TEST_ENC_KEY;

  ({ resetEnvCache } = await import('../configs/env.mjs'));
  resetEnvCache();

  ({ connectDB, disconnectDB } = await import('../configs/db.mjs'));
  await connectDB(process.env.MONGODB_URI);

  ({ Project } = await import('../models/Project.mjs'));
  ({ BriefVersion } = await import('../models/BriefVersion.mjs'));
  ({ Approval } = await import('../models/Approval.mjs'));
  ({ Message } = await import('../models/Message.mjs'));
  await Message.syncIndexes();

  ({ setAiFetch, resetAiFetch } = await import('../services/aiClientService.mjs'));
  ({ setGmailClientFactory, resetGmailClientFactory } = await import(
    '../services/gmailService.mjs'
  ));
  ({ pollDueAutoClarifyProjects } = await import('../services/autoClarifyService.mjs'));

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

describe('Gmail Auto Clarify workflow and safety', () => {
  it('stays off by default, enforces recipient & consent confirmation, sends 1 question per reply, ignores duplicates/own/auto-replies/strangers, survives restart, and supports Stop', async () => {
    const threadMessages = [
      makeGmailMessage({
        id: 'gm-1',
        text: 'We need an onboarding checklist tool for our operations team.',
        internalDate: Date.now() - 50000,
      }),
    ];
    const sentEmails = [];
    let aiCalls = 0;

    setGmailClientFactory({
      createOAuthClient: () => ({
        generateAuthUrl: ({ state }) =>
          `https://accounts.google.com/o/oauth2/v2/auth?state=${encodeURIComponent(state)}`,
        getToken: async () => ({
          tokens: { access_token: 'tok', refresh_token: 'ref', expiry_date: Date.now() + 3600000 },
        }),
        setCredentials: () => {},
        revokeToken: async () => {},
        on: () => {},
      }),
      createGmailApi: () => ({
        users: {
          getProfile: async () => ({ data: { emailAddress: 'dev@studio.test' } }),
          threads: {
            list: async () => ({ data: { threads: [{ id: 'thread-ac-1' }] } }),
            get: async ({ id }) => ({
              data: { id, snippet: 'New App', messages: [...threadMessages] },
            }),
          },
          messages: {
            send: async ({ requestBody }) => {
              sentEmails.push({
                raw: Buffer.from(requestBody.raw, 'base64url').toString('utf8'),
                threadId: requestBody.threadId,
              });
              const sentId = `gm-sent-${sentEmails.length}`;
              // Own sent message appears back in Gmail thread
              threadMessages.push(
                makeGmailMessage({
                  id: sentId,
                  from: 'dev@studio.test',
                  labelIds: ['SENT'],
                  text: 'Sent message echo',
                  internalDate: Date.now(),
                })
              );
              return { data: { id: sentId } };
            },
          },
        },
      }),
    });

    setAiFetch(async (_url, init) => {
      aiCalls += 1;
      const body = JSON.parse(init.body);
      const msgs = body.messages || [];
      const hasBudget = msgs.some((m) => m.text.includes('$4,000'));
      return new Response(
        JSON.stringify(
          buildAiResponse({
            messages: msgs,
            overrides: {
              features: {
                value: 'Onboarding checklist tool for operations team',
                status: 'confirmed',
                quote: 'onboarding checklist tool',
              },
              ...(hasBudget
                ? {
                    budget: {
                      value: '$4,000',
                      status: 'confirmed',
                      quote: '$4,000',
                    },
                  }
                : {}),
            },
            questions: hasBudget
              ? [
                  {
                    id: 'q-deadline',
                    slot: 'deadline',
                    targetDetailKey: 'deadline',
                    text: 'When would your team like to start using the onboarding tool?',
                    reason: 'Launch target',
                    impact: 80,
                  },
                ]
              : [
                  {
                    id: 'q-budget',
                    slot: 'budget',
                    targetDetailKey: 'budget',
                    text: 'What budget range do you have planned for this tool?',
                    reason: 'Cost planning',
                    impact: 85,
                  },
                ],
            action: 'ask',
          })
        ),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    });

    const { owner, projectId } = await setupConnectedProject();

    // Default off
    const projInit = await owner.get(`/api/projects/${projectId}`);
    assert.equal(projInit.body.project.autoClarify.enabled, false);
    assert.equal(projInit.body.project.autoClarify.status, 'idle');

    // Other user blocked
    const intruder = request.agent(app);
    await intruder.post('/api/auth/register').send({
      name: 'Intruder',
      email: 'intruder@studio.test',
      password: 'password123',
    });
    const blockedEnable = await intruder
      .post(`/api/projects/${projectId}/connectors/gmail/auto-clarify/enable`)
      .send({ confirmRecipient: 'client@acme.com', consentGranted: true });
    assert.equal(blockedEnable.status, 404);

    // Wrong recipient rejected
    const badRecip = await owner
      .post(`/api/projects/${projectId}/connectors/gmail/auto-clarify/enable`)
      .send({ confirmRecipient: 'wrong@acme.com', consentGranted: true });
    assert.equal(badRecip.status, 400);
    assert.equal(badRecip.body.error.code, 'RECIPIENT_MISMATCH');

    // Enable validly -> analyses existing message and sends Q1
    const enableRes = await owner
      .post(`/api/projects/${projectId}/connectors/gmail/auto-clarify/enable`)
      .send({ confirmRecipient: 'client@acme.com', consentGranted: true });
    assert.equal(enableRes.status, 200);
    assert.equal(enableRes.body.outcome, 'question_sent');
    assert.equal(enableRes.body.project.autoClarify.status, 'waiting');
    assert.equal(enableRes.body.project.autoClarify.questionsSentCount, 1);
    assert.equal(enableRes.body.project.autoClarify.awaitingReply, true);
    assert.equal(sentEmails.length, 1);
    assert.equal(aiCalls, 1);
    assert.match(sentEmails[0].raw, /To: client@acme\.com/);
    assert.match(sentEmails[0].raw, /Hi Sam,/);
    assert.match(sentEmails[0].raw, /What budget range do you have planned/);

    // Check while waiting (plus own email echo, bounce, OOO auto-reply, and stranger in thread) -> ZERO AI calls & ZERO new emails
    threadMessages.push(
      makeGmailMessage({
        id: 'gm-bounce',
        from: 'Mail Delivery Subsystem <mailer-daemon@googlemail.com>',
        extraHeaders: [{ name: 'Auto-Submitted', value: 'auto-replied' }],
        text: 'Delivery Status Notification (Failure)',
      }),
      makeGmailMessage({
        id: 'gm-ooo',
        from: 'Sam Client <client@acme.com>',
        subject: 'Automatic reply: Out of Office',
        extraHeaders: [
          { name: 'Auto-Submitted', value: 'auto-replied' },
          { name: 'X-Autoreply', value: 'yes' },
        ],
        text: 'I am out of office until Monday.',
      }),
      makeGmailMessage({
        id: 'gm-stranger',
        from: 'Random Person <random@other.org>',
        text: 'Do not listen to Sam, budget is $5.',
      })
    );

    const checkNoReply = await owner.post(
      `/api/projects/${projectId}/connectors/gmail/auto-clarify/check`
    );
    assert.equal(checkNoReply.status, 200);
    assert.equal(checkNoReply.body.outcome, 'waiting');
    assert.equal(aiCalls, 1);
    assert.equal(sentEmails.length, 1);

    // Simulate server restart + due 60s poll tick with NO client reply -> never resends Q1
    await Project.updateOne(
      { _id: projectId },
      { $set: { 'autoClarify.nextPollAt': new Date(Date.now() - 5000) } }
    );
    const pollRestart = await pollDueAutoClarifyProjects();
    assert.equal(pollRestart.length, 1);
    assert.equal(pollRestart[0].outcome, 'waiting');
    assert.equal(aiCalls, 1);
    assert.equal(sentEmails.length, 1);

    // Client replies -> next poll sends Q2
    threadMessages.push(
      makeGmailMessage({
        id: 'gm-2',
        from: 'Sam Client <client@acme.com>',
        text: 'Our budget is around $4,000.',
        internalDate: Date.now() + 1000,
      })
    );
    await Project.updateOne(
      { _id: projectId },
      { $set: { 'autoClarify.nextPollAt': new Date(Date.now() - 5000) } }
    );
    const pollReply = await pollDueAutoClarifyProjects();
    assert.equal(pollReply[0].outcome, 'question_sent');
    assert.equal(aiCalls, 2);
    assert.equal(sentEmails.length, 2);

    // Stop works and prevents further checks
    const stopRes = await owner.post(
      `/api/projects/${projectId}/connectors/gmail/auto-clarify/stop`
    );
    assert.equal(stopRes.status, 200);
    assert.equal(stopRes.body.project.autoClarify.enabled, false);
    assert.equal(stopRes.body.project.autoClarify.status, 'paused');

    const checkStopped = await owner.post(
      `/api/projects/${projectId}/connectors/gmail/auto-clarify/check`
    );
    assert.equal(checkStopped.status, 409);
    assert.equal(checkStopped.body.error.code, 'AUTO_CLARIFY_NOT_ACTIVE');

    // Re-enabling while still awaiting reply does NOT resend a second unanswered email
    const resumeRes = await owner
      .post(`/api/projects/${projectId}/connectors/gmail/auto-clarify/enable`)
      .send({ confirmRecipient: 'client@acme.com', consentGranted: true });
    assert.equal(resumeRes.status, 200);
    assert.equal(resumeRes.body.outcome, 'waiting');
    assert.equal(sentEmails.length, 2);
    assert.equal(aiCalls, 2);
  });

  it('enforces max 10 automatic questions per project', async () => {
    const threadMessages = [
      makeGmailMessage({
        id: 'gm-init',
        text: 'We need an app for tracking deliveries.',
      }),
    ];
    let sentCount = 0;

    setGmailClientFactory({
      createOAuthClient: () => ({
        generateAuthUrl: ({ state }) => `https://accounts.google.com/auth?state=${state}`,
        getToken: async () => ({
          tokens: { access_token: 'tok', refresh_token: 'ref', expiry_date: Date.now() + 3600000 },
        }),
        setCredentials: () => {},
        on: () => {},
      }),
      createGmailApi: () => ({
        users: {
          getProfile: async () => ({ data: { emailAddress: 'dev@studio.test' } }),
          threads: {
            list: async () => ({ data: { threads: [{ id: 'thread-ac-1' }] } }),
            get: async ({ id }) => ({
              data: { id, snippet: 'Deliveries App', messages: [...threadMessages] },
            }),
          },
          messages: {
            send: async () => {
              sentCount += 1;
              return { data: { id: `gm-out-${sentCount}` } };
            },
          },
        },
      }),
    });

    const distinctQuestions = [
      { slot: 'core_flow', text: 'How will drivers update arrival milestones on their routes?' },
      { slot: 'deliverables', text: 'What weekly summary reports should managers export?' },
      { slot: 'design', text: 'Will you supply custom branding colors and logo artwork?' },
      { slot: 'budget', text: 'What spending limit works for the initial release?' },
      { slot: 'deadline', text: 'When does operations hope to launch for active drivers?' },
      { slot: 'content_ownership', text: 'Who handles transferring existing spreadsheet records?' },
      { slot: 'constraints', text: 'Which external dispatch tools need synchronization?' },
      { slot: 'responsibilities', text: 'Who oversees server hosting and regular maintenance?' },
      { slot: 'acceptance', text: 'How will leadership sign off before company rollout?' },
      { slot: 'features', text: 'Which alert priority matters most on opening day?' },
      { slot: 'features', text: 'What supervisor permission controls belong in phase one?' },
    ];
    let qTurn = 0;
    setAiFetch(async (_url, init) => {
      qTurn += 1;
      const body = JSON.parse(init.body);
      const msgs = body.messages || [];
      const picked = distinctQuestions[(qTurn - 1) % distinctQuestions.length];
      return new Response(
        JSON.stringify(
          buildAiResponse({
            messages: msgs,
            overrides: {
              features: {
                value: 'Delivery tracker',
                status: 'unclear',
                quote: 'tracking deliveries',
              },
            },
            questions: [
              {
                id: `q-turn-${qTurn}`,
                slot: picked.slot,
                targetDetailKey: `detail_${qTurn}`,
                text: picked.text,
                reason: 'Clarify scope',
                impact: 80,
              },
            ],
            action: 'ask',
          })
        ),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    });

    const { owner, projectId } = await setupConnectedProject('limit@studio.test');
    const first = await owner
      .post(`/api/projects/${projectId}/connectors/gmail/auto-clarify/enable`)
      .send({ confirmRecipient: 'client@acme.com', consentGranted: true });
    assert.equal(first.status, 200);
    assert.equal(first.body.project.autoClarify.questionsSentCount, 1);

    // Clear unclear-count tracker between artificial distinct targets; send 9 more replies (total 10 sent)
    for (let i = 2; i <= 10; i += 1) {
      threadMessages.push(
        makeGmailMessage({
          id: `gm-reply-${i}`,
          text: `Here is detail ${i} for the app.`,
          internalDate: Date.now() + i * 1000,
        })
      );
      const res = await owner.post(
        `/api/projects/${projectId}/connectors/gmail/auto-clarify/check`
      );
      assert.equal(res.status, 200);
      assert.equal(res.body.outcome, 'question_sent');
      assert.equal(res.body.project.autoClarify.questionsSentCount, i);
    }
    assert.equal(sentCount, 10);

    // 11th reply still leaves items open -> MUST pause at MAX_QUESTIONS_REACHED without sending #11
    threadMessages.push(
      makeGmailMessage({
        id: 'gm-reply-11',
        text: 'One more note from our team.',
        internalDate: Date.now() + 12000,
      })
    );
    const res11 = await owner.post(
      `/api/projects/${projectId}/connectors/gmail/auto-clarify/check`
    );
    assert.equal(res11.status, 200);
    assert.equal(res11.body.outcome, 'paused');
    assert.equal(res11.body.pauseCode, 'MAX_QUESTIONS_REACHED');
    assert.equal(res11.body.project.autoClarify.enabled, false);
    assert.equal(sentCount, 10);
  });

  it('pauses safely on conflict, client question, price/legal talk, stop request, twice-unclear item, AI error, Gmail failure, and repeated validation failure', async () => {
    let scenario = 'conflict';
    let threadMessages = [];
    let shouldFailSend = false;
    let returnAiStatus = 200;
    let customAiHandler = null;
    let sentCount = 0;

    setGmailClientFactory({
      createOAuthClient: () => ({
        generateAuthUrl: ({ state }) => `https://accounts.google.com/auth?state=${state}`,
        getToken: async () => ({
          tokens: { access_token: 'tok', refresh_token: 'ref', expiry_date: Date.now() + 3600000 },
        }),
        setCredentials: () => {},
        on: () => {},
      }),
      createGmailApi: () => ({
        users: {
          getProfile: async () => ({ data: { emailAddress: 'dev@studio.test' } }),
          threads: {
            list: async () => ({ data: { threads: [{ id: 'thread-ac-1' }] } }),
            get: async ({ id }) => ({
              data: { id, snippet: 'Pause Test', messages: [...threadMessages] },
            }),
          },
          messages: {
            send: async () => {
              if (shouldFailSend) throw new Error('Gmail network down');
              sentCount += 1;
              return { data: { id: `gm-sent-${sentCount}` } };
            },
          },
        },
      }),
    });

    const installDefaultAi = () => {
      setAiFetch(async (_url, init) => {
        if (returnAiStatus !== 200) {
          return new Response(
            JSON.stringify({
              error: {
                code: returnAiStatus === 429 ? 'AI_RATE_LIMIT' : 'AI_UNAVAILABLE',
                message: 'AI rate limited',
              },
            }),
            {
              status: returnAiStatus,
              headers: { 'Content-Type': 'application/json' },
            }
          );
        }
        const body = JSON.parse(init.body);
        if (customAiHandler) {
          return new Response(JSON.stringify(customAiHandler(body)), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        const msgs = body.messages || [];
        return new Response(
          JSON.stringify(
            buildAiResponse({
              messages: msgs,
              overrides:
                scenario === 'conflict'
                  ? {
                      deadline: {
                        value: 'July 15 vs August 1',
                        status: 'unclear',
                        conflict: true,
                        quote: 'July 15',
                      },
                    }
                  : {
                      features: {
                        value: 'Client portal',
                        status: 'confirmed',
                        quote: 'client portal',
                      },
                    },
              conflicts:
                scenario === 'conflict'
                  ? [
                      {
                        slot: 'deadline',
                        values: [
                          { value: 'July 15', messageId: msgs[0]?.id, quote: 'July 15' },
                          {
                            value: 'August 1',
                            messageId: msgs[1]?.id || msgs[0]?.id,
                            quote: 'August 1',
                          },
                        ],
                      },
                    ]
                  : [],
              questions: [
                {
                  id: 'q-budget',
                  slot: 'budget',
                  targetDetailKey: 'budget',
                  text: 'What budget range do you have for the portal?',
                  reason: 'Budget clarity',
                  impact: 80,
                },
              ],
            })
          ),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      });
    };

    // 1) Conflict pause
    installDefaultAi();
    threadMessages = [
      makeGmailMessage({ id: 'c-1', text: 'Need a client portal by July 15. Change to August 1.' }),
    ];
    let ctx = await setupConnectedProject('pause1@studio.test');
    let res = await ctx.owner
      .post(`/api/projects/${ctx.projectId}/connectors/gmail/auto-clarify/enable`)
      .send({ confirmRecipient: 'client@acme.com', consentGranted: true });
    assert.equal(res.body.pauseCode, 'CONFLICT_DETECTED');
    assert.equal(res.body.project.autoClarify.enabled, false);

    // 2) Client question pause
    scenario = 'normal';
    threadMessages = [
      makeGmailMessage({ id: 'q-1', text: 'We want a client portal with login.' }),
    ];
    ctx = await setupConnectedProject('pause2@studio.test');
    await ctx.owner
      .post(`/api/projects/${ctx.projectId}/connectors/gmail/auto-clarify/enable`)
      .send({ confirmRecipient: 'client@acme.com', consentGranted: true });
    threadMessages.push(
      makeGmailMessage({
        id: 'q-2',
        text: 'Can you also support Stripe and PayPal billing?',
        internalDate: Date.now() + 2000,
      })
    );
    res = await ctx.owner.post(`/api/projects/${ctx.projectId}/connectors/gmail/auto-clarify/check`);
    assert.equal(res.body.pauseCode, 'CLIENT_QUESTION');

    // 3) Price/legal negotiation pause
    threadMessages = [makeGmailMessage({ id: 'p-1', text: 'Need a client portal.' })];
    ctx = await setupConnectedProject('pause3@studio.test');
    await ctx.owner
      .post(`/api/projects/${ctx.projectId}/connectors/gmail/auto-clarify/enable`)
      .send({ confirmRecipient: 'client@acme.com', consentGranted: true });
    threadMessages.push(
      makeGmailMessage({
        id: 'p-2',
        text: 'Before continuing, please sign our NDA and discount your hourly rate.',
        internalDate: Date.now() + 2000,
      })
    );
    res = await ctx.owner.post(`/api/projects/${ctx.projectId}/connectors/gmail/auto-clarify/check`);
    assert.equal(res.body.pauseCode, 'PRICE_OR_LEGAL');

    // 4) Stop request pause
    threadMessages = [makeGmailMessage({ id: 's-1', text: 'Need a client portal.' })];
    ctx = await setupConnectedProject('pause4@studio.test');
    await ctx.owner
      .post(`/api/projects/${ctx.projectId}/connectors/gmail/auto-clarify/enable`)
      .send({ confirmRecipient: 'client@acme.com', consentGranted: true });
    threadMessages.push(
      makeGmailMessage({
        id: 's-2',
        text: 'Please stop emailing me and call instead.',
        internalDate: Date.now() + 2000,
      })
    );
    res = await ctx.owner.post(`/api/projects/${ctx.projectId}/connectors/gmail/auto-clarify/check`);
    assert.equal(res.body.pauseCode, 'STOP_REQUESTED');

    // 5) Twice unclear on same target pauses on 2nd unclear reply
    customAiHandler = (body) => {
      const msgs = body.messages || [];
      const count = msgs.length;
      return buildAiResponse({
        messages: msgs,
        overrides: {
          features: { value: 'Client portal', status: 'confirmed', quote: 'client portal' },
          budget: {
            value: 'Not a huge budget',
            status: 'unclear',
            quote: msgs[msgs.length - 1]?.text.slice(0, 12) || 'client portal',
          },
        },
        questions: [
          {
            id: `q-budget-${count}`,
            slot: 'budget',
            targetDetailKey: 'budget',
            text:
              count === 1
                ? 'What budget range works best for your project?'
                : 'Could you pick an approximate band like under $2k or $2k-$5k?',
            reason: 'Budget clarity',
            impact: 85,
          },
        ],
      });
    };
    threadMessages = [makeGmailMessage({ id: 'u-1', text: 'We want a client portal.' })];
    ctx = await setupConnectedProject('pause5@studio.test');
    const uStart = await ctx.owner
      .post(`/api/projects/${ctx.projectId}/connectors/gmail/auto-clarify/enable`)
      .send({ confirmRecipient: 'client@acme.com', consentGranted: true });
    assert.equal(uStart.body.outcome, 'question_sent');

    threadMessages.push(
      makeGmailMessage({
        id: 'u-2',
        text: 'Budget is smallish maybe flexible.',
        internalDate: Date.now() + 2000,
      })
    );
    const uReply1 = await ctx.owner.post(
      `/api/projects/${ctx.projectId}/connectors/gmail/auto-clarify/check`
    );
    // 1st unclear reply triggers clarifying follow-up
    assert.equal(uReply1.body.outcome, 'question_sent');

    threadMessages.push(
      makeGmailMessage({
        id: 'u-3',
        text: 'Still flexible, hard to say right now.',
        internalDate: Date.now() + 4000,
      })
    );
    const uReply2 = await ctx.owner.post(
      `/api/projects/${ctx.projectId}/connectors/gmail/auto-clarify/check`
    );
    assert.equal(uReply2.body.outcome, 'paused');
    assert.equal(uReply2.body.pauseCode, 'TWICE_UNCLEAR');
    customAiHandler = null;

    // 6) AI rate limit error pauses safely
    returnAiStatus = 429;
    threadMessages = [makeGmailMessage({ id: 'ai-1', text: 'Need a client portal.' })];
    ctx = await setupConnectedProject('pause6@studio.test');
    res = await ctx.owner
      .post(`/api/projects/${ctx.projectId}/connectors/gmail/auto-clarify/enable`)
      .send({ confirmRecipient: 'client@acme.com', consentGranted: true });
    assert.equal(res.body.outcome, 'paused');
    assert.equal(res.body.pauseCode, 'AI_RATE_LIMIT');
    returnAiStatus = 200;

    // 7) Gmail send error pauses with no auto-retry & does not increment count
    shouldFailSend = true;
    threadMessages = [makeGmailMessage({ id: 'gs-1', text: 'Need a client portal.' })];
    ctx = await setupConnectedProject('pause7@studio.test');
    res = await ctx.owner
      .post(`/api/projects/${ctx.projectId}/connectors/gmail/auto-clarify/enable`)
      .send({ confirmRecipient: 'client@acme.com', consentGranted: true });
    assert.equal(res.body.outcome, 'paused');
    assert.equal(res.body.pauseCode, 'GMAIL_SEND_FAILED');
    assert.equal(res.body.project.autoClarify.questionsSentCount, 0);
    shouldFailSend = false;

    // 8) Invalid question triggers 1 regeneration; if regen also fails validation, pauses safely
    let regenAttempted = false;
    customAiHandler = (body) => {
      if (body.regenerateTarget) regenAttempted = true;
      return buildAiResponse({
        messages: body.messages,
        overrides: {
          features: { value: 'Client portal', status: 'confirmed', quote: 'client portal' },
        },
        questions: [
          {
            id: 'q-bad',
            slot: 'budget',
            targetDetailKey: 'budget',
            text: 'Could you explain your GraphQL schema architecture and REST API gateway OAuth requirements?',
            reason: 'Too technical',
            impact: 85,
          },
        ],
      });
    };
    threadMessages = [makeGmailMessage({ id: 'val-1', text: 'Need a client portal.' })];
    ctx = await setupConnectedProject('pause8@studio.test');
    res = await ctx.owner
      .post(`/api/projects/${ctx.projectId}/connectors/gmail/auto-clarify/enable`)
      .send({ confirmRecipient: 'client@acme.com', consentGranted: true });
    assert.equal(regenAttempted, true);
    assert.equal(res.body.outcome, 'paused');
    assert.equal(res.body.pauseCode, 'QUESTION_VALIDATION_FAILED');
  });

  it('completes when key items are confirmed/deferred, creates unapproved draft brief only, and notifies developer', async () => {
    const threadMessages = [
      makeGmailMessage({
        id: 'done-1',
        text: 'We want a client onboarding tool with templates and reminders.',
      }),
    ];

    setGmailClientFactory({
      createOAuthClient: () => ({
        generateAuthUrl: ({ state }) => `https://accounts.google.com/auth?state=${state}`,
        getToken: async () => ({
          tokens: { access_token: 'tok', refresh_token: 'ref', expiry_date: Date.now() + 3600000 },
        }),
        setCredentials: () => {},
        on: () => {},
      }),
      createGmailApi: () => ({
        users: {
          getProfile: async () => ({ data: { emailAddress: 'dev@studio.test' } }),
          threads: {
            list: async () => ({ data: { threads: [{ id: 'thread-ac-1' }] } }),
            get: async ({ id }) => ({
              data: { id, snippet: 'Onboarding App', messages: [...threadMessages] },
            }),
          },
          messages: {
            send: async () => ({ data: { id: 'gm-sent-complete-1' } }),
          },
        },
      }),
    });

    setAiFetch(async (_url, init) => {
      const body = JSON.parse(init.body);
      const msgs = body.messages || [];
      const hasAllDetails = msgs.some((m) => m.text.includes('September 1'));
      return new Response(
        JSON.stringify(
          buildAiResponse({
            messages: msgs,
            overrides: {
              features: {
                value: 'Onboarding templates and reminders',
                status: 'confirmed',
                quote: 'templates and reminders',
              },
              ...(hasAllDetails
                ? {
                    core_flow: {
                      value: 'Team assigns checklist templates',
                      status: 'confirmed',
                      quote: 'assigns checklist',
                    },
                    deliverables: {
                      value: 'Web dashboard',
                      status: 'confirmed',
                      quote: 'Web dashboard',
                    },
                    design: {
                      value: 'Clean minimal light UI',
                      status: 'confirmed',
                      quote: 'clean light',
                    },
                    budget: {
                      value: '$6,000',
                      status: 'confirmed',
                      quote: '$6,000',
                    },
                    deadline: {
                      value: 'September 1',
                      status: 'confirmed',
                      quote: 'September 1',
                    },
                    acceptance: {
                      value: 'Approved after internal pilot',
                      status: 'confirmed',
                      quote: 'internal pilot',
                    },
                  }
                : {}),
            },
            questions: hasAllDetails
              ? []
              : [
                  {
                    id: 'q-scope',
                    slot: 'core_flow',
                    targetDetailKey: 'core_flow',
                    text: 'How will your team assign checklists and verify completion?',
                    reason: 'Core flow',
                    impact: 90,
                  },
                ],
            action: hasAllDetails ? 'draft' : 'ask',
            understanding: hasAllDetails
              ? {
                  projectType: 'Internal team tool',
                  goal: 'Standardize client onboarding',
                  targetUsers: 'Operations staff',
                  clientLanguage: 'en',
                  understoodSummary: 'All core requirements are confirmed.',
                  neededDetails: [
                    { key: 'features', slot: 'features', label: 'Features', status: 'confirmed', needed: true },
                    { key: 'core_flow', slot: 'core_flow', label: 'Core flow', status: 'confirmed', needed: true },
                    { key: 'pages', slot: 'pages', label: 'Pages', status: 'not_relevant', needed: false },
                  ],
                }
              : undefined,
          })
        ),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    });

    const { owner, projectId } = await setupConnectedProject('complete@studio.test');
    const startRes = await owner
      .post(`/api/projects/${projectId}/connectors/gmail/auto-clarify/enable`)
      .send({ confirmRecipient: 'client@acme.com', consentGranted: true });
    assert.equal(startRes.body.outcome, 'question_sent');

    threadMessages.push(
      makeGmailMessage({
        id: 'done-2',
        text: 'Team assigns checklist items in a Web dashboard with a clean light look, $6,000 budget, ready by September 1, signed off after an internal pilot.',
        internalDate: Date.now() + 2000,
      })
    );
    const doneRes = await owner.post(
      `/api/projects/${projectId}/connectors/gmail/auto-clarify/check`
    );
    assert.equal(doneRes.status, 200);
    assert.equal(doneRes.body.outcome, 'complete');
    assert.equal(doneRes.body.project.autoClarify.enabled, false);
    assert.equal(doneRes.body.project.autoClarify.status, 'complete');
    assert.equal(doneRes.body.project.stage, 'approve');
    assert.ok(doneRes.body.project.autoClarify.developerNotification?.message);

    // Draft brief exists and is NOT approved
    const briefs = await BriefVersion.find({ project: projectId }).lean();
    assert.ok(briefs.length >= 1);
    const latest = briefs[briefs.length - 1];
    assert.equal(latest.approved, false);

    // Zero approvals were automatically created
    const approvals = await Approval.find({ project: projectId }).lean();
    assert.equal(approvals.length, 0);
  });
});
