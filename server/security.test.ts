import { beforeAll, afterAll, describe, expect, it, vi } from 'vitest';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import supertest from 'supertest';
import crypto from 'crypto';
import { createApp } from './index.js';
import { AccountModel } from './models/Account.js';
import { PasswordResetTokenModel } from './models/PasswordResetToken.js';
import { SecurityEventModel } from './models/SecurityEvent.js';
import { escapeHtml } from './config/security.js';
import { validateUploadBuffer } from './middleware/upload.js';
import { initializeMatching } from './matching.js';

vi.mock('./auth/email.js', () => ({
  sendOtpEmail: vi.fn().mockResolvedValue(undefined),
  sendPasswordResetEmail: vi.fn().mockResolvedValue(undefined),
  sendSecurityAlertEmail: vi.fn().mockResolvedValue(undefined),
}));

import { sendPasswordResetEmail, sendSecurityAlertEmail } from './auth/email.js';

let mongoServer: MongoMemoryServer;
let app: ReturnType<typeof createApp>;

async function getCsrfPair(agent: ReturnType<typeof supertest.agent>) {
  const res = await agent.get('/api/auth/csrf');
  return res.body.csrfToken as string;
}

beforeAll(async () => {
  mongoServer = await MongoMemoryServer.create();
  await mongoose.connect(mongoServer.getUri());
  await initializeMatching();
  app = createApp();
});

afterAll(async () => {
  await mongoose.disconnect();
  await mongoServer.stop();
});

