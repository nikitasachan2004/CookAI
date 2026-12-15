import 'dotenv/config';
import cors from 'cors';
import express, { type ErrorRequestHandler } from 'express';
import { z } from 'zod';
import { connectDB } from './db.js';
import { equipment, ingredients } from './data.js';
import { getAllRecipes, getRecipe, matchRecipes, initializeMatching } from './matching.js';
import { authRouter } from './auth/routes.js';
import { chatRouter } from './routes/chat.js';
import { adminRouter } from './routes/admin.js';
import { requireAuth } from './middleware/auth.js';
import { csrfProtection } from './middleware/csrf.js';
import { getAllowedOrigins, getJwtSecret, sanitizeText } from './config/security.js';
import { AccountModel } from './models/Account.js';

const goalSchema = z.enum(['balanced', 'healthy', 'weight-loss', 'high-protein']);
const profileSchema = z.object({
  name: z.string().trim().min(1, 'Name is required.').max(40, 'Name must be 40 characters or fewer.'),
  goal: goalSchema,
  equipment: z.array(z.string().trim().min(1).max(30)).max(12),
});
const matchSchema = z.object({
  ingredients: z
    .array(z.string().trim().min(1).max(50))
    .min(1, 'Add at least one ingredient to search.')
    .max(150, 'You can only select up to 150 ingredients.'),
  equipment: z.array(z.string().trim().min(1).max(30)).max(12).optional().default([]),
  goal: goalSchema.optional(),
  maxMinutes: z.number().int().min(5).max(240).optional(),
  vegetarian: z.boolean().optional(),
});

