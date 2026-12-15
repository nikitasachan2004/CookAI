import { Router } from 'express';
import { z } from 'zod';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import crypto from 'crypto';
import { AccountModel } from '../models/Account.js';
import { PendingSignupModel } from '../models/PendingSignup.js';
import { PasswordResetTokenModel } from '../models/PasswordResetToken.js';
import { sendOtpEmail, sendPasswordResetEmail } from './email.js';
import { getJwtSecret, getSessionCookieOptions } from '../config/security.js';
import { createRateLimiter } from '../utils/rateLimiter.js';
import { logFailedLogin, logSecurityEvent } from '../utils/securityLogger.js';
import { requireAuth } from '../middleware/auth.js';
import { ensureCsrfCookie } from '../middleware/csrf.js';

export const authRouter = Router();

const BCRYPT_ROUNDS = 12;

const signupLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 5,
  keyPrefix: 'auth-signup',
  keyByEmail: true,
  message: 'Too many signup attempts. Please try again in 15 minutes.',
});

const loginLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 10,
  keyPrefix: 'auth-login',
  keyByEmail: true,
  message: 'Too many login attempts. Please try again in 15 minutes.',
});

const forgotPasswordLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 5,
  keyPrefix: 'auth-forgot-password',
  keyByEmail: true,
  message: 'Too many password reset requests. Please try again in 15 minutes.',
});

const resetPasswordLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 5,
  keyPrefix: 'auth-reset-password',
  message: 'Too many password reset attempts. Please try again in 15 minutes.',
});

const otpLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 10,
  keyPrefix: 'auth-otp',
  keyByEmail: true,
  message: 'Too many verification attempts. Please try again in 15 minutes.',
});

const emailField = z.string().trim().email('Please provide a valid email address.').max(254).toLowerCase();
const strongPasswordField = z
  .string()
  .min(8, 'Password must be at least 8 characters.')
  .max(128, 'Password must be at most 128 characters.')
  .regex(/[A-Za-z]/, 'Password must contain at least one letter.')
  .regex(/[0-9]/, 'Password must contain at least one number.');

const emailSchema = z.object({ email: emailField });
const otpSchema = z.object({ email: emailField, code: z.string().trim().regex(/^\d{6}$/, 'Code must be 6 digits.') });
const passwordSchema = z.object({
  email: emailField,
  setupToken: z.string().trim().min(32).max(128),
  password: strongPasswordField,
});
const loginSchema = z.object({
  email: emailField,
  password: z.string().min(1, 'Password is required.').max(128),
});
const directSignupSchema = z.object({
  email: emailField,
  password: strongPasswordField,
});
const resetPasswordSchema = z.object({
  token: z.string().trim().regex(/^[a-f0-9]{64}$/, 'Invalid reset token.'),
  password: strongPasswordField,
});

function timingSafeHexEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function issueSessionCookie(res: any, req: any, account: { _id: any; email: string; role: string }) {
  const token = jwt.sign(
    { userId: String(account._id), email: account.email, role: account.role || 'user' },
    getJwtSecret(),
    { algorithm: 'HS256', expiresIn: '7d' }
  );
  res.cookie('jwt', token, getSessionCookieOptions(req, 7 * 24 * 3600000));
}

authRouter.get('/csrf', (req, res) => {
  const csrfToken = ensureCsrfCookie(req, res);
  res.status(200).json({ csrfToken });
});

authRouter.post('/signup', signupLimiter, async (req, res) => {
  const parsed = directSignupSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid email or password.' });
  }
  const { email, password } = parsed.data;

  const existingAccount = await AccountModel.findOne({ email }).select('_id').lean();
  if (existingAccount) return res.status(409).json({ error: 'Account already exists for this email.' });

  const passwordHash = await bcrypt.hash(password, BCRYPT_ROUNDS);
  const account = await AccountModel.create({ email, passwordHash, role: 'user' });

  issueSessionCookie(res, req, account);
  ensureCsrfCookie(req, res);

  res.status(200).json({ userId: account._id, email: account.email, role: account.role });
});

authRouter.post('/resend-otp', otpLimiter, async (req, res) => {
  const parsed = emailSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Invalid email.' });
  const { email } = parsed.data;

  const pending = await PendingSignupModel.findOne({ email });
  if (!pending) return res.status(400).json({ error: 'No pending signup found.' });

  const now = new Date();
  if (now.getTime() - pending.lastSentAt.getTime() < 60000) {
    return res.status(429).json({ error: 'Please wait 60 seconds before requesting another code.' });
  }

  const code = crypto.randomInt(100000, 1000000).toString();
  const otpHash = await bcrypt.hash(code, BCRYPT_ROUNDS);

  pending.otpHash = otpHash;
  pending.otpExpiresAt = new Date(now.getTime() + 10 * 60000);
  pending.attempts = 0;
  pending.lastSentAt = now;
  await pending.save();

  try {
    await sendOtpEmail(email, code);
  } catch (err) {
    console.error('Resend-otp email send error:', err);
    return res.status(500).json({ error: 'Failed to send verification email, please try again.' });
  }
  res.status(200).json({ success: true });
});

authRouter.post('/verify-otp', otpLimiter, async (req, res) => {
  const parsed = otpSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Invalid request.' });
  const { email, code } = parsed.data;

  const pending = await PendingSignupModel.findOne({ email });
  if (!pending) return res.status(400).json({ error: 'No pending signup found.' });

  if (pending.attempts >= 5) {
    return res.status(429).json({ error: 'Too many failed attempts. Please request a new code.' });
  }

  const now = new Date();
  if (now > pending.otpExpiresAt) return res.status(400).json({ error: 'OTP has expired.' });

  const match = await bcrypt.compare(code, pending.otpHash);
  if (!match) {
    pending.attempts++;
    await pending.save();
    return res.status(400).json({ error: 'Incorrect code.' });
  }

  pending.verified = true;
  pending.setupToken = crypto.randomBytes(32).toString('hex');
  pending.setupTokenExpiresAt = new Date(now.getTime() + 15 * 60000);
  await pending.save();

  res.status(200).json({ setupToken: pending.setupToken });
});

