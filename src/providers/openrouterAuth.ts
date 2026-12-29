import { shortId } from '../lib/id';
import { loadSettings, saveSettings } from '../storage/settings';
import { openrouter } from './openrouter';

const SESSION_KEY = 'grammar.openrouter.oauth.v1';
const CALLBACK_PATH = '/auth/openrouter';
const MAX_AGE_MS = 30 * 60 * 1000;

interface PendingAuth {
  state: string;
  verifier: string;
  startedAt: number;
  text: string;
  replaceId?: string;
}

export interface AuthResult {
  text?: string;
  error?: string;
}

function base64url(bytes: Uint8Array) {
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

export async function connectOpenRouter(text: string, replaceId?: string) {
  if (!crypto.subtle) throw new Error('OpenRouter sign-in requires HTTPS or localhost.');

  const verifier = base64url(crypto.getRandomValues(new Uint8Array(32)));
  const state = base64url(crypto.getRandomValues(new Uint8Array(32)));
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  const url = new URL('https://openrouter.ai/auth');
  url.search = new URLSearchParams({
    callback_url: location.origin + CALLBACK_PATH,
    code_challenge: base64url(new Uint8Array(hash)),
    code_challenge_method: 'S256',
    state,
    key_label: 'grammar.ctln.pw',
  }).toString();

  const pending: PendingAuth = { verifier, state, startedAt: Date.now(), text, replaceId };
  try {
    sessionStorage.setItem(SESSION_KEY, JSON.stringify(pending));
  } catch {
    throw new Error('Enable browser storage to connect with OpenRouter.');
  }
  location.assign(url.href);
}

function takePendingAuth(): PendingAuth | undefined {
  try {
    const raw = sessionStorage.getItem(SESSION_KEY);
    if (!raw) return;
    sessionStorage.removeItem(SESSION_KEY);
    const auth: PendingAuth = JSON.parse(raw);
    if (typeof auth.text === 'string' && auth.state && auth.verifier) return auth;
  } catch {
    // Missing or unreadable session data must never authorize an exchange.
  }
}

export function isOpenRouterCallback() {
  return location.pathname.replace(/\/$/, '') === CALLBACK_PATH;
}

// Consume the one-time code before mounting React, including in Strict Mode.
export async function resumeOpenRouter(): Promise<AuthResult> {
  const pending = takePendingAuth();
  const text = pending?.text;
  // The browser Back button can return to the app without a callback.
  if (!isOpenRouterCallback()) return { text };

  const params = new URLSearchParams(location.search);
  history.replaceState(null, '', '/');
  if (params.has('error') || !params.has('code')) {
    return { text, error: 'OpenRouter sign-in was cancelled. You can try again.' };
  }

  const code = params.get('code');
  if (
    !pending ||
    !code ||
    params.get('state') !== pending.state ||
    !Number.isFinite(pending.startedAt) ||
    Date.now() - pending.startedAt >= MAX_AGE_MS
  ) {
    return { text, error: 'Could not verify OpenRouter sign-in. Please reconnect in this tab.' };
  }

  let apiKey: string;
  try {
    const response = await fetch('https://openrouter.ai/api/v1/auth/keys', {
      method: 'POST',
      redirect: 'error',
      cache: 'no-store',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        code,
        code_verifier: pending.verifier,
        code_challenge_method: 'S256',
      }),
      signal: AbortSignal.timeout(20000),
    });
    if (!response.ok) throw new Error();
    const { key } = await response.json();
    if (typeof key !== 'string' || !key.trim()) throw new Error();
    apiKey = key.trim();
  } catch {
    return { text, error: 'Could not finish connecting to OpenRouter. Please try again.' };
  }

  const settings = loadSettings();
  const previous = settings.configs.find((c) => c.providerId === openrouter.id);
  if (previous?.id !== pending.replaceId) {
    return { text, error: 'OpenRouter settings changed during sign-in. Please reconnect.' };
  }
  const config = {
    id: previous?.id ?? shortId(),
    providerId: openrouter.id,
    label: previous?.label ?? openrouter.label,
    model: openrouter.defaultModel,
    apiKey,
  };
  try {
    saveSettings({
      ...settings,
      configs: previous
        ? settings.configs.map((c) => (c.id === previous.id ? config : c))
        : [...settings.configs, config],
      activeConfigId: config.id,
    });
  } catch {
    return {
      text,
      error: 'Could not save the OpenRouter key. Check browser storage and try again.',
    };
  }
  return { text };
}