export function createApp() {
  // Validate JWT secret early (fails fast in production if missing/weak).
  getJwtSecret();

  const app = express();
  const isProd = process.env.NODE_ENV === 'production';

  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  // Force HTTPS in production behind reverse proxies.
  app.use((req, res, next) => {
    if (isProd && req.headers['x-forwarded-proto'] === 'http' && req.headers.host) {
      return res.redirect(301, `https://${req.headers.host}${req.originalUrl}`);
    }
    next();
  });

  // Security headers on all responses.
  app.use((_req, res, next) => {
    if (isProd) {
      res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains; preload');
    }
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    res.setHeader('X-XSS-Protection', '0');
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https:; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'"
    );
    next();
  });

  // Block access to hidden/sensitive files such as .env or .git.
  app.use((req, res, next) => {
    const pathLower = req.path.toLowerCase();
    if (
      pathLower === '/.env' ||
      pathLower.startsWith('/.env.') ||
      pathLower.startsWith('/.git') ||
      pathLower.includes('/.env')
    ) {
      return res.status(404).json({ error: 'Not found.' });
    }
    next();
  });

  const allowedOrigins = getAllowedOrigins();
  app.use(
    cors({
      origin(origin, callback) {
        // Allow same-origin / server-to-server requests without an Origin header.
        if (!origin) return callback(null, true);
        const normalized = origin.replace(/\/+$/, '');
        if (allowedOrigins.includes(normalized)) {
          return callback(null, true);
        }
        return callback(new Error('Origin not allowed by CORS'));
      },
      credentials: true,
    })
  );

  app.use(express.json({ limit: '32kb' }));
  app.use(express.urlencoded({ extended: false, limit: '32kb' }));

  app.use((req, _res, next) => {
    req.cookies = {};
    if (req.headers.cookie) {
      req.headers.cookie.split(';').forEach((cookie) => {
        const idx = cookie.indexOf('=');
        if (idx > 0) {
          const key = cookie.slice(0, idx).trim();
          const val = cookie.slice(idx + 1).trim();
          try {
            req.cookies![key] = decodeURIComponent(val);
          } catch {
            req.cookies![key] = val;
          }
        }
      });
    }
    next();
  });

  // CSRF protection on all /api routes.
  app.use('/api', csrfProtection);

  // Auth & Admin routes
  app.use('/api/auth', authRouter);
  app.use('/api/admin', adminRouter);

  // Private AI chat (requires login)
  app.use('/api/chat', chatRouter);

  // Public catalog endpoints
  app.get('/api/equipment', (_request, response) => response.json({ equipment }));
  app.get('/api/ingredients', (_request, response) => {
    response.json({
      ingredients: ingredients.map(({ canonicalName, displayName }) => ({ canonicalName, displayName })),
    });
  });
  app.get('/api/recipes', (_request, response) => {
    return response.json({ recipes: getAllRecipes() });
  });
  app.get('/api/recipes/:id', (request, response) => {
    const idSchema = z.string().trim().min(1).max(80).regex(/^[a-z0-9-]+$/i);
    const parsedId = idSchema.safeParse(request.params.id);
    if (!parsedId.success) return response.status(400).json({ error: 'Invalid recipe ID.' });

    const recipe = getRecipe(parsedId.data);
    if (!recipe) return response.status(404).json({ error: 'Recipe not found.' });
    return response.json({
      recipe: {
        ...recipe,
        youtubeSearchUrl: `https://www.youtube.com/results?search_query=${encodeURIComponent(`${recipe.title} recipe`)}`,
      },
    });
  });

  // Private user profile endpoints — strictly scoped to req.user.userId
  app.get('/api/profile', requireAuth, async (request, response) => {
    const account = await AccountModel.findById(request.user!.userId).select('profile').lean();
    if (!account) return response.status(404).json({ error: 'Account not found.' });
    const hasProfile = Boolean(account.profile?.name && account.profile?.goal);
    return response.status(200).json({
      userId: request.user!.userId,
      profile: hasProfile ? account.profile : null,
    });
  });

  app.post('/api/profile', requireAuth, async (request, response) => {
    const parsed = profileSchema.safeParse(request.body);
    if (!parsed.success) {
      return response.status(400).json({ error: 'Please provide a name, goal, and valid equipment list.' });
    }
    const cleanProfile = {
      name: sanitizeText(parsed.data.name),
      goal: parsed.data.goal,
      equipment: parsed.data.equipment.map((item) => sanitizeText(item)).filter(Boolean),
    };
    await AccountModel.findByIdAndUpdate(
      request.user!.userId,
      { $set: { profile: cleanProfile } },
      { new: true }
    );
    return response.status(200).json({ userId: request.user!.userId, profile: cleanProfile });
  });

  // Private ingredient matching — requires login and uses only the authenticated user's profile
  app.post('/api/ingredients/match', requireAuth, async (request, response) => {
    const parsed = matchSchema.safeParse(request.body);
    if (!parsed.success) {
      return response.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid request.' });
    }

    const account = await AccountModel.findById(request.user!.userId).select('profile').lean();
    const saved = account?.profile;

    const result = matchRecipes({
      ingredients: parsed.data.ingredients.map((i) => sanitizeText(i)).filter(Boolean),
      equipment: parsed.data.equipment.length ? parsed.data.equipment : saved?.equipment ?? [],
      goal: parsed.data.goal ?? saved?.goal,
      maxMinutes: parsed.data.maxMinutes,
      vegetarian: parsed.data.vegetarian,
    });
    return response.json(result);
  });

  app.use((_request, response) => response.status(404).json({ error: 'Not found.' }));

  // Global error handler — never leak stack traces or internal errors in production.
  const errorHandler: ErrorRequestHandler = (err, _req, res, _next) => {
    if (!isProd) {
      console.error('Unhandled server error:', err);
    }
    if (err?.message === 'Origin not allowed by CORS') {
      return res.status(403).json({ error: 'CORS origin denied.' });
    }
    if (err?.type === 'entity.too.large') {
      return res.status(413).json({ error: 'Request payload too large.' });
    }
    return res.status(500).json({ error: 'Internal server error.' });
  };
  app.use(errorHandler);

  return app;
}

const isTestEnv = process.env.VITEST === 'true' || process.env.NODE_ENV === 'test';
if (!isTestEnv) {
  const port = Number(process.env.PORT) || 3001;
  const app = createApp();
  connectDB()
    .then(initializeMatching)
    .then(() => {
      app.listen(port, '0.0.0.0', () => console.log(`Cookai API listening on port ${port}`));
    })
    .catch((err) => {
      console.error('Startup failed:', err);
      process.exit(1);
    });
}