authRouter.post('/set-password', otpLimiter, async (req, res) => {
  const parsed = passwordSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid request.' });
  }
  const { email, setupToken, password } = parsed.data;

  const pending = await PendingSignupModel.findOne({ email });
  if (!pending || !pending.verified || !pending.setupToken || !timingSafeHexEqual(pending.setupToken, setupToken)) {
    return res.status(400).json({ error: 'Invalid or missing setup token.' });
  }

  const now = new Date();
  if (!pending.setupTokenExpiresAt || now > pending.setupTokenExpiresAt) {
    return res.status(400).json({ error: 'Setup token has expired.' });
  }

  const existingAccount = await AccountModel.findOne({ email }).select('_id').lean();
  if (existingAccount) return res.status(409).json({ error: 'Account already exists.' });

  const passwordHash = await bcrypt.hash(password, BCRYPT_ROUNDS);
  const account = await AccountModel.create({ email, passwordHash, role: 'user' });

  await PendingSignupModel.deleteOne({ email });

  issueSessionCookie(res, req, account);
  ensureCsrfCookie(req, res);

  res.status(200).json({ userId: account._id, email: account.email, role: account.role });
});

authRouter.post('/login', loginLimiter, async (req, res) => {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Invalid email or password.' });
  const { email, password } = parsed.data;

  const account = await AccountModel.findOne({ email });
  if (!account) {
    await logFailedLogin({ email, req, reason: 'Account not found' });
    return res.status(401).json({ error: 'Invalid email or password.' });
  }

  const match = await bcrypt.compare(password, account.passwordHash);
  if (!match) {
    await logFailedLogin({ email, req, reason: 'Incorrect password' });
    return res.status(401).json({ error: 'Invalid email or password.' });
  }

  issueSessionCookie(res, req, account);
  ensureCsrfCookie(req, res);

  res.status(200).json({ userId: account._id, email: account.email, role: account.role });
});

authRouter.post('/forgot-password', forgotPasswordLimiter, async (req, res) => {
  const parsed = emailSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Please provide a valid email address.' });
  const { email } = parsed.data;

  const genericMessage = 'If an account exists for that email, a password reset link has been sent.';
  const account = await AccountModel.findOne({ email }).select('_id email').lean();

  if (!account) {
    return res.status(200).json({ message: genericMessage });
  }

  // Invalidate any prior unused reset tokens for this user.
  await PasswordResetTokenModel.updateMany(
    { userId: account._id, usedAt: null },
    { $set: { usedAt: new Date() } }
  );

  const rawToken = crypto.randomBytes(32).toString('hex');
  const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');
  const expiresAt = new Date(Date.now() + 15 * 60 * 1000);

  await PasswordResetTokenModel.create({
    userId: account._id,
    tokenHash,
    expiresAt,
  });

  const appOrigin = (process.env.APP_URL || process.env.ALLOWED_ORIGINS?.split(',')[0] || 'http://localhost:5173').replace(/\/+$/, '');
  const resetUrl = `${appOrigin}/app?action=reset-password&token=${rawToken}`;

  try {
    await sendPasswordResetEmail(account.email, resetUrl);
    await logSecurityEvent({
      type: 'PASSWORD_RESET_REQUEST',
      email: account.email,
      req,
      details: 'Password reset link issued',
    });
  } catch (err) {
    console.error('Password reset email error:', err);
    return res.status(500).json({ error: 'Failed to send password reset email.' });
  }

  return res.status(200).json({ message: genericMessage });
});

authRouter.post('/reset-password', resetPasswordLimiter, async (req, res) => {
  const parsed = resetPasswordSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid reset request.' });
  }
  const { token, password } = parsed.data;
  const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
  const now = new Date();

  // Atomically consume the token so it expires strictly after one use.
  const resetRecord = await PasswordResetTokenModel.findOneAndUpdate(
    { tokenHash, usedAt: null },
    { $set: { usedAt: now } },
    { new: true }
  );

  if (!resetRecord || resetRecord.expiresAt <= now) {
    return res.status(400).json({ error: 'Reset link is invalid, expired, or has already been used.' });
  }

  const passwordHash = await bcrypt.hash(password, BCRYPT_ROUNDS);
  const account = await AccountModel.findByIdAndUpdate(
    resetRecord.userId,
    { $set: { passwordHash } },
    { new: true }
  ).select('email');

  await logSecurityEvent({
    type: 'PASSWORD_RESET_USED',
    email: account?.email,
    req,
    details: 'Password reset completed using single-use token',
  });

  const clearOpts = getSessionCookieOptions(req, 0);
  delete clearOpts.maxAge;
  res.clearCookie('jwt', clearOpts);

  return res.status(200).json({ message: 'Password updated successfully. Please log in.' });
});

authRouter.post('/logout', (req, res) => {
  const clearOpts = getSessionCookieOptions(req, 0);
  delete clearOpts.maxAge;
  res.clearCookie('jwt', clearOpts);
  res.status(204).end();
});

authRouter.get('/me', requireAuth, async (req, res) => {
  const account = await AccountModel.findById(req.user!.userId).select('_id email role').lean();
  if (!account) {
    return res.status(401).json({ error: 'Account no longer exists.' });
  }
  res.status(200).json({ userId: account._id, email: account.email, role: account.role });
});
