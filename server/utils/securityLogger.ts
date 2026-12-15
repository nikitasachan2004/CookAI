import type { Request } from 'express';
import { SecurityEventModel, type SecurityEventType } from '../models/SecurityEvent.js';
import { sendSecurityAlertEmail } from '../auth/email.js';

const ALERT_WINDOW_MS = 15 * 60 * 1000;
const ALERT_THRESHOLD = 5;

const failedLoginTracker = new Map<string, number[]>();

const trackerCleanup = setInterval(() => {
  const cutoff = Date.now() - ALERT_WINDOW_MS;
  for (const [key, timestamps] of failedLoginTracker.entries()) {
    const recent = timestamps.filter((t) => t > cutoff);
    if (recent.length === 0) failedLoginTracker.delete(key);
    else failedLoginTracker.set(key, recent);
  }
}, 5 * 60 * 1000);
trackerCleanup.unref();

function maskEmail(email?: string): string {
  if (!email) return 'unknown';
  const [local, domain] = email.split('@');
  if (!domain) return '***';
  const prefix = local.slice(0, 2);
  return `${prefix}***@${domain}`;
}

export async function logSecurityEvent(params: {
  type: SecurityEventType;
  email?: string;
  req: Request;
  details: string;
}): Promise<void> {
  const ip = params.req.ip || params.req.socket?.remoteAddress || 'unknown';
  const userAgent = String(params.req.headers['user-agent'] ?? 'unknown').slice(0, 200);

  try {
    await SecurityEventModel.create({
      type: params.type,
      email: params.email?.toLowerCase(),
      ip,
      userAgent,
      details: params.details,
    });
  } catch (err) {
    console.error('Failed to persist security event:', err);
  }
}

/**
 * Logs a failed login attempt and triggers a security alert when repeated failures occur.
 */
export async function logFailedLogin(params: {
  email: string;
  req: Request;
  reason: string;
}): Promise<void> {
  const ip = params.req.ip || params.req.socket?.remoteAddress || 'unknown';
  const normalizedEmail = params.email.trim().toLowerCase();

  console.warn(
    JSON.stringify({
      event: 'FAILED_LOGIN',
      timestamp: new Date().toISOString(),
      email: maskEmail(normalizedEmail),
      ip,
      reason: params.reason,
    })
  );

  await logSecurityEvent({
    type: 'FAILED_LOGIN',
    email: normalizedEmail,
    req: params.req,
    details: params.reason,
  });

  const now = Date.now();
  const cutoff = now - ALERT_WINDOW_MS;
  const trackerKey = `${ip}:${normalizedEmail}`;
  const recent = (failedLoginTracker.get(trackerKey) ?? []).filter((t) => t > cutoff);
  recent.push(now);
  failedLoginTracker.set(trackerKey, recent);

  if (recent.length === ALERT_THRESHOLD) {
    const alertMsg = `Detected ${recent.length} failed login attempts for ${maskEmail(normalizedEmail)} from IP ${ip} within 15 minutes.`;
    await logSecurityEvent({
      type: 'SECURITY_ALERT',
      email: normalizedEmail,
      req: params.req,
      details: alertMsg,
    });
    await sendSecurityAlertEmail('Repeated Failed Login Attempts', alertMsg);
  }
}
