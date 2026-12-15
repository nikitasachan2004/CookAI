import type { EquipmentItem, IngredientOption, Profile, RecipeDetail, RecipeListItem, RecipeSummary } from './types';

// Thin client for the COOKAI REST API used by the MVP screens.
const API_BASE = import.meta.env.VITE_API_URL ?? '/api';

const MUTATING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

function readCookie(name: string): string | null {
  if (typeof document === 'undefined') return null;
  const match = document.cookie
    .split(';')
    .map((c) => c.trim())
    .find((c) => c.startsWith(`${name}=`));
  return match ? decodeURIComponent(match.slice(name.length + 1)) : null;
}

async function ensureCsrfToken(): Promise<string | null> {
  const existing = readCookie('csrf_token');
  if (existing) return existing;
  try {
    const res = await fetch(`${API_BASE}/auth/csrf`, { credentials: 'include' });
    if (res.ok) {
      const data = await res.json();
      return data.csrfToken ?? readCookie('csrf_token');
    }
  } catch {
    // Ignore and let server reject if needed
  }
  return readCookie('csrf_token');
}

async function fetchJson<T>(path: string, options?: RequestInit): Promise<T> {
  const method = (options?.method ?? 'GET').toUpperCase();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(options?.headers as Record<string, string> | undefined),
  };

  if (MUTATING_METHODS.has(method)) {
    const csrfToken = await ensureCsrfToken();
    if (csrfToken) {
      headers['X-CSRF-Token'] = csrfToken;
    }
  }

  const response = await fetch(`${API_BASE}${path}`, {
    credentials: 'include',
    ...options,
    headers,
  });
  if (!response.ok) {
    const body = await response.json().catch(() => ({ error: 'Request failed' }));
    throw new Error(body.error || `Request failed with ${response.status}`);
  }
  if (response.status === 204) return {} as T;
  return response.json();
}

export function getEquipment() {
  return fetchJson<{ equipment: EquipmentItem[] }>('/equipment');
}

export function getIngredients() {
  return fetchJson<{ ingredients: IngredientOption[] }>('/ingredients');
}

export function getProfile() {
  return fetchJson<{ userId: string; profile: Profile | null }>('/profile');
}

export function saveProfile(profile: Profile) {
  return fetchJson<{ userId: string; profile: Profile }>('/profile', {
    method: 'POST',
    body: JSON.stringify(profile),
  });
}

export function matchRecipes(params: {
  ingredients: string[];
  equipment?: string[];
  goal?: string;
  maxMinutes?: number;
  vegetarian?: boolean;
}) {
  return fetchJson<{ total: number; recipes: RecipeSummary[] }>('/ingredients/match', {
    method: 'POST',
    body: JSON.stringify(params),
  });
}

export function getRecipe(id: string) {
  return fetchJson<{ recipe: RecipeDetail }>(`/recipes/${encodeURIComponent(id)}`);
}

export function getAllRecipes() {
  return fetchJson<{ recipes: RecipeListItem[] }>('/recipes');
}

export function checkAuth() {
  return fetchJson<{ userId: string; email: string; role?: string }>('/auth/me');
}

export function signup(email: string, password: string) {
  return fetchJson<{ userId: string; email: string; role?: string }>('/auth/signup', {
    method: 'POST',
    body: JSON.stringify({ email, password }),
  });
}

export function resendOtp(email: string) {
  return fetchJson('/auth/resend-otp', { method: 'POST', body: JSON.stringify({ email }) });
}

export function verifyOtp(email: string, code: string) {
  return fetchJson<{ setupToken: string }>('/auth/verify-otp', { method: 'POST', body: JSON.stringify({ email, code }) });
}

export function setPassword(email: string, setupToken: string, password: string) {
  return fetchJson<{ userId: string; email: string; role?: string }>('/auth/set-password', {
    method: 'POST',
    body: JSON.stringify({ email, setupToken, password }),
  });
}

export function login(email: string, password: string) {
  return fetchJson<{ userId: string; email: string; role?: string }>('/auth/login', {
    method: 'POST',
    body: JSON.stringify({ email, password }),
  });
}

export function forgotPassword(email: string) {
  return fetchJson<{ message: string }>('/auth/forgot-password', {
    method: 'POST',
    body: JSON.stringify({ email }),
  });
}

export function resetPassword(token: string, password: string) {
  return fetchJson<{ message: string }>('/auth/reset-password', {
    method: 'POST',
    body: JSON.stringify({ token, password }),
  });
}

export function logout() {
  return fetchJson('/auth/logout', { method: 'POST' });
}

export function sendChatMessage(messages: any[]) {
  return fetchJson<{ text: string }>('/chat', { method: 'POST', body: JSON.stringify({ messages }) });
}
