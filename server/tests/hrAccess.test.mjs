import { createRequire } from 'node:module';
import { describe, it, expect } from 'vitest';
import express from 'express';
import cookieParser from 'cookie-parser';
import request from 'supertest';

const require = createRequire(import.meta.url);
const dbPath = require.resolve('../databaseService.js');
require.cache[dbPath] = {
  id: dbPath, filename: dbPath, loaded: true,
  exports: { getSession: async () => ({ user_id: 'hr-test', role: 'HR', expires_at: '2099-01-01',
    device_id_hash: require('crypto').createHash('sha256').update('test-device').digest('hex') }) },
};
const { authMiddleware } = require('../middleware/deviceMiddleware.js');

describe('HR access', () => {
  const app = express();
  app.use(cookieParser());
  const route = express.Router();
  route.use(authMiddleware);
  route.get('/', (_req, res) => res.json({ ok: true }));
  app.use('/api/careers', route);
  app.use('/api/notifications', route);
  app.use('/api/finance', route);
  const cookie = 'sessionId=test-session; deviceId=test-device';

  it('allows candidate applications and personal notifications', async () => {
    for (const path of ['/api/careers', '/api/notifications']) {
      expect((await request(app).get(path).set('Cookie', cookie)).status).toBe(200);
    }
  });

  it('denies other protected APIs and unauthenticated requests', async () => {
    expect((await request(app).get('/api/finance').set('Cookie', cookie)).status).toBe(403);
    expect((await request(app).get('/api/careers')).status).toBe(401);
  });
});
