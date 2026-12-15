import { Router } from 'express';
import { requireAuth, requireAdmin } from '../middleware/auth.js';
import { SecurityEventModel } from '../models/SecurityEvent.js';
import { AccountModel } from '../models/Account.js';

export const adminRouter = Router();

// Lock every admin route to authenticated admins only.
adminRouter.use(requireAuth, requireAdmin);

adminRouter.get('/security-events', async (req, res) => {
  const limitRaw = Number(req.query.limit ?? 50);
  const limit = Number.isFinite(limitRaw) ? Math.min(Math.max(1, Math.trunc(limitRaw)), 200) : 50;

  const events = await SecurityEventModel.find({})
    .sort({ createdAt: -1 })
    .limit(limit)
    .select('type email ip userAgent details createdAt')
    .lean();

  return res.json({ events });
});

adminRouter.get('/users', async (_req, res) => {
  const users = await AccountModel.find({})
    .sort({ createdAt: -1 })
    .limit(100)
    .select('_id email role createdAt')
    .lean();

  return res.json({ users });
});
