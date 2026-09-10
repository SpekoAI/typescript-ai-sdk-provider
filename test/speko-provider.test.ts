import { LoadAPIKeyError, NoSuchModelError } from '@ai-sdk/provider';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createSpeko, speko } from '../src/speko-provider.js';

afterEach(() => {
  vi.unstubAllEnvs();
});

function pcmResponse(): Response {
  return new Response(new Uint8Array([1, 2]), {
    status: 200,
    headers: { 'content-type': 'audio/pcm;rate=24000' },
  });
}

describe('createSpeko', () => {
  it('creates v4 speech and transcription models', () => {
    const provider = createSpeko({ apiKey: 'sk_test' });

    expect(provider.specificationVersion).toBe('v4');
    expect(provider.speech('auto').specificationVersion).toBe('v4');
    expect(provider.speech('auto').provider).toBe('speko.speech');
    expect(provider.transcription('auto').specificationVersion).toBe('v4');
    expect(provider.transcription('auto').provider).toBe('speko.transcription');
  });

  it('aliases speech/speechModel and transcription/transcriptionModel', () => {
    const provider = createSpeko({ apiKey: 'sk_test' });

    expect(provider.speechModel).toBe(provider.speech);
    expect(provider.transcriptionModel).toBe(provider.transcription);
  });

  it('defaults the model id to auto', () => {
    const provider = createSpeko({ apiKey: 'sk_test' });

    expect(provider.speech().modelId).toBe('auto');
    expect(provider.transcription().modelId).toBe('auto');
  });

  it('throws NoSuchModelError for unsupported model types', () => {
    const provider = createSpeko({ apiKey: 'sk_test' });

    expect(() => provider.languageModel('gpt-x')).toThrow(NoSuchModelError);
    expect(() => provider.embeddingModel('embed-x')).toThrow(NoSuchModelError);
    expect(() => provider.imageModel('image-x')).toThrow(NoSuchModelError);
  });

  it('reads SPEKO_API_KEY from the environment', async () => {
    vi.stubEnv('SPEKO_API_KEY', 'sk_from_env');
    const fetchMock = vi.fn(async () => pcmResponse());
    const provider = createSpeko({ fetch: fetchMock as typeof globalThis.fetch });

    await provider.speech('auto').doGenerate({ text: 'hi', providerOptions: {} });

    const request = new Request(...(fetchMock.mock.calls[0] as [RequestInfo, RequestInit]));
    expect(request.headers.get('authorization')).toBe('Bearer sk_from_env');
  });

  it('fails lazily with LoadAPIKeyError when no key is configured', async () => {
    vi.stubEnv('SPEKO_API_KEY', undefined);
    const fetchMock = vi.fn(async () => pcmResponse());
    // Creating the provider (and the default instance import) must not throw.
    const provider = createSpeko({ fetch: fetchMock as typeof globalThis.fetch });
    expect(speko.specificationVersion).toBe('v4');

    await expect(
      provider.speech('auto').doGenerate({ text: 'hi', providerOptions: {} }),
    ).rejects.toSatisfy((error: unknown) => LoadAPIKeyError.isInstance(error));
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('honors baseURL (trailing slash stripped) and custom headers', async () => {
    const fetchMock = vi.fn(async () => pcmResponse());
    const provider = createSpeko({
      apiKey: 'sk_test',
      baseURL: 'https://staging.speko.dev/',
      headers: { 'x-org-tag': 'qa' },
      fetch: fetchMock as typeof globalThis.fetch,
    });

    await provider.speech('auto').doGenerate({ text: 'hi', providerOptions: {} });

    const [input, init] = fetchMock.mock.calls[0] as [RequestInfo, RequestInit];
    const request = new Request(input, init);
    expect(request.url).toBe('https://staging.speko.dev/v1/synthesize');
    expect(request.headers.get('x-org-tag')).toBe('qa');
  });
});
