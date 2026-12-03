import { LoadAPIKeyError, LoadSettingError, NoSuchModelError } from '@ai-sdk/provider';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createSpeko, speko } from '../src/speko-provider.js';

afterEach(() => {
  vi.unstubAllEnvs();
});

function pcmResponse(): Response {
  return new Response(new Uint8Array([1, 2]), { status: 200 });
}

const call = (provider: ReturnType<typeof createSpeko>) =>
  provider.speech('auto').doGenerate({ text: 'hi', providerOptions: {} });

describe('createSpeko', () => {
  it('creates v4 speech and transcription models', () => {
    const provider = createSpeko({ apiKey: 'sk_speko_test' });

    expect(provider.specificationVersion).toBe('v4');
    expect(provider.speech('auto').specificationVersion).toBe('v4');
    expect(provider.speech('auto').provider).toBe('speko.speech');
    expect(provider.transcription('auto').specificationVersion).toBe('v4');
    expect(provider.transcription('auto').provider).toBe('speko.transcription');
  });

  it('aliases speech/speechModel and transcription/transcriptionModel', () => {
    const provider = createSpeko({ apiKey: 'sk_speko_test' });

    expect(provider.speechModel).toBe(provider.speech);
    expect(provider.transcriptionModel).toBe(provider.transcription);
  });

  it('defaults the model id to auto', () => {
    const provider = createSpeko({ apiKey: 'sk_speko_test' });

    expect(provider.speech().modelId).toBe('auto');
    expect(provider.transcription().modelId).toBe('auto');
  });

  it('throws NoSuchModelError for unsupported model types', () => {
    const provider = createSpeko({ apiKey: 'sk_speko_test' });

    expect(() => provider.languageModel('gpt-x')).toThrow(NoSuchModelError);
    expect(() => provider.embeddingModel('embed-x')).toThrow(NoSuchModelError);
    expect(() => provider.imageModel('image-x')).toThrow(NoSuchModelError);
  });

  it('reads SPEKO_API_KEY and SPEKO_ROUTER_URL from the environment', async () => {
    vi.stubEnv('SPEKO_API_KEY', 'sk_speko_from_env');
    vi.stubEnv('SPEKO_ROUTER_URL', 'https://router.env/');
    const fetchMock = vi.fn(async () => pcmResponse());
    const provider = createSpeko({ fetch: fetchMock as typeof globalThis.fetch });

    await call(provider);

    const request = new Request(...(fetchMock.mock.calls[0] as unknown as [RequestInfo, RequestInit]));
    expect(request.url).toBe('https://router.env/v1/tts/speech');
    expect(request.headers.get('authorization')).toBe('Bearer sk_speko_from_env');
  });

  it('fails lazily with LoadAPIKeyError when no key is configured', async () => {
    vi.stubEnv('SPEKO_API_KEY', undefined);
    const fetchMock = vi.fn(async () => pcmResponse());
    // Creating the provider (and the default instance import) must not throw.
    const provider = createSpeko({ baseURL: 'https://router.test', fetch: fetchMock as typeof globalThis.fetch });
    expect(speko.specificationVersion).toBe('v4');

    await expect(call(provider)).rejects.toSatisfy((error: unknown) => LoadAPIKeyError.isInstance(error));
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('refuses a key that is not a Speko API key, before any request', async () => {
    const fetchMock = vi.fn(async () => pcmResponse());
    const provider = createSpeko({
      apiKey: 'sk_live_old',
      baseURL: 'https://router.test',
      fetch: fetchMock as typeof globalThis.fetch,
    });

    await expect(call(provider)).rejects.toSatisfy((error: unknown) => LoadAPIKeyError.isInstance(error));
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('has no default host: a missing router URL fails before any request', async () => {
    vi.stubEnv('SPEKO_ROUTER_URL', undefined);
    const fetchMock = vi.fn(async () => pcmResponse());
    const provider = createSpeko({ apiKey: 'sk_speko_test', fetch: fetchMock as typeof globalThis.fetch });

    await expect(call(provider)).rejects.toSatisfy((error: unknown) => LoadSettingError.isInstance(error));
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('honors baseURL (trailing slash stripped) and custom headers', async () => {
    const fetchMock = vi.fn(async () => pcmResponse());
    const provider = createSpeko({
      apiKey: 'sk_speko_test',
      baseURL: 'https://router.test/',
      headers: { 'x-org-tag': 'qa' },
      fetch: fetchMock as typeof globalThis.fetch,
    });

    await call(provider);

    const [input, init] = fetchMock.mock.calls[0] as unknown as [RequestInfo, RequestInit];
    const request = new Request(input, init);
    expect(request.url).toBe('https://router.test/v1/tts/speech');
    expect(request.headers.get('x-org-tag')).toBe('qa');
  });
});

describe('router host and idempotency key', () => {
  it('refuses a blank or relative router host before any request', async () => {
    const fetch = vi.fn();
    const provider = createSpeko({ apiKey: 'sk_speko_test', baseURL: '/relative', fetch });
    await expect(
      provider.speech('auto').doGenerate({ text: 'hi', providerOptions: {} }),
    ).rejects.toThrow(/absolute http/);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('keeps a per-call Idempotency-Key and refuses one on the provider', async () => {
    const fetch = vi.fn(async () => new Response(new Uint8Array([0, 0]), { status: 200 }));
    const provider = createSpeko({ apiKey: 'sk_speko_test', baseURL: 'https://router.test', fetch });
    await provider
      .speech('auto')
      .doGenerate({ text: 'hi', outputFormat: 'pcm', providerOptions: {}, headers: { 'Idempotency-Key': 'mine' } });
    const headers = (fetch.mock.calls[0] as unknown as [string, RequestInit])[1].headers as Record<string, string>;
    expect(headers['idempotency-key']).toBe('mine');
    expect(Object.keys(headers).filter((name) => name.toLowerCase() === 'idempotency-key')).toHaveLength(1);

    const shared = createSpeko({
      apiKey: 'sk_speko_test',
      baseURL: 'https://router.test',
      headers: { 'Idempotency-Key': 'shared' },
      fetch,
    });
    await expect(
      shared.speech('auto').doGenerate({ text: 'hi', outputFormat: 'pcm', providerOptions: {} }),
    ).rejects.toThrow(/per call/);
  });

  it('does not let the AI SDK retry an unkeyed send that got no response', async () => {
    const fetch = vi.fn(async () => {
      throw new TypeError('fetch failed', { cause: new Error('ECONNRESET') });
    });
    const provider = createSpeko({ apiKey: 'sk_speko_test', baseURL: 'https://router.test', fetch });
    await expect(
      provider.speech('auto').doGenerate({ text: 'hi', outputFormat: 'pcm', providerOptions: {} }),
    ).rejects.toMatchObject({ isRetryable: false });
  });

  it('builds the endpoint from the parsed host and refuses a query in it', async () => {
    const fetch = vi.fn(async () => new Response(new Uint8Array([0, 0]), { status: 200 }));
    await createSpeko({ apiKey: 'sk_speko_test', baseURL: 'https://router.test/base/', fetch })
      .speech('auto')
      .doGenerate({ text: 'hi', outputFormat: 'pcm', providerOptions: {} });
    expect((fetch.mock.calls[0] as unknown as [string])[0]).toBe('https://router.test/base/v1/tts/speech');
    await expect(
      createSpeko({ apiKey: 'sk_speko_test', baseURL: 'https://router.test/?x=1', fetch })
        .speech('auto')
        .doGenerate({ text: 'hi', providerOptions: {} }),
    ).rejects.toThrow(/absolute http/);
  });
});

describe('retries and keys, round 3', () => {
  it('makes an unkeyed 5xx non-retryable and keeps a keyed one retryable', async () => {
    const fail = () =>
      Response.json({ error: { code: 'internal', message: 'boom', retryable: true, request_id: 'rreq_1' } }, { status: 500 });
    const fetch = vi.fn(async () => fail());
    const provider = createSpeko({ apiKey: 'sk_speko_test', baseURL: 'https://router.test', fetch });
    await expect(
      provider.speech('auto').doGenerate({ text: 'hi', providerOptions: {} }),
    ).rejects.toMatchObject({ isRetryable: false, statusCode: 500 });
    await expect(
      provider.speech('auto').doGenerate({ text: 'hi', providerOptions: {}, headers: { 'Idempotency-Key': 'op-1' } }),
    ).rejects.toMatchObject({ isRetryable: true });
  });

  it('refuses a blank per-call key before any request', async () => {
    const fetch = vi.fn();
    const provider = createSpeko({ apiKey: 'sk_speko_test', baseURL: 'https://router.test', fetch });
    await expect(
      provider.speech('auto').doGenerate({ text: 'hi', providerOptions: {}, headers: { 'Idempotency-Key': ' ' } }),
    ).rejects.toThrow(/blank/);
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe('retries, round 4', () => {
  it('keeps an unkeyed refusal from before admission retryable (draining task: no request_id)', async () => {
    const fetch = vi.fn(async () =>
      Response.json(
        { error: { code: 'provider_unavailable', message: 'this relay task is draining', retryable: true } },
        { status: 503 },
      ),
    );
    const provider = createSpeko({ apiKey: 'sk_speko_test', baseURL: 'https://router.test', fetch });
    await expect(
      provider.speech('auto').doGenerate({ text: 'hi', providerOptions: {} }),
    ).rejects.toMatchObject({ isRetryable: true, statusCode: 503 });
  });

  it('does not retry an unkeyed admitted failure (it has a request_id)', async () => {
    const fetch = vi.fn(async () =>
      Response.json(
        { error: { code: 'internal', message: 'boom', retryable: true, request_id: 'rreq_1' } },
        { status: 500 },
      ),
    );
    const provider = createSpeko({ apiKey: 'sk_speko_test', baseURL: 'https://router.test', fetch });
    await expect(
      provider.speech('auto').doGenerate({ text: 'hi', providerOptions: {} }),
    ).rejects.toMatchObject({ isRetryable: false });
  });
});
