import { after, afterEach, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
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
let setGmailClientFactory;
let resetGmailClientFactory;
let Project;
let Requirement;
let Message;

/**
 * Decode PDFKit's compressed Type0 ToUnicode CMaps and page content streams
 * so tests can verify exact Unicode text (INR rupee sign, Devanagari, English),
 * font embedding, page count, and absence of blank/footer-only pages.
 */
function inspectPdfBuffer(buf) {
  const lat = buf.toString('latin1');
  const objects = new Map();
  const objRe = /(\d+)\s+0\s+obj\b([\s\S]*?)endobj/g;
  let m;
  while ((m = objRe.exec(lat)) !== null) {
    const id = m[1];
    const body = m[2];
    const sm = body.match(/stream\r?\n([\s\S]*?)\r?\nendstream/);
    let streamText = null;
    if (sm) {
      const raw = Buffer.from(sm[1], 'latin1');
      if (/\/FlateDecode/.test(body)) {
        try {
          streamText = zlib.inflateSync(raw).toString('utf8');
        } catch {
          streamText = zlib.inflateSync(raw).toString('latin1');
        }
      } else {
        streamText = raw.toString('utf8');
      }
    }
    objects.set(id, { id, body, streamText });
  }

  function parseToUnicodeMap(cmapText) {
    const map = new Map();
    if (!cmapText) return map;
    const bfcharRe = /beginbfchar([\s\S]*?)endbfchar/g;
    let block;
    while ((block = bfcharRe.exec(cmapText)) !== null) {
      const pairRe = /<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>/g;
      let pair;
      while ((pair = pairRe.exec(block[1])) !== null) {
        const src = pair[1].toUpperCase();
        const dstHex = pair[2];
        let unicode = '';
        for (let i = 0; i + 3 < dstHex.length; i += 4) {
          unicode += String.fromCharCode(parseInt(dstHex.slice(i, i + 4), 16));
        }
        map.set(src, unicode);
      }
    }
    const bfrangeRe = /beginbfrange([\s\S]*?)endbfrange/g;
    while ((block = bfrangeRe.exec(cmapText)) !== null) {
      const arrRe = /<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>\s*\[([\s\S]*?)\]/g;
      let rng;
      while ((rng = arrRe.exec(block[1])) !== null) {
        const start = parseInt(rng[1], 16);
        const width = rng[1].length;
        const targets = Array.from(rng[3].matchAll(/<([0-9a-fA-F\s]+)>/g)).map((t) =>
          t[1].replace(/\s+/g, '')
        );
        for (let idx = 0; idx < targets.length; idx += 1) {
          const dstHex = targets[idx];
          let unicode = '';
          for (let i = 0; i + 3 < dstHex.length; i += 4) {
            unicode += String.fromCharCode(parseInt(dstHex.slice(i, i + 4), 16));
          }
          map.set(
            (start + idx).toString(16).toUpperCase().padStart(width, '0'),
            unicode
          );
        }
      }
      const scalarOnly = block[1].replace(/<[^>]+>\s*<[^>]+>\s*\[[\s\S]*?\]/g, '');
      const rangeRe = /<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>/g;
      while ((rng = rangeRe.exec(scalarOnly)) !== null) {
        const start = parseInt(rng[1], 16);
        const end = parseInt(rng[2], 16);
        let dst = parseInt(rng[3], 16);
        const width = rng[1].length;
        for (let code = start; code <= end; code += 1) {
          map.set(
            code.toString(16).toUpperCase().padStart(width, '0'),
            String.fromCharCode(dst)
          );
          dst += 1;
        }
      }
    }
    return map;
  }

  const fontCmaps = new Map();
  const baseFonts = new Set();
  for (const [id, obj] of objects.entries()) {
    const bf = obj.body.match(/\/BaseFont\s+\/([^\s/\]]+)/);
    if (bf) baseFonts.add(bf[1]);
    const tu = obj.body.match(/\/ToUnicode\s+(\d+)\s+0\s+R/);
    if (tu && objects.has(tu[1])) {
      fontCmaps.set(id, parseToUnicodeMap(objects.get(tu[1]).streamText));
    }
  }

  function resolveRefDict(rawDictText) {
    const map = {};
    const pairRe = /\/([A-Za-z0-9]+)\s+(\d+)\s+0\s+R/g;
    let pm;
    while ((pm = pairRe.exec(rawDictText)) !== null) {
      map[pm[1]] = pm[2];
    }
    return map;
  }

  const pages = [];
  for (const obj of objects.values()) {
    if (!/\/Type\s+\/Page\b(?!s)/.test(obj.body)) continue;
    const resRef = obj.body.match(/\/Resources\s+(\d+)\s+0\s+R/);
    const resBody = resRef && objects.has(resRef[1]) ? objects.get(resRef[1]).body : obj.body;
    const fontBlock = resBody.match(/\/Font\s*<<([\s\S]*?)>>/);
    const pageFontToObj = fontBlock ? resolveRefDict(fontBlock[1]) : {};

    const contentIds = [];
    const arrMatch = obj.body.match(/\/Contents\s*\[([\s\S]*?)\]/);
    if (arrMatch) {
      const refRe = /(\d+)\s+0\s+R/g;
      let rm;
      while ((rm = refRe.exec(arrMatch[1])) !== null) contentIds.push(rm[1]);
    } else {
      const singleMatch = obj.body.match(/\/Contents\s+(\d+)\s+0\s+R/);
      if (singleMatch) contentIds.push(singleMatch[1]);
    }

    const fullContent = contentIds
      .map((cid) => objects.get(cid)?.streamText || '')
      .join('\n');

    let extracted = '';
    const opRe = /\/([A-Za-z0-9]+)\s+[0-9.]+\s+Tf|\[([^\]]+)\]\s*TJ|<([0-9a-fA-F]+)>\s*Tj|\(([^)]*)\)\s*Tj/g;
    let currentFontAlias = null;
    let op;
    while ((op = opRe.exec(fullContent)) !== null) {
      if (op[1]) {
        currentFontAlias = op[1];
      } else if (op[2] || op[3]) {
        const fontObjId = pageFontToObj[currentFontAlias];
        const cmap = fontCmaps.get(fontObjId);
        const chunks = op[2]
          ? Array.from(op[2].matchAll(/<([0-9a-fA-F]+)>/g)).map((x) => x[1])
          : [op[3]];
        for (const hex of chunks) {
          for (let i = 0; i + 3 < hex.length; i += 4) {
            const key = hex.slice(i, i + 4).toUpperCase();
            extracted += cmap?.get(key) ?? '';
          }
        }
        extracted += ' ';
      } else if (op[4]) {
        extracted += op[4] + ' ';
      }
    }

    const normalized = extracted.replace(/\s+/g, ' ').trim();
    const withoutFooter = normalized
      .replace(/BriefReady\s+—.*?Page\s+\d+\s+of\s+\d+/gi, '')
      .trim();

    pages.push({
      pageNumber: pages.length + 1,
      streamBytes: fullContent.length,
      text: normalized,
      bodyText: withoutFooter,
    });
  }

  return {
    pageCount: pages.length,
    fonts: Array.from(baseFonts),
    pages,
    fullText: pages.map((p) => p.text).join('\n'),
  };
}

