import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';

let mongod;
let app;
let connectDB;
let disconnectDB;
let parseEnv;
let resetEnvCache;
let Message;

before(async () => {
  mongod = await MongoMemoryServer.create();
  process.env.NODE_ENV = 'test';
  process.env.PORT = '5000';
  process.env.MONGODB_URI = mongod.getUri();
  process.env.JWT_SECRET = 'test-secret-key-at-least-16-chars';
  process.env.JWT_EXPIRES_IN = '1d';
  process.env.FRONTEND_URL = 'http://localhost:5173';

  const envMod = await import('../configs/env.mjs');
  parseEnv = envMod.parseEnv;
  resetEnvCache = envMod.resetEnvCache;
  resetEnvCache();

  const dbMod = await import('../configs/db.mjs');
  connectDB = dbMod.connectDB;
  disconnectDB = dbMod.disconnectDB;
  await connectDB(process.env.MONGODB_URI);

  const msgMod = await import('../models/Message.mjs');
  Message = msgMod.Message;
  await Message.syncIndexes();

  const { createApp } = await import('../app.mjs');
  app = createApp();
});

after(async () => {
  await disconnectDB();
  if (mongod) {
    await mongod.stop();
  }
});

beforeEach(async () => {
  const collections = mongoose.connection.collections;
  for (const key of Object.keys(collections)) {
    await collections[key].deleteMany({});
  }
});

describe('Environment validation', () => {
  it('fails clearly naming missing required variable', () => {
    assert.throws(
      () =>
        parseEnv({
          NODE_ENV: 'test',
          JWT_SECRET: 'test-secret-key-at-least-16-chars',
          FRONTEND_URL: 'http://localhost:5173',
        }),
      (err) => {
        assert.match(err.message, /MONGODB_URI/);
        return true;
      }
    );

    assert.throws(
      () =>
        parseEnv({
          NODE_ENV: 'test',
          MONGODB_URI: 'mongodb://127.0.0.1:27017/briefready',
          FRONTEND_URL: 'http://localhost:5173',
        }),
      (err) => {
        assert.match(err.message, /JWT_SECRET/);
        return true;
      }
    );
  });
});

describe('Health and security', () => {
  it('GET /api/health reports database status', async () => {
    const res = await request(app).get('/api/health');
    assert.equal(res.status, 200);
    assert.equal(res.body.status, 'ok');
    assert.equal(res.body.database, 'connected');
  });

  it('returns 404 JSON for unknown routes', async () => {
    const res = await request(app).get('/api/unknown');
    assert.equal(res.status, 404);
    assert.equal(res.body.error.code, 'NOT_FOUND');
  });
});

describe('Authentication', () => {
  it('registers, gets /me, logs out, and logs back in with httpOnly cookie', async () => {
    const agent = request.agent(app);

    const regRes = await agent.post('/api/auth/register').send({
      name: 'Alice Dev',
      email: 'alice@example.com',
      password: 'password123',
    });

    assert.equal(regRes.status, 201);
    assert.equal(regRes.body.user.email, 'alice@example.com');
    assert.equal(regRes.body.user.passwordHash, undefined);
    const setCookie = regRes.headers['set-cookie']?.join('; ') || '';
    assert.match(setCookie, /HttpOnly/i);
    assert.match(setCookie, /SameSite=Lax/i);

    const meRes = await agent.get('/api/auth/me');
    assert.equal(meRes.status, 200);
    assert.equal(meRes.body.user.email, 'alice@example.com');

    const logoutRes = await agent.post('/api/auth/logout');
    assert.equal(logoutRes.status, 200);
    assert.equal(logoutRes.body.ok, true);

    const meAfterLogout = await agent.get('/api/auth/me');
    assert.equal(meAfterLogout.status, 401);
    assert.equal(meAfterLogout.body.error.code, 'UNAUTHORIZED');

    const loginRes = await agent.post('/api/auth/login').send({
      email: 'alice@example.com',
      password: 'password123',
    });
    assert.equal(loginRes.status, 200);
    assert.equal(loginRes.body.user.name, 'Alice Dev');

    const meAfterLogin = await agent.get('/api/auth/me');
    assert.equal(meAfterLogin.status, 200);
  });

  it('rejects bad input on register and login', async () => {
    const shortPass = await request(app).post('/api/auth/register').send({
      name: 'Bob',
      email: 'bob@example.com',
      password: 'short',
    });
    assert.equal(shortPass.status, 400);
    assert.equal(shortPass.body.error.code, 'VALIDATION_ERROR');

    const badEmail = await request(app).post('/api/auth/register').send({
      name: 'Bob',
      email: 'not-an-email',
      password: 'password123',
    });
    assert.equal(badEmail.status, 400);
    assert.equal(badEmail.body.error.code, 'VALIDATION_ERROR');
  });

  it('returns the exact same error for wrong email and wrong password', async () => {
    await request(app).post('/api/auth/register').send({
      name: 'Alice',
      email: 'alice@example.com',
      password: 'password123',
    });

    const wrongEmailRes = await request(app).post('/api/auth/login').send({
      email: 'nobody@example.com',
      password: 'password123',
    });
    const wrongPassRes = await request(app).post('/api/auth/login').send({
      email: 'alice@example.com',
      password: 'wrongpassword',
    });

    assert.equal(wrongEmailRes.status, 401);
    assert.equal(wrongPassRes.status, 401);
    assert.deepEqual(wrongEmailRes.body, wrongPassRes.body);
  });

  it('rejects requests without auth token', async () => {
    const meRes = await request(app).get('/api/auth/me');
    assert.equal(meRes.status, 401);

    const projRes = await request(app).get('/api/projects');
    assert.equal(projRes.status, 401);
  });
});

