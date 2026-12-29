import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getActiveConfig, loadSettings, saveSettings } from '../storage/settings';
import { openrouter } from './openrouter';
import { connectOpenRouter, resumeOpenRouter } from './openrouterAuth';

function storage() {
  const entries = new Map<string, string>();
  return {
    getItem: (key: string) => entries.get(key) ?? null,
    removeItem: (key: string) => entries.delete(key),
    setItem: (key: string, value: string) => entries.set(key, value),
  };
}

const origin = 'https://grammar.example';
const draft = 'Draft text 🚀';
const assign = vi.fn<(url: string) => void>();
const replaceState = vi.fn();
const request = vi.fn<typeof fetch>();

beforeEach(() => {
  vi.stubGlobal('location', { origin, pathname: '/', search: '', assign });
  vi.stubGlobal('history', { replaceState });
  vi.stubGlobal('localStorage', storage());
  vi.stubGlobal('sessionStorage', storage());
  vi.stubGlobal('fetch', request);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetAllMocks();
  vi.useRealTimers();
});

async function redirect(replaceId?: string) {
  await connectOpenRouter(draft, replaceId);
  const url = new URL(assign.mock.calls.at(-1)![0]);
  const callback = new URL(url.searchParams.get('callback_url')!);
  location.pathname = callback.pathname;
  location.search = '?code=test-code&state=' + url.searchParams.get('state');
  return url;
}

