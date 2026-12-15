import type { RequestHandler } from 'express';
import jwt from 'jsonwebtoken';
import { getJwtSecret } from '../config/security.js';
import { AccountModel, type UserRole } from '../models/Account.js';
import { logSecurityEvent } from '../utils/securityLogger.js';

export interface AuthUser {
  userId: string;
  email: string;
  role: UserRole;
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthUser;
      cookies?: Record<string, string>;
    }
  }
}

/**
 * Verifies the HTTPOnly JWT session cookie and attaches req.user.
 * Rejects unauthenticated requests with 401.
 */
export const requireAuth: RequestHandler = async (req, res, next) => {
  const token = req.cookies?.jwt;
  if (!token) {
    return res.status(401).json({ error: 'Authentication required. Please log in.' });
  }

  try {
    const payload = jwt.verify(token, getJwtSecret(), { algorithms: ['HS256'] }) as {
      userId?: string;
      email?: string;
      role?: UserRole;
    };
    if (!payload.userId || !payload.email) {
      return res.status(401).json({ error: 'Invalid session.' });
    }
    req.user = {
      userId: String(payload.userId),
      email: String(payload.email),
      role: payload.role === 'admin' ? 'admin' : 'user',
    };
    next();
  } catch {
    return res.status(401).json({ error: 'Session expired or invalid. Please log in again.' });
  }
};

/**
 * Ensures the authenticated user has the 'admin' role in the database.
 */
export const requireAdmin: RequestHandler = async (req, res, next) => {
  if (!req.user) {
    return res.status(401).json({ error: 'Authentication required.' });
  }

  try {
    const account = await AccountModel.findById(req.user.userId).select('role email').lean();
    if (!account || account.role !== 'admin') {
      await logSecurityEvent({
        type: 'ADMIN_ACCESS_DENIED',
        email: req.user.email,
        req,
        details: `Non-admin user attempted to access ${req.method} ${req.originalUrl}`,
      });
      return res.status(403).json({ error: 'Forbidden: admin access required.' });
    }
    req.user.role = 'admin';
    next();
  } catch {
    return res.status(500).json({ error: 'Failed to verify permissions.' });
  }
};
