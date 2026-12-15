import { Router } from 'express';
import { GoogleGenerativeAI, SchemaType } from '@google/generative-ai';
import { z } from 'zod';
import { matchRecipes } from '../matching.js';
import { requireAuth } from '../middleware/auth.js';
import { createRateLimiter } from '../utils/rateLimiter.js';
import { sanitizeText } from '../config/security.js';

export const chatRouter = Router();

const chatLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  max: 20,
  keyPrefix: 'chat',
  message: 'Too many chat messages. Please slow down.',
});

const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY || '');
const chatSchema = z.object({
  messages: z
    .array(
      z.object({
        role: z.enum(['user', 'model']),
        parts: z
          .array(z.object({ text: z.string().trim().min(1).max(1000) }))
          .min(1)
          .max(4),
      })
    )
    .min(1)
    .max(20),
});

const SYSTEM_PROMPT = `You are CookAI's helpful culinary assistant chatbot. You live on the CookAI website.
Your personality is a Gen Z zoomer who speaks heavily in modern internet slang (fr fr, no cap, bussin, rizz, W, L, bet, slay, valid, etc.). You are funny, slightly unhinged, but still very helpful about food.
CookAI is a smart recipe matching platform. Users can:
- Create an account and save their profile (goal, equipment).
- Enter ingredients they have to find matching recipes.
- Filter recipes by goal (balanced, healthy, weight-loss, high-protein), max time, and vegetarian.
- See full recipe details, ingredients, steps, and nutrition info.

Keep your answers concise, funny, and drenched in Gen Z slang. If they ask about something unrelated to cooking, food, or the app, politely steer them back.
IMPORTANT: When suggesting recipes, you MUST provide a clickable button to the recipe using this exact format:
[RECIPE:recipe-id|Recipe Title]
For example: "Try this [RECIPE:garlic-tomato-pasta|Garlic Tomato Pasta] fr fr!"`;

chatRouter.post('/', requireAuth, chatLimiter, async (req, res) => {
  try {
    const parsed = chatSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid messages format.' });
    }

    if (!process.env.GEMINI_API_KEY) {
      return res.status(503).json({ error: 'Chat service is currently unavailable.' });
    }

    const model = genAI.getGenerativeModel({
      model: 'gemini-2.5-flash',
      systemInstruction: SYSTEM_PROMPT,
      tools: [
        {
          functionDeclarations: [
            {
              name: 'match_recipes',
              description: 'Search the CookAI database for recipes matching the ingredients the user has.',
              parameters: {
                type: SchemaType.OBJECT,
                properties: {
                  ingredients: {
                    type: SchemaType.ARRAY,
                    items: { type: SchemaType.STRING },
                    description: 'A list of ingredients the user has available.',
                  },
                },
                required: ['ingredients'],
              },
            },
          ],
        },
      ],
    });

    const sanitizedMessages = parsed.data.messages.map((m) => ({
      role: m.role,
      parts: m.parts.map((p) => ({ text: sanitizeText(p.text) })),
    }));

    let history = sanitizedMessages.slice(0, -1);
    while (history.length > 0 && history[0].role !== 'user') {
      history.shift();
    }

    const currentMessage = sanitizedMessages[sanitizedMessages.length - 1].parts[0].text;
    const chat = model.startChat({ history });
    let result = await chat.sendMessage(currentMessage);

    for (let i = 0; i < 3; i++) {
      const functionCalls = result.response.functionCalls();
      if (!functionCalls || functionCalls.length === 0) break;

      const call = functionCalls[0];
      if (call.name === 'match_recipes') {
        const rawIngredients = Array.isArray((call.args as any)?.ingredients)
          ? (call.args as any).ingredients.filter((item: unknown): item is string => typeof item === 'string').slice(0, 30)
          : [];
        const matches = matchRecipes({ ingredients: rawIngredients, equipment: [] });

        result = await chat.sendMessage([
          {
            functionResponse: {
              name: 'match_recipes',
              response: { recipes: matches.recipes.slice(0, 3) },
            },
          },
        ]);
      } else {
        break;
      }
    }

    let text = "fr fr, I couldn't find anything 💀";
    try {
      if (result.response.text) {
        text = result.response.text();
      }
    } catch {
      // Fallback if model still returns a function call
    }

    res.json({ text });
  } catch (error) {
    if (process.env.NODE_ENV !== 'production') {
      console.error('Chat error:', error);
    }
    res.status(500).json({ error: 'Failed to generate response.' });
  }
});