describe('Projects CRUD & owner isolation', () => {
  it('supports create, list, get, patch, and delete with strict owner isolation', async () => {
    const ownerAgent = request.agent(app);
    const otherAgent = request.agent(app);

    await ownerAgent.post('/api/auth/register').send({
      name: 'Owner One',
      email: 'owner1@example.com',
      password: 'password123',
    });
    await otherAgent.post('/api/auth/register').send({
      name: 'Owner Two',
      email: 'owner2@example.com',
      password: 'password123',
    });

    // Create
    const createRes = await ownerAgent.post('/api/projects').send({
      title: 'Bistro Website',
      clientName: 'Marco Rossi',
      channel: 'manual',
    });
    assert.equal(createRes.status, 201);
    const projectId = createRes.body.project.id;
    assert.equal(createRes.body.project.title, 'Bistro Website');
    assert.equal(createRes.body.project.stage, 'input');
    assert.equal(createRes.body.project.paused, false);

    // Bad input on create
    const badCreate = await ownerAgent.post('/api/projects').send({
      title: '',
      clientName: 'Marco',
      channel: 'whatsapp',
    });
    assert.equal(badCreate.status, 400);
    assert.equal(badCreate.body.error.code, 'VALIDATION_ERROR');

    // List (owner sees 1, other sees 0)
    const listOwner = await ownerAgent.get('/api/projects');
    assert.equal(listOwner.status, 200);
    assert.equal(listOwner.body.projects.length, 1);

    const listOther = await otherAgent.get('/api/projects');
    assert.equal(listOther.status, 200);
    assert.equal(listOther.body.projects.length, 0);

    // Get (owner succeeds, other gets 404)
    const getOwner = await ownerAgent.get(`/api/projects/${projectId}`);
    assert.equal(getOwner.status, 200);
    assert.equal(getOwner.body.project.id, projectId);

    const getOther = await otherAgent.get(`/api/projects/${projectId}`);
    assert.equal(getOther.status, 404);
    assert.equal(getOther.body.error.code, 'PROJECT_NOT_FOUND');

    // Patch (other gets 404, owner updates title/clientName/paused)
    const patchOther = await otherAgent
      .patch(`/api/projects/${projectId}`)
      .send({ paused: true });
    assert.equal(patchOther.status, 404);

    const patchOwner = await ownerAgent
      .patch(`/api/projects/${projectId}`)
      .send({ title: 'Bistro Booking Site', paused: true });
    assert.equal(patchOwner.status, 200);
    assert.equal(patchOwner.body.project.title, 'Bistro Booking Site');
    assert.equal(patchOwner.body.project.paused, true);

    // Delete (other gets 404, owner deletes)
    const delOther = await otherAgent.delete(`/api/projects/${projectId}`);
    assert.equal(delOther.status, 404);

    const delOwner = await ownerAgent.delete(`/api/projects/${projectId}`);
    assert.equal(delOwner.status, 200);
    assert.equal(delOwner.body.deleted, true);

    const getAfterDel = await ownerAgent.get(`/api/projects/${projectId}`);
    assert.equal(getAfterDel.status, 404);
  });

  it('enforces unique message index on project + channel + externalId while allowing manual messages without externalId', async () => {
    const projectId = new mongoose.Types.ObjectId();

    await Message.create({
      project: projectId,
      sender: 'client',
      channel: 'manual',
      text: 'First manual message',
    });
    await Message.create({
      project: projectId,
      sender: 'client',
      channel: 'manual',
      text: 'Second manual message without externalId',
    });

    await Message.create({
      project: projectId,
      sender: 'client',
      channel: 'telegram',
      text: 'TG message 1',
      externalId: 'tg-101',
    });

    await assert.rejects(
      () =>
        Message.create({
          project: projectId,
          sender: 'client',
          channel: 'telegram',
          text: 'Duplicate TG message 1',
          externalId: 'tg-101',
        }),
      (err) => err.code === 11000
    );
  });
});
