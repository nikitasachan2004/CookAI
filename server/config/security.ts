import crypto from 'crypto';
import type { CookieOptions, Request } from 'express';

// Ephemeral dev/test fallback secret generated once per process — never a hardcoded string.
let ephemeralDevSecret: string | null = null;

/**
 * Returns the JWT signing secret.
 * In production, fails fast if JWT_SECRET is missing or shorter than 32 characters.
 */
export function getJwtSecret(): string {
  const secret = process.env.JWT_SECRET;
  const isProd = process.env.NODE_ENV === 'production';

  if (isProd) {
    if (!secret || secret.length < 32) {
      throw new Error('FATAL: JWT_SECRET must be set and at least 32 characters in production.');
    }
    return secret;
  }

  if (secret && secret.length > 0) {
    return secret;
  }

  if (!ephemeralDevSecret) {
    ephemeralDevSecret = crypto.randomBytes(32).toString('hex');
  }
  return ephemeralDevSecret;
}

/**
 * Returns the list of allowed CORS origins from ALLOWED_ORIGINS (comma-separated).
 * Localhost dev origins are only included outside production.
 */
export function getAllowedOrigins(): string[] {
  const configured = (process.env.ALLOWED_ORIGINS ?? '')
    .split(',')
    .map((o) => o.trim().replace(/\/+$/, ''))
    .filter(Boolean);

  if (process.env.VERCEL_URL) {
    configured.push(`https://${process.env.VERCEL_URL}`);
  }
  if (process.env.RENDER_EXTERNAL_URL) {
    configured.push(process.env.RENDER_EXTERNAL_URL.replace(/\/+$/, ''));
  }

  if (process.env.NODE_ENV !== 'production') {
    configured.push(
      'http://localhost:5173',
      'http://127.0.0.1:5173',
      'http://localhost:3001',
      'http://127.0.0.1:3001'
    );
  }

  return Array.from(new Set(configured));
}

export function isHttpsRequest(req: Request): boolean {
  return (
    req.secure ||
    req.headers['x-forwarded-proto'] === 'https' ||
    process.env.NODE_ENV === 'production'
  );
}

/**
 * Standard HTTPOnly, Secure (in prod/HTTPS), SameSite=Lax cookie options for session JWTs.
 */
export function getSessionCookieOptions(req: Request, maxAgeMs = 7 * 24 * 3600000): CookieOptions {
  return {
    httpOnly: true,
    sameSite: 'lax',
    secure: isHttpsRequest(req),
    path: '/',
    maxAge: maxAgeMs,
  };
}

/**
 * Cookie options for double-submit CSRF token cookie (readable by same-origin JS).
 */
export function getCsrfCookieOptions(req: Request): CookieOptions {
  return {
    httpOnly: false,
    sameSite: 'lax',
    secure: isHttpsRequest(req),
    path: '/',
    maxAge: 24 * 3600000,
  };
}

/**
 * Escapes HTML special characters to prevent XSS in rendered strings or emails.
 */
export function escapeHtml(input: string): string {
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
    .replace(/\//g, '&#x2F;');
}

/**
 * Strips ASCII control characters and trims whitespace from user text.
 */
export function sanitizeText(input: string): string {
  // eslint-disable-next-line no-control-regex
  return input.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '').trim();
}