describe('OpenRouter OAuth', () => {
  it('uses S256, returns the draft, and activates a free router without waiting for a catalog', async () => {
    const other = {
      id: 'other',
      providerId: 'openai' as const,
      apiKey: 'existing',
      model: 'gpt',
      label: 'Other',
    };
    saveSettings({
      configs: [other],
      activeConfigId: other.id,
      theme: 'dark',
      systemPrompt: 'custom',
    });
    const url = await redirect();
    expect(url.origin + url.pathname).toBe('https://openrouter.ai/auth');
    expect(url.searchParams.get('callback_url')).toBe(origin + '/auth/openrouter');
    expect(url.searchParams.get('code_challenge_method')).toBe('S256');
    expect(url.searchParams.get('state')).toMatch(/^[\w-]{43}$/);
    expect(url.searchParams.has('code_verifier')).toBe(false);
    expect(decodeURIComponent(url.href)).not.toContain('Draft');
    request.mockResolvedValue(Response.json({ key: 'new-key' }));

    expect(await resumeOpenRouter()).toEqual({ text: draft });
    expect(replaceState).toHaveBeenCalledWith(null, '', '/');
    expect(replaceState.mock.invocationCallOrder[0]).toBeLessThan(
      request.mock.invocationCallOrder[0],
    );
    expect(request).toHaveBeenCalledTimes(1);
    const [endpoint, init] = request.mock.calls[0];
    expect(endpoint).toBe('https://openrouter.ai/api/v1/auth/keys');
    expect(init?.method).toBe('POST');
    const body = JSON.parse(String(init?.body));
    expect(body).toEqual({
      code: 'test-code',
      code_verifier: expect.stringMatching(/^[\w-]{43}$/),
      code_challenge_method: 'S256',
    });
    const digest = await crypto.subtle.digest(
      'SHA-256',
      new TextEncoder().encode(body.code_verifier),
    );
    expect(
      btoa(String.fromCharCode(...new Uint8Array(digest)))
        .replace(/\+/g, '-')
        .replace(/\//g, '_')
        .replace(/=+$/, ''),
    ).toBe(url.searchParams.get('code_challenge'));

    const settings = loadSettings();
    expect(settings).toMatchObject({ theme: 'dark', systemPrompt: 'custom' });
    expect(settings.configs[0]).toEqual(other);
    expect(getActiveConfig(settings)).toMatchObject({
      providerId: 'openrouter',
      model: 'openrouter/free',
      apiKey: 'new-key',
    });
    // Replay, even with the exact same URL and state, must not issue another request.
    expect((await resumeOpenRouter()).error).toBeTruthy();
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('reconnects in place and drops the old model cache', async () => {
    const old = {
      id: 'or',
      providerId: 'openrouter' as const,
      label: 'Personal',
      apiKey: 'old',
      model: 'paid',
      models: ['paid'],
      modelsFetchedAt: 1,
    };
    saveSettings({ configs: [old], activeConfigId: null });
    await redirect(old.id);
    request.mockResolvedValue(Response.json({ key: 'replacement' }));
    await resumeOpenRouter();
    expect(loadSettings().configs).toEqual([
      {
        id: 'or',
        providerId: 'openrouter',
        label: 'Personal',
        apiKey: 'replacement',
        model: 'openrouter/free',
      },
    ]);
  });

  it.each(['?error=access_denied', '?code=test-code', '?code=test-code&state=wrong', ''])(
    'does not exchange an incomplete or unsolicited redirect (%s)',
    async (query) => {
      await redirect();
      location.search = query;
      expect(await resumeOpenRouter()).toMatchObject({ text: draft, error: expect.any(String) });
      expect(request).not.toHaveBeenCalled();
      expect(replaceState).toHaveBeenCalledOnce();
      expect(loadSettings().configs).toEqual([]);
    },
  );

  it('rejects expired requests', async () => {
    vi.useFakeTimers();
    await redirect();
    vi.advanceTimersByTime(31 * 60 * 1000);
    expect(await resumeOpenRouter()).toMatchObject({ text: draft, error: expect.any(String) });
    expect(request).not.toHaveBeenCalled();
  });

  it('does not redirect if the verifier cannot be saved', async () => {
    vi.stubGlobal('sessionStorage', {
      setItem: () => {
        throw new Error('blocked');
      },
    });
    await expect(connectOpenRouter(draft)).rejects.toThrow('browser storage');
    expect(assign).not.toHaveBeenCalled();
  });

  it('does not overwrite a connection added in a different tab during sign-in', async () => {
    await redirect();
    const other = {
      id: 'other',
      providerId: 'openrouter' as const,
      apiKey: 'existing',
      model: 'custom',
      label: 'Other',
    };
    saveSettings({ configs: [other], activeConfigId: other.id });
    request.mockResolvedValue(Response.json({ key: 'new-key' }));
    expect((await resumeOpenRouter()).error).toContain('changed');
    expect(loadSettings().configs).toEqual([other]);
  });

  it('can start a fresh sign-in after a failed network request', async () => {
    const initial = await redirect();
    request.mockRejectedValueOnce(new TypeError('Network failed'));
    expect((await resumeOpenRouter()).error).toBeTruthy();
    const retry = await redirect();
    for (const field of ['state', 'code_challenge']) {
      expect(retry.searchParams.get(field)).not.toBe(initial.searchParams.get(field));
    }
    request.mockResolvedValue(Response.json({ key: 'new-key' }));
    expect((await resumeOpenRouter()).error).toBeUndefined();
    expect(getActiveConfig(loadSettings())?.apiKey).toBe('new-key');
  });

  it('restores the draft on Back and ignores other routes with a code parameter', async () => {
    await redirect();
    location.pathname = '/';
    expect(await resumeOpenRouter()).toEqual({ text: draft });
    expect(replaceState).not.toHaveBeenCalled();
    expect(request).not.toHaveBeenCalled();
  });

  it.each([
    Response.json({ key: '' }),
    Response.json({ error: 'private' }, { status: 403 }),
    new Response('invalid'),
  ])('keeps saved credentials and hides the response on exchange failure', async (response) => {
    const old = {
      id: 'or',
      providerId: 'openrouter' as const,
      label: 'Personal',
      apiKey: 'saved',
      model: 'paid',
    };
    saveSettings({ configs: [old], activeConfigId: old.id });
    await redirect(old.id);
    request.mockResolvedValue(response);
    const result = await resumeOpenRouter();
    expect(result.error).toContain('try again');
    expect(result.error).not.toContain('private');
    expect(loadSettings().configs).toEqual([old]);
  });
});

describe('OpenRouter catalog', () => {
  it.each([['paid'], ['paid', 'openrouter/free']])(
    'always includes the free router exactly once (catalog %#)',
    async (...ids) => {
      request.mockResolvedValue(Response.json({ data: ids.map((id) => ({ id })) }));
      const models = await openrouter.listModels({
        id: 'or',
        providerId: 'openrouter',
        label: 'OpenRouter',
        model: 'openrouter/free',
        apiKey: 'key',
      });
      expect(models).toEqual(['openrouter/free', 'paid']);
    },
  );
});
