/**
 * End-to-end Phase 3 flow against the real Python AI service in mock mode:
 * request -> analyze -> reply -> analyze -> brief -> approve -> PDF (saved in tmp/).
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import request from 'supertest';
import { MongoMemoryServer } from 'mongodb-memory-server';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..', '..');
const AI_DIR = path.join(ROOT_DIR, 'ai');
const TMP_DIR = path.join(ROOT_DIR, 'tmp');
const AI_PORT = 8011;
const AI_SECRET = 'e2e-shared-secret';

async function waitForAiHealth(baseUrl) {
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${baseUrl}/health`, {
        signal: AbortSignal.timeout(2000),
      });
      if (res.ok) return;
    } catch {
      // retry until listening
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error('AI service did not become healthy within 15s');
}

async function main() {
  const aiPython = path.join(AI_DIR, '.venv', 'Scripts', 'python.exe');
  const aiProcess = spawn(
    aiPython,
    ['-m', 'uvicorn', 'app.main:app', '--host', '127.0.0.1', '--port', String(AI_PORT)],
    {
      cwd: AI_DIR,
      env: {
        ...process.env,
        ENVIRONMENT: 'test',
        LLM_MODE: 'mock',
        AI_SHARED_SECRET: AI_SECRET,
      },
      stdio: 'ignore',
    }
  );

  let mongod;
  try {
    const aiUrl = `http://127.0.0.1:${AI_PORT}`;
    await waitForAiHealth(aiUrl);

    mongod = await MongoMemoryServer.create();
    process.env.NODE_ENV = 'test';
    process.env.PORT = '5000';
    process.env.MONGODB_URI = mongod.getUri();
    process.env.JWT_SECRET = 'e2e-jwt-secret-at-least-16-chars';
    process.env.JWT_EXPIRES_IN = '1d';
    process.env.FRONTEND_URL = 'http://localhost:5173';
    process.env.AI_SERVICE_URL = aiUrl;
    process.env.AI_SHARED_SECRET = AI_SECRET;
    process.env.AI_TIMEOUT_MS = '10000';

    const { resetEnvCache } = await import('../configs/env.mjs');
    resetEnvCache();
    const { connectDB, disconnectDB } = await import('../configs/db.mjs');
    await connectDB(process.env.MONGODB_URI);

    const { createApp } = await import('../app.mjs');
    const app = createApp();
    const agent = request.agent(app);

    // 1. Register user & create project with AI consent
    const reg = await agent.post('/api/auth/register').send({
      name: 'Demo Developer',
      email: 'demo@briefready.dev',
      password: 'password123',
    });
    assert.equal(reg.status, 201);

    const proj = await agent.post('/api/projects').send({
      title: 'Bella Bistro Website',
      clientName: 'Marco Rossi',
      channel: 'manual',
      aiConsent: true,
    });
    assert.equal(proj.status, 201);
    const projectId = proj.body.project.id;

    // 2. Request -> analyze (via POST /messages)
    const msg1 = await agent.post(`/api/projects/${projectId}/messages`).send({
      sender: 'client',
      text: 'I need a modern website for my restaurant with online booking. Finish it ASAP.',
    });
    assert.equal(msg1.status, 201);
    assert.equal(msg1.body.analysis.aiUnavailable, false);
    assert.equal(msg1.body.analysis.action, 'ask');

    // Mark questions sent -> moves stage to wait
    const qPatch = await agent
      .patch(`/api/projects/${projectId}/questions`)
      .send({ action: 'send' });
    assert.equal(qPatch.status, 200);
    assert.equal(qPatch.body.stage, 'wait');

    // 3. Reply -> analyze (via POST /messages)
    const msg2 = await agent.post(`/api/projects/${projectId}/messages`).send({
      sender: 'client',
      text: 'Table reservations only. Home, Menu and Contact. I will send photos. Delivery on 20 December 2026.',
    });
    assert.equal(msg2.status, 201);
    assert.equal(msg2.body.analysis.aiUnavailable, false);

    assert.ok(msg2.body.analysis.requirements.length >= 12);
    assert.equal(msg2.body.analysis.understanding?.projectType, 'website');

    const byKey = Object.fromEntries(
      msg2.body.analysis.requirements.map((r) => [r.itemKey || r.slot, r])
    );
    assert.equal(byKey.chk_goal.status, 'confirmed');
    assert.equal(byKey.chk_table_booking.status, 'confirmed');
    assert.equal(byKey.chk_pages.status, 'confirmed');
    assert.equal(byKey.chk_content.status, 'confirmed');
    assert.equal(byKey.chk_deadline.status, 'confirmed');
    assert.equal(byKey.chk_budget.status, 'missing');
    assert.equal(byKey.chk_acceptance.status, 'missing');

    // 4. Edit brief
    const briefEdit = await agent
      .patch(`/api/projects/${projectId}/brief`)
      .send({
        sections: {
          budget: '$4,500 (confirmed on follow-up)',
          acceptance: 'Client approves staging site',
        },
        changeNote: 'Added final budget and acceptance criteria before sign-off',
      });
    assert.equal(briefEdit.status, 200);
    const version = briefEdit.body.brief.version;

    // 5. Approve
    const approved = await agent.post(`/api/projects/${projectId}/approve`).send({
      version,
      clientIdentifier: 'Marco Rossi',
      method: 'manual',
      status: 'approved',
      confirmationText: 'Approved for build.',
    });
    assert.equal(approved.status, 200);
    assert.equal(approved.body.brief.approved, true);

    // 6. PDF -> save in tmp/
    const pdfRes = await agent
      .get(`/api/projects/${projectId}/brief/pdf?version=${version}`)
      .buffer(true)
      .parse((res, cb) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      });
    assert.equal(pdfRes.status, 200);
    assert.equal(pdfRes.body.subarray(0, 5).toString(), '%PDF-');

    await fs.mkdir(TMP_DIR, { recursive: true });
    const outPath = path.join(TMP_DIR, 'restaurant-brief-e2e.pdf');
    await fs.writeFile(outPath, pdfRes.body);
    console.log(
      `E2E PASS: project=${projectId} version=v${version} pdfBytes=${pdfRes.body.length} saved=${outPath}`
    );

    await disconnectDB();
  } finally {
    aiProcess.kill('SIGTERM');
    if (mongod) {
      await mongod.stop();
    }
  }
}

main().catch((err) => {
  console.error('E2E FAILED:', err);
  process.exit(1);
});