describe('Security Controls', () => {
  it('sets security headers and hides X-Powered-By', async () => {
    const res = await supertest(app).get('/api/equipment');
    expect(res.status).toBe(200);
    expect(res.headers['x-powered-by']).toBeUndefined();
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['x-frame-options']).toBe('DENY');
    expect(res.headers['referrer-policy']).toBe('strict-origin-when-cross-origin');
    expect(res.headers['content-security-policy']).toContain("default-src 'self'");
  });

  it('blocks access to .env and .git paths', async () => {
    const envRes = await supertest(app).get('/.env');
    expect(envRes.status).toBe(404);
    const gitRes = await supertest(app).get('/.git/config');
    expect(gitRes.status).toBe(404);
  });

  it('restricts CORS to allowed origins only', async () => {
    const res = await supertest(app)
      .get('/api/equipment')
      .set('Origin', 'https://evil-attacker.example.com');
    expect(res.status).toBe(403);
  });

  it('enforces CSRF token on mutating requests', async () => {
    const res = await supertest(app)
      .post('/api/auth/login')
      .send({ email: 'nobody@example.com', password: 'Password123' });
    expect(res.status).toBe(403);
    expect(res.body.error).toContain('CSRF');
  });

  it('requires real login on every private endpoint', async () => {
    const agent = supertest.agent(app);
    const csrf = await getCsrfPair(agent);

    expect((await agent.get('/api/profile')).status).toBe(401);
    expect((await agent.post('/api/profile').set('X-CSRF-Token', csrf).send({ name: 'A', goal: 'balanced', equipment: [] })).status).toBe(401);
    expect((await agent.post('/api/ingredients/match').set('X-CSRF-Token', csrf).send({ ingredients: ['egg'] })).status).toBe(401);
    expect((await agent.post('/api/chat').set('X-CSRF-Token', csrf).send({ messages: [{ role: 'user', parts: [{ text: 'hi' }] }] })).status).toBe(401);
    expect((await agent.get('/api/admin/security-events')).status).toBe(401);
  });

  it('hashes passwords, sets HttpOnly cookie, and isolates user data', async () => {
    const userA = supertest.agent(app);
    const csrfA = await getCsrfPair(userA);
    const signupA = await userA
      .post('/api/auth/signup')
      .set('X-CSRF-Token', csrfA)
      .send({ email: 'alice@example.com', password: 'Password123' });

    expect(signupA.status).toBe(200);
    const rawCookies = signupA.headers['set-cookie'];
    const cookies: string[] = Array.isArray(rawCookies) ? rawCookies : rawCookies ? [rawCookies] : [];
    const jwtHeader = cookies.find((c) => c.startsWith('jwt='));
    expect(jwtHeader).toContain('HttpOnly');
    expect(jwtHeader).toContain('SameSite=Lax');

    const accountA = await AccountModel.findOne({ email: 'alice@example.com' });
    expect(accountA).toBeTruthy();
    expect(accountA!.passwordHash).not.toBe('Password123');
    expect(accountA!.passwordHash.startsWith('$2')).toBe(true);

    // Save Alice's profile
    const saveA = await userA
      .post('/api/profile')
      .set('X-CSRF-Token', csrfA)
      .send({ name: 'Alice', goal: 'healthy', equipment: ['pan'] });
    expect(saveA.status).toBe(200);

    // User B signs up and tries to spoof x-user-id to access Alice's profile
    const userB = supertest.agent(app);
    const csrfB = await getCsrfPair(userB);
    await userB
      .post('/api/auth/signup')
      .set('X-CSRF-Token', csrfB)
      .send({ email: 'bob@example.com', password: 'Password123' });

    const profB = await userB
      .get('/api/profile')
      .set('x-user-id', String(accountA!._id));
    expect(profB.status).toBe(200);
    expect(profB.body.userId).not.toBe(String(accountA!._id));
    expect(profB.body.profile).toBeNull();
  });

  it('locks admin routes to admins only (403 for normal users, 200 for admins)', async () => {
    const userAgent = supertest.agent(app);
    const csrf = await getCsrfPair(userAgent);
    await userAgent
      .post('/api/auth/signup')
      .set('X-CSRF-Token', csrf)
      .send({ email: 'regular@example.com', password: 'Password123' });

    const denied = await userAgent.get('/api/admin/security-events');
    expect(denied.status).toBe(403);

    // Promote user to admin in DB
    await AccountModel.updateOne({ email: 'regular@example.com' }, { $set: { role: 'admin' } });
    const allowed = await userAgent.get('/api/admin/security-events');
    expect(allowed.status).toBe(200);
    expect(Array.isArray(allowed.body.events)).toBe(true);
  });

  it('makes password reset links expire after a single use', async () => {
    const agent = supertest.agent(app);
    const csrf = await getCsrfPair(agent);

    await agent
      .post('/api/auth/signup')
      .set('X-CSRF-Token', csrf)
      .send({ email: 'resetuser@example.com', password: 'OldPassword1' });

    const forgotRes = await agent
      .post('/api/auth/forgot-password')
      .set('X-CSRF-Token', csrf)
      .send({ email: 'resetuser@example.com' });
    expect(forgotRes.status).toBe(200);

    const mockResetEmail = vi.mocked(sendPasswordResetEmail);
    expect(mockResetEmail).toHaveBeenCalled();
    const sentUrl = mockResetEmail.mock.calls.at(-1)![1];
    const token = new URL(sentUrl).searchParams.get('token')!;
    expect(token).toMatch(/^[a-f0-9]{64}$/);

    // First use succeeds
    const reset1 = await agent
      .post('/api/auth/reset-password')
      .set('X-CSRF-Token', csrf)
      .send({ token, password: 'NewPassword1' });
    expect(reset1.status).toBe(200);

    // Second use of the exact same token MUST fail
    const reset2 = await agent
      .post('/api/auth/reset-password')
      .set('X-CSRF-Token', csrf)
      .send({ token, password: 'AnotherPassword1' });
    expect(reset2.status).toBe(400);

    // Expired token also fails
    const expiredRaw = crypto.randomBytes(32).toString('hex');
    const acc = await AccountModel.findOne({ email: 'resetuser@example.com' });
    await PasswordResetTokenModel.create({
      userId: acc!._id,
      tokenHash: crypto.createHash('sha256').update(expiredRaw).digest('hex'),
      expiresAt: new Date(Date.now() - 60_000),
    });
    const resetExpired = await agent
      .post('/api/auth/reset-password')
      .set('X-CSRF-Token', csrf)
      .send({ token: expiredRaw, password: 'NewPassword2' });
    expect(resetExpired.status).toBe(400);
  });

  it('blocks NoSQL operator injection and validates forms on the server', async () => {
    const agent = supertest.agent(app);
    const csrf = await getCsrfPair(agent);

    const nosqlRes = await agent
      .post('/api/auth/login')
      .set('X-CSRF-Token', csrf)
      .send({ email: { $ne: null }, password: 'Password123' });
    expect(nosqlRes.status).toBe(400);

    const weakPwRes = await agent
      .post('/api/auth/signup')
      .set('X-Forwarded-For', '10.0.0.55')
      .set('X-CSRF-Token', csrf)
      .send({ email: 'weak@example.com', password: 'onlyletters' });
    expect(weakPwRes.status).toBe(400);
  });

  it('logs failed logins, triggers security alerts, and rate limits brute-force attempts', async () => {
    const agent = supertest.agent(app);
    const csrf = await getCsrfPair(agent);

    await agent
      .post('/api/auth/signup')
      .set('X-Forwarded-For', '10.0.0.56')
      .set('X-CSRF-Token', csrf)
      .send({ email: 'bruteforce@example.com', password: 'Password123' });

    const mockAlert = vi.mocked(sendSecurityAlertEmail);
    mockAlert.mockClear();

    for (let i = 0; i < 5; i++) {
      const res = await agent
        .post('/api/auth/login')
        .set('X-CSRF-Token', csrf)
        .send({ email: 'bruteforce@example.com', password: 'WrongPassword1' });
      expect(res.status).toBe(401);
    }

    // Alert triggered at 5 failed attempts
    expect(mockAlert).toHaveBeenCalledTimes(1);
    const failedEvents = await SecurityEventModel.countDocuments({
      email: 'bruteforce@example.com',
      type: 'FAILED_LOGIN',
    });
    expect(failedEvents).toBeGreaterThanOrEqual(5);

    // Continuing brute-force hits rate limit (429)
    let hitRateLimit = false;
    for (let i = 0; i < 10; i++) {
      const res = await agent
        .post('/api/auth/login')
        .set('X-CSRF-Token', csrf)
        .send({ email: 'bruteforce@example.com', password: 'WrongPassword1' });
      if (res.status === 429) {
        hitRateLimit = true;
        break;
      }
    }
    expect(hitRateLimit).toBe(true);
  });

  it('escapes HTML for XSS protection and validates upload types/sizes', () => {
    expect(escapeHtml('<script>alert("xss")</script>')).toBe(
      '&lt;script&gt;alert(&quot;xss&quot;)&lt;&#x2F;script&gt;'
    );

    const validPng = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]);
    expect(validateUploadBuffer(validPng, 'image/png').valid).toBe(true);

    const fakeExe = Buffer.from('MZfake-executable');
    expect(validateUploadBuffer(fakeExe, 'image/png').valid).toBe(false);
    expect(validateUploadBuffer(fakeExe, 'application/x-msdownload').valid).toBe(false);

    const oversized = Buffer.alloc(3 * 1024 * 1024, 0xff);
    expect(validateUploadBuffer(oversized, 'image/jpeg').valid).toBe(false);
  });
});