function buildMockDevPackResponse(body) {
  const { batch, projectName, confirmedRequirements = [], suggestedRequirements = [], exclusions = [], palettes = [], constraints = {}, storyRefs = [] } = body;
  if (batch === 'product_and_flows') {
    const stories = confirmedRequirements.slice(0, 8).map((r, i) => ({
      id: `US-${i + 1}`,
      story: `As a user of ${projectName}, I want ${r.label.toLowerCase()} (${r.value}).`,
      priority: 'must',
      requirementKey: r.key,
      clientQuote: r.quote || '',
      acceptanceCriteria: [
        {
          given: `${r.label} screen is opened`,
          when: `user exercises ${r.value}`,
          then: `${r.label} completes accurately without error`,
        },
      ],
    }));
    return {
      batch,
      productAndFlows: {
        includedSections: [
          'user_stories',
          'priorities',
          'user_flows',
          'screens',
          'business_rules',
          'data_model',
          'api_endpoints',
          'tech_stack',
          'non_functional',
          'design_guide',
          'build_plan',
          'test_checklist',
          'risks_and_open',
          'traceability',
        ],
        userStories: stories,
        priorities: {
          must: confirmedRequirements.map((r) => `${r.label}: ${r.value}`),
          should: [],
          optional: suggestedRequirements.map((s) => `[Suggested] ${s.label}: ${s.value}`),
        },
        userFlows: [
          {
            name: `Primary ${projectName} workflow`,
            trigger: 'User opens entry page',
            steps: ['Select option', 'Fill validated details', 'Confirm submission'],
            errorsAndEdgeCases: ['Duplicate submission rejected with clear error message.'],
          },
        ],
        screens: [
          {
            name: 'Home',
            purpose: 'Entry overview and navigation',
            content: ['Headline', 'Primary CTA'],
            actions: ['Navigate to workflow'],
            emptyState: 'Default copy shown',
            errorState: 'Retry prompt',
          },
        ],
        businessRules: [
          ...exclusions.map((ex) => ({
            rule: `Excluded: ${ex.label}`,
            validation: 'Omit feature from build',
            requirementKey: ex.key,
            clientQuote: ex.quote || '',
          })),
        ],
      },
      meta: { mode: 'mock', cached: false, durationMs: 3 },
    };
  }
  if (batch === 'architecture_and_design') {
    return {
      batch,
      architectureAndDesign: {
        dataModel: [
          {
            entity: 'PrimaryRecord',
            purpose: 'Persist validated user submissions',
            fields: ['id', 'status', 'createdAt'],
            relationships: ['Standalone or linked to catalog item'],
          },
        ],
        apiEndpoints: [
          {
            method: 'POST',
            path: '/api/records',
            purpose: 'Create validated submission',
            auth: 'Public rate-limited',
            requestSummary: 'Payload JSON',
            responseSummary: '201 Created',
          },
        ],
        techStack: [
          {
            layer: 'Frontend',
            choice: '[Suggested] React + Tailwind',
            reason: 'Fast responsive UI delivery.',
          },
        ],
        nonFunctional: {
          security: ['HTTPS and strict server-side input validation'],
          privacy: ['Store minimal contact info only'],
          performance: ['Fast mobile rendering'],
          accessibility: ['WCAG AA contrast and keyboard labels'],
          devices: constraints.platforms || ['Mobile and desktop'],
        },
        designGuide: {
          mood: 'Clean trustworthy layout',
          fonts: ['Noto Sans'],
          colors: palettes.flatMap((p) =>
            (p.hexCodes || []).map((hex, idx) => ({
              role: idx === 0 ? 'Primary' : 'Accent',
              name: p.colorNames?.[idx] || hex,
              hex,
            }))
          ),
          notes: ['Use confirmed hex swatches only'],
        },
      },
      meta: { mode: 'mock', cached: false, durationMs: 3 },
    };
  }
  return {
    batch,
    deliveryAndTraceability: {
      buildPlan: {
        totalEffortWeeks: '2-3 weeks',
        deadlineNote: constraints.deadlineText
          ? `Scheduled up to ${constraints.deadlineText}`
          : 'Relative phases (calendar dates unconfirmed)',
        feasibilityWarning: constraints.feasibilityWarning || '',
        phases: [
          {
            phase: 'Phase 1: Core Build',
            goal: 'Deliver confirmed requirements and business rules',
            effortDays: '8 days',
            targetWindow: constraints.deadlineText || 'Week 1-2',
            tasks: ['Implement UI, validation, and data persistence'],
          },
        ],
      },
      testChecklist: [
        {
          area: 'Core Workflow',
          scenario: 'Submit valid and conflicting inputs',
          expected: 'Valid accepted cleanly; invalid blocked clearly',
        },
      ],
      risksAndOpen: {
        risks: constraints.feasibilityWarning ? [constraints.feasibilityWarning] : ['Confirm final copy before QA'],
        assumptions: ['Client supplies logo and copy on time'],
        dependencies: ['Hosting credentials'],
        openQuestions: (body.openQuestions || []).map((q) => q.question),
      },
      traceability: confirmedRequirements.map((r, i) => ({
        requirementKey: r.key,
        requirementLabel: r.label,
        status: 'Client confirmed',
        clientQuote: r.quote || '',
        storyId: storyRefs[i]?.id || 'US-1',
        testSummary: `Verify ${r.label.toLowerCase()}`,
      })),
    },
    meta: { mode: 'mock', cached: false, durationMs: 3 },
  };
}

