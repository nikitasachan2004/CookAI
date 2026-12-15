import type { RequestHandler } from 'express';

interface RateLimitOptions {
  windowMs: number;
  max: number;
  keyPrefix: string;
  keyByEmail?: boolean;
  message?: string;
}

interface Bucket {
  count: number;
  windowStart: number;
}

/**
 * In-memory fixed-window rate limiter with automatic expired-entry cleanup.
 * Keys by client IP and optionally normalized email to prevent both IP and email rotation bypasses.
 */
export function createRateLimiter(options: RateLimitOptions): RequestHandler {
  const store = new Map<string, Bucket>();

  const cleanupInterval = setInterval(() => {
    const now = Date.now();
    for (const [key, bucket] of store.entries()) {
      if (now - bucket.windowStart > options.windowMs) {
        store.delete(key);
      }
    }
  }, Math.max(options.windowMs, 60_000));
  cleanupInterval.unref();

  const checkKey = (key: string, now: number): { allowed: boolean; retryAfterSec: number; remaining: number } => {
    const existing = store.get(key);
    if (!existing || now - existing.windowStart >= options.windowMs) {
      store.set(key, { count: 1, windowStart: now });
      return { allowed: true, retryAfterSec: 0, remaining: options.max - 1 };
    }
    if (existing.count >= options.max) {
      const retryAfterSec = Math.max(1, Math.ceil((existing.windowStart + options.windowMs - now) / 1000));
      return { allowed: false, retryAfterSec, remaining: 0 };
    }
    existing.count += 1;
    return { allowed: true, retryAfterSec: 0, remaining: options.max - existing.count };
  };

  return (req, res, next) => {
    const now = Date.now();
    const ip = req.ip || req.socket.remoteAddress || 'unknown';
    const ipResult = checkKey(`${options.keyPrefix}:ip:${ip}`, now);

    if (!ipResult.allowed) {
      res.setHeader('Retry-After', String(ipResult.retryAfterSec));
      res.setHeader('X-RateLimit-Remaining', '0');
      return res.status(429).json({
        error: options.message ?? 'Too many requests. Please try again later.',
      });
    }

    let remaining = ipResult.remaining;
    if (options.keyByEmail && typeof req.body?.email === 'string') {
      const email = req.body.email.trim().toLowerCase();
      if (email) {
        const emailResult = checkKey(`${options.keyPrefix}:email:${email}`, now);
        if (!emailResult.allowed) {
          res.setHeader('Retry-After', String(emailResult.retryAfterSec));
          res.setHeader('X-RateLimit-Remaining', '0');
          return res.status(429).json({
            error: options.message ?? 'Too many attempts for this account. Please try again later.',
          });
        }
        remaining = Math.min(remaining, emailResult.remaining);
      }
    }

    res.setHeader('X-RateLimit-Remaining', String(remaining));
    next();
  };
}