async function registerUser(email) {
  const agent = request.agent(app);
  const res = await agent.post('/api/auth/register').send({
    name: 'PM Tester',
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
  process.env.TELEGRAM_BOT_TOKEN = '123456:TEST_BOT_TOKEN';
  process.env.TELEGRAM_BOT_USERNAME = 'briefready_test_bot';

  ({ resetEnvCache } = await import('../configs/env.mjs'));
  resetEnvCache();
  ({ connectDB, disconnectDB } = await import('../configs/db.mjs'));
  await connectDB(process.env.MONGODB_URI);

  ({ Project } = await import('../models/Project.mjs'));
  ({ Requirement } = await import('../models/Requirement.mjs'));
  ({ Message } = await import('../models/Message.mjs'));
  ({ setAiFetch, resetAiFetch } = await import('../services/aiClientService.mjs'));
  ({ setTelegramTransport, resetTelegramTransport } = await import('../services/telegramService.mjs'));
  ({ setGmailClientFactory, resetGmailClientFactory } = await import('../services/gmailService.mjs'));

  const { createApp } = await import('../app.mjs');
  app = createApp();
});

after(async () => {
  resetAiFetch();
  resetTelegramTransport();
  resetGmailClientFactory();
  await disconnectDB();
  if (mongod) await mongod.stop();
});

beforeEach(async () => {
  resetAiFetch();
  resetTelegramTransport();
  resetGmailClientFactory();
  const collections = mongoose.connection.collections;
  for (const key of Object.keys(collections)) {
    await collections[key].deleteMany({});
  }
});

afterEach(() => {
  resetAiFetch();
  resetTelegramTransport();
  resetGmailClientFactory();
});

describe('Phase 1-5: Quote support, Suggestions exclusion, Out-of-date warning, Devanagari/INR PDF, Developer Pack retry/cache, Connector Client-only PDF', () => {
  it('enforces quote support, splits rules, strips Yes/No, hides suggestions from Part A, warns when version out of date, and renders Devanagari + INR with zero blanks', async () => {
    const agent = await registerUser('dental-qa@example.com');
    const createRes = await agent.post('/api/projects').send({
      title: 'SmileCare Dental Website',
      clientName: 'Dr. Kulkarni',
      channel: 'manual',
      aiConsent: true,
    });
    assert.equal(createRes.status, 201);
    const projectId = createRes.body.project.id;

    // Mock AI returning one unsupported quote item ("Contact page" quoted from "small dental clinic"),
    // one confirmed booking rule, one bare "Yes", one exclusion, INR budget, Marathi/Hindi text, palette, and one open question
    let turn = 0;
    setAiFetch(async (url, init) => {
      const payload = JSON.parse(init.body);
      if (url.endsWith('/developer-pack')) {
        return new Response(JSON.stringify(buildMockDevPackResponse(payload)), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      turn += 1;
      const msgs = payload.messages || [];
      const m1 = msgs[0];
      const m2 = msgs[1];

      if (!m2) {
        return new Response(
          JSON.stringify({
            understanding: {
              projectType: 'website',
              projectTypeLabel: 'Dental clinic website',
              industry: 'Healthcare',
              goal: 'Let patients learn about treatments and book slots online',
              targetUsers: 'Patients and reception desk',
              clientLanguage: 'en',
              understoodSummary: 'Dental clinic website with online booking.',
              neededDetails: [],
            },
            requirements: [
              {
                id: 'chk_booking',
                itemKey: 'chk_booking',
                group: 'features',
                slot: 'features',
                label: 'Appointment Booking',
                importance: 'must',
                answerType: 'text',
                value: 'Yes',
                status: 'confirmed',
                sources: [{ messageId: m1.id, quote: 'online appointment booking' }],
              },
              {
                id: 'chk_contact_page',
                itemKey: 'chk_contact_page',
                group: 'pages_or_screens',
                slot: 'pages',
                label: 'Contact page',
                importance: 'should',
                answerType: 'text',
                // Quote does NOT support "Contact page"!
                value: 'Clinic contact and map page',
                status: 'confirmed',
                sources: [{ messageId: m1.id, quote: 'I run a small dental clinic' }],
              },
              {
                id: 'chk_mobile',
                itemKey: 'chk_mobile',
                group: 'technical_and_platform',
                slot: 'constraints',
                label: 'Mobile responsive design',
                importance: 'should',
                answerType: 'text',
                // Quote "clean and trustworthy" does NOT confirm mobile design!
                value: 'Mobile friendly website layout',
                status: 'confirmed',
                sources: [{ messageId: m1.id, quote: 'clean and trustworthy' }],
              },
              {
                id: 'chk_payments',
                itemKey: 'chk_payments',
                group: 'integrations',
                slot: 'constraints',
                label: 'Online payments',
                importance: 'optional',
                answerType: 'choice',
                value: 'No',
                status: 'not_relevant',
                sources: [{ messageId: m1.id, quote: 'No online payments needed' }],
              },
              {
                id: 'chk_budget',
                itemKey: 'chk_budget',
                group: 'budget',
                slot: 'budget',
                label: 'Budget',
                importance: 'must',
                answerType: 'money',
                value: '₹30,000 to ₹40,000',
                status: 'confirmed',
                sources: [{ messageId: m1.id, quote: 'Budget is ₹30,000 to ₹40,000' }],
              },
              {
                id: 'chk_colours',
                itemKey: 'chk_colours',
                group: 'design',
                slot: 'design',
                label: 'Brand colours',
                importance: 'should',
                answerType: 'choice',
                value: 'Teal and blue (#0F766E, #2563EB)',
                status: 'confirmed',
                sources: [{ messageId: m1.id, quote: 'Teal and blue' }],
                palettes: [
                  { name: 'Clinic Teal', colorNames: ['Teal', 'Blue'], hexCodes: ['#0F766E', '#2563EB'] },
                ],
              },
              {
                id: 'chk_lang_note',
                itemKey: 'chk_lang_note',
                group: 'content_and_data',
                slot: 'content_ownership',
                label: 'Multilingual clinic intro',
                importance: 'should',
                answerType: 'text',
                value: 'आमचे क्लिनिक पुणे येथे आहे (स्वच्छ आणि विश्वासार्ह सेवा)',
                status: 'confirmed',
                sources: [{ messageId: m1.id, quote: 'मराठी माहिती: आमचे क्लिनिक पुणे येथे आहे' }],
              },
              {
                id: 'chk_slot_rule',
                itemKey: 'chk_slot_rule',
                group: 'user_flow',
                slot: 'core_flow',
                label: 'Double-booking prevention rule',
                importance: 'must',
                answerType: 'text',
                value: 'No two patients can book the same appointment slot.',
                status: 'confirmed',
                sources: [{ messageId: m1.id, quote: 'no two patients in one slot' }],
              },
              {
                id: 'chk_support',
                itemKey: 'chk_support',
                group: 'support_and_maintenance',
                slot: 'responsibilities',
                label: 'Post-launch support',
                importance: 'should',
                answerType: 'text',
                value: '',
                status: 'missing',
                sources: [],
              },
            ].map((r) => ({ needsReview: false, conflict: false, deferred: false, ...r })),
            conflicts: [],
            questions: [
              {
                id: 'q-support',
                targetItemId: 'chk_support',
                targetItemLabel: 'Post-launch support',
                group: 'support_and_maintenance',
                slot: 'responsibilities',
                text: 'Do you need post-launch maintenance and bug fixes?',
                whyItMatters: 'Clarifies ongoing ownership after go-live.',
                reason: 'Clarifies ongoing ownership after go-live.',
                impact: 80,
              },
            ],
            action: 'ask',
            meta: { mode: 'mock', cached: false, durationMs: 5 },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      // Reply turns answer support question cleanly -> no open questions remain
      return new Response(
        JSON.stringify({
          understanding: {
            projectType: 'website',
            projectTypeLabel: 'Dental clinic website',
            industry: 'Healthcare',
            goal: 'Let patients learn about treatments and book slots online',
            targetUsers: 'Patients and reception desk',
            clientLanguage: 'en',
            understoodSummary: 'Dental clinic website with online booking.',
            neededDetails: [],
          },
          requirements: [
            {
              id: 'chk_booking',
              itemKey: 'chk_booking',
              group: 'features',
              slot: 'features',
              label: 'Appointment Booking',
              importance: 'must',
              value: 'Online appointment booking enabled for patients',
              status: 'confirmed',
              sources: [{ messageId: m1.id, quote: 'online appointment booking' }],
            },
            {
              id: 'chk_support',
              itemKey: 'chk_support',
              group: 'support_and_maintenance',
              slot: 'responsibilities',
              label: 'Post-launch support',
              importance: 'should',
              value: '2 months of post-launch bug fixes and text updates',
              status: 'confirmed',
              answeredQuestion: {
                questionId: 'q-support',
                questionText: 'Do you need post-launch maintenance and bug fixes?',
                answerText: m2.text,
              },
              sources: [{ messageId: m2.id, quote: '2 months of post-launch support' }],
            },
          ].map((r) => ({ needsReview: false, conflict: false, deferred: false, ...r })),
          conflicts: [],
          questions: [],
          action: 'draft',
          meta: { mode: 'mock', cached: false, durationMs: 5 },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    });

    // Send first client message -> creates BriefVersion v1
    const msg1Res = await agent.post(`/api/projects/${projectId}/messages`).send({
      sender: 'client',
      text:
        'I run a small dental clinic and want a clean and trustworthy website with online appointment booking. ' +
        'No online payments needed. Please enforce no two patients in one slot. Teal and blue palette. ' +
        'Budget is ₹30,000 to ₹40,000. मराठी माहिती: आमचे क्लिनिक पुणे येथे आहे.',
    });
    assert.equal(msg1Res.status, 201);

    const reqs1 = await agent.get(`/api/projects/${projectId}/requirements`);
    const byKey1 = Object.fromEntries(reqs1.body.requirements.map((r) => [r.itemKey, r]));

    // Bug 1: Unsupported items downgraded to "suggested"
    assert.equal(byKey1.chk_contact_page.status, 'suggested');
    assert.equal(byKey1.chk_mobile.status, 'suggested');
    // Bug 2: No bare "Yes" / "No" values stored!
    assert.notEqual(byKey1.chk_booking.value.toLowerCase(), 'yes');
    assert.notEqual(byKey1.chk_payments.value.toLowerCase(), 'no');
    assert.ok(byKey1.chk_booking.value.length > 5);
    assert.ok(byKey1.chk_payments.value.length > 5);

    // Check Brief Part A excludes Suggested items ("Contact page", "Mobile responsive design")!
    const brief1 = await agent.get(`/api/projects/${projectId}/brief`);
    assert.equal(brief1.status, 200);
    const scopeLabels1 = brief1.body.brief.structured.includedScope.map((x) => x.label);
    assert.ok(!scopeLabels1.includes('Contact page'));
    assert.ok(!scopeLabels1.includes('Mobile responsive design'));
    assert.ok(brief1.body.brief.structured.notIncluded.some((x) => x.label === 'Online payments'));
    assert.equal(brief1.body.brief.openQuestions.length, 1);

    // Send reply answering support question -> creates BriefVersion v2
    const msg2Res = await agent.post(`/api/projects/${projectId}/messages`).send({
      sender: 'client',
      text: 'Yes, please include 2 months of post-launch support and bug fixes.',
    });
    assert.equal(msg2Res.status, 201);

    // Bug 4: Answered question must NEVER appear in openQuestions!
    const brief2 = await agent.get(`/api/projects/${projectId}/brief`);
    assert.equal(brief2.body.brief.openQuestions.length, 0);
    assert.ok(
      !brief2.body.brief.structured.openPoints.some((p) =>
        p.question.toLowerCase().includes('maintenance')
      )
    );

    // Edit one suggestion into confirmed scope and verify checklist update
    await agent
      .patch(`/api/projects/${projectId}/requirements/${byKey1.chk_contact_page.id}`)
      .send({ status: 'confirmed', value: 'Clinic contact and location map page' });
    await agent.delete(`/api/projects/${projectId}/requirements/${byKey1.chk_mobile.id}`);

    // Bug 5: Download v1 explicitly -> must show Out of date warning!
    const oldPdfRes = await agent
      .get(`/api/projects/${projectId}/brief/pdf?version=1&part=client`)
      .buffer(true)
      .parse((res, cb) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      });
    assert.equal(oldPdfRes.status, 200);
    const oldPdfParsed = inspectPdfBuffer(oldPdfRes.body);
    assert.ok(oldPdfParsed.pageCount >= 2);
    assert.ok(/out of date/i.test(oldPdfParsed.fullText));

    // Download latest Client Brief -> embeds NotoSans & NotoSansDevanagari, renders ₹ and Marathi, zero blanks!
    const clientPdfRes = await agent
      .get(`/api/projects/${projectId}/brief/pdf?part=client`)
      .buffer(true)
      .parse((res, cb) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      });
    assert.equal(clientPdfRes.status, 200);
    const clientParsed = inspectPdfBuffer(clientPdfRes.body);
    assert.ok(clientParsed.pageCount >= 2);
    assert.ok(clientParsed.fonts.some((f) => f.includes('NotoSans-')));
    assert.ok(clientParsed.fonts.some((f) => f.includes('NotoSansDevanagari')));
    assert.ok(clientParsed.fullText.includes('₹30,000'));
    assert.ok(clientParsed.fullText.includes('पुणे'));
    assert.ok(!clientParsed.fullText.includes('PART B — DEVELOPER PACK'));
    assert.ok(!clientParsed.fullText.includes('Mobile responsive design'));
    // Every page must contain real body content (never blank or footer-only!)
    for (const page of clientParsed.pages) {
      assert.ok(page.bodyText.length > 35, `Page ${page.pageNumber} had too little body text`);
    }

    // Generate Developer Pack -> Full PDF contains Part A AND Part B
    const genRes = await agent
      .post(`/api/projects/${projectId}/brief/developer-pack/generate`)
      .send({});
    assert.equal(genRes.status, 200);
    assert.equal(genRes.body.developerPack.status, 'completed');

    // Second call uses cache immediately
    const genCached = await agent
      .post(`/api/projects/${projectId}/brief/developer-pack/generate`)
      .send({});
    assert.equal(genCached.status, 200);
    assert.equal(genCached.body.cached, true);

    const fullPdfRes = await agent
      .get(`/api/projects/${projectId}/brief/pdf?part=full`)
      .buffer(true)
      .parse((res, cb) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      });
    assert.equal(fullPdfRes.status, 200);
    const fullParsed = inspectPdfBuffer(fullPdfRes.body);
    assert.ok(fullParsed.fullText.includes('PART B'));
    assert.ok(fullParsed.fullText.includes('Traceability'));
    for (const page of fullParsed.pages) {
      assert.ok(page.bodyText.length > 35, `Full PDF page ${page.pageNumber} appeared blank/footer-only`);
    }
  });

  it('preserves finished Developer Pack batches when one batch fails and allows retry, and keeps Telegram connector strictly Client Brief only', async () => {
    const agent = await registerUser('food-retry@example.com');
    const createRes = await agent.post('/api/projects').send({
      title: 'SwiftMeal Food Delivery App',
      clientName: 'Rohan',
      channel: 'telegram',
      aiConsent: true,
    });
    const projectId = createRes.body.project.id;

    // Seed long requirements & missing fields directly on project so we test very long text wrapping & missing data too
    const projDoc = await Project.findById(projectId);
    projDoc.channelLinks.telegramChatId = '777888';
    projDoc.projectUnderstanding = {
      projectType: 'mobile_app',
      goal: 'Food ordering and live courier tracking on Android and iOS',
      targetUsers: 'Hungry customers and local restaurants',
      understoodSummary: 'Mobile food delivery application.',
    };
    await projDoc.save();

    const longDetail = 'A'.repeat(240) + ' — ' + 'क्रमाने सर्व रेस्टॉरंट मेनू, कार्ट, यूपीआय पेमेंट आणि थेट ऑर्डर ट्रॅकिंग सुविधा असावी. '.repeat(10);
    await Requirement.insertMany([
      {
        project: projectId,
        itemKey: 'app_ordering',
        group: 'features',
        slot: 'features',
        label: 'Mobile food ordering & tracking',
        importance: 'must',
        value: longDetail,
        status: 'confirmed',
      },
      {
        project: projectId,
        itemKey: 'app_budget',
        group: 'budget',
        slot: 'budget',
        label: 'Budget',
        importance: 'must',
        value: '₹25,000 fixed ceiling',
        status: 'confirmed',
      },
      {
        project: projectId,
        itemKey: 'app_deadline',
        group: 'deadline',
        slot: 'deadline',
        label: 'Go-live target',
        importance: 'must',
        value: '5 days rush launch',
        status: 'confirmed',
      },
      {
        project: projectId,
        itemKey: 'app_suggested_ai',
        group: 'features',
        slot: 'features',
        label: 'AI voice dish recommender',
        importance: 'optional',
        value: 'Optional voice food ordering assistant',
        status: 'suggested',
      },
    ]);

    // Simulate Batch 2 failing once (rate limit), then succeeding on Retry
    let failBatch2Once = true;
    let calls = [];
    setAiFetch(async (url, init) => {
      const payload = JSON.parse(init.body);
      if (url.endsWith('/developer-pack')) {
        calls.push(payload.batch);
        if (payload.batch === 'architecture_and_design' && failBatch2Once) {
          failBatch2Once = false;
          return new Response(
            JSON.stringify({
              error: { code: 'AI_RATE_LIMIT', message: 'Groq rate limit hit temporarily' },
            }),
            { status: 429, headers: { 'Content-Type': 'application/json' } }
          );
        }
        return new Response(JSON.stringify(buildMockDevPackResponse(payload)), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ error: { code: 'UNUSED' } }), { status: 400 });
    });

    // First full generate attempt fails at Batch 2
    const firstGen = await agent
      .post(`/api/projects/${projectId}/brief/developer-pack/generate`)
      .send({});
    assert.equal(firstGen.status, 429);

    // Finished Batch 1 MUST be persisted & failedBatch recorded!
    const partialState = await agent.get(`/api/projects/${projectId}/brief/developer-pack`);
    assert.equal(partialState.status, 200);
    assert.equal(partialState.body.developerPack.status, 'partial');
    assert.equal(partialState.body.developerPack.failedBatch, 'architecture_and_design');
    assert.equal(partialState.body.developerPack.batches.product_and_flows, 'completed');
    assert.ok(partialState.body.developerPack.data.userStories.length >= 1);

    // Retry resumes WITHOUT re-running completed Batch 1!
    calls = [];
    const retryGen = await agent
      .post(`/api/projects/${projectId}/brief/developer-pack/generate`)
      .send({});
    assert.equal(retryGen.status, 200);
    assert.deepEqual(calls, ['architecture_and_design', 'delivery_and_traceability']);
    assert.equal(retryGen.body.developerPack.status, 'completed');

    // Full PDF wraps very long Marathi + ASCII text, shows feasibility warning, zero blanks!
    const fullPdf = await agent
      .get(`/api/projects/${projectId}/brief/pdf?part=full`)
      .buffer(true)
      .parse((res, cb) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      });
    assert.equal(fullPdf.status, 200);
    const parsedFull = inspectPdfBuffer(fullPdf.body);
    assert.ok(parsedFull.pageCount >= 3);
    assert.ok(parsedFull.fullText.includes('₹25,000'));
    assert.ok(/tight|small|budget|timeline|warning|feasibility/i.test(parsedFull.fullText));
    for (const p of parsedFull.pages) {
      assert.ok(p.bodyText.length > 35, `Page ${p.pageNumber} had no real body content`);
    }

    // Telegram send attaches ONLY Part A Client Brief (NEVER Part B Developer Pack, NEVER unconfirmed suggestions!)
    let sentPdfBuffer = null;
    setTelegramTransport({
      sendMessage: async () => ({ message_id: 1 }),
      sendDocument: async (_chatId, doc) => {
        sentPdfBuffer = doc.source;
        return { message_id: 2 };
      },
    });
    const sendRes = await agent
      .post(`/api/projects/${projectId}/connectors/telegram/send`)
      .send({ type: 'brief_pdf', confirmRecipient: '777888', version: 1 });
    assert.equal(sendRes.status, 200);
    assert.ok(Buffer.isBuffer(sentPdfBuffer));

    const tgPdf = inspectPdfBuffer(sentPdfBuffer);
    assert.ok(tgPdf.fullText.includes('SwiftMeal Food Delivery App'));
    assert.ok(!tgPdf.fullText.includes('PART B'));
    assert.ok(!tgPdf.fullText.includes('AI voice dish recommender'));
  });
});
