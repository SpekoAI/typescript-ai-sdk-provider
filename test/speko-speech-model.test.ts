import { APICallError } from '@ai-sdk/provider';
import { describe, expect, it, vi } from 'vitest';
import { createSpeko } from '../src/speko-provider.js';

const PCM = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]);

interface CapturedRequest {
  url: string;
  method: string | undefined;
  headers: Headers;
  body: unknown;
}

function createFetchMock(response: () => Response): {
  fetch: typeof globalThis.fetch;
  requests: CapturedRequest[];
} {
  const requests: CapturedRequest[] = [];
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init);
    requests.push({
      url: request.url,
      method: init?.method,
      headers: request.headers,
      body: typeof init?.body === 'string' ? JSON.parse(init.body) : init?.body,
    });
    return response();
  });
  return { fetch: fetchMock as typeof globalThis.fetch, requests };
}

function errorResponse(status: number, code: string, retryable: boolean): Response {
  return Response.json(
    { error: { code, message: 'Refused', hint: 'Do the thing', retryable, request_id: 'req_1' } },
    { status },
  );
}

function pcmResponse(headers: Record<string, string> = {}): Response {
  return new Response(PCM, {
    status: 200,
    headers: {
      'content-type': 'application/octet-stream',
      'speko-provider': 'cartesia',
      'speko-model': 'sonic-3.6',
      'speko-region': 'us-east-1',
      'speko-request-id': 'req_9',
      'speko-attempt-id': 'att_9',
      'speko-usage-characters': '17',
      ...headers,
    },
  });
}

function createModel(modelId = 'auto', response: () => Response = pcmResponse) {
  const { fetch, requests } = createFetchMock(response);
  const provider = createSpeko({ apiKey: 'sk_speko_test', baseURL: 'https://router.test', fetch });
  return { model: provider.speech(modelId), requests };
}

describe('SpekoSpeechModel.doGenerate', () => {
  it('posts the router speech body with auth and an idempotency key', async () => {
    const { model, requests } = createModel();

    const result = await model.doGenerate({
      text: 'Welcome to Speko.',
      voice: 'QtY3JBOUKEB5xzrRfOKc',
      language: 'en',
      providerOptions: {},
    });

    expect(requests).toHaveLength(1);
    const request = requests[0];
    expect(request?.url).toBe('https://router.test/v1/tts/speech');
    expect(request?.method).toBe('POST');
    expect(request?.headers.get('authorization')).toBe('Bearer sk_speko_test');
    expect(request?.headers.get('idempotency-key')).toMatch(/^[0-9a-f-]{36}$/);
    expect(request?.headers.get('user-agent')).toContain('@spekoai/ai-sdk-provider/');
    expect(request?.body).toEqual({
      input: 'Welcome to Speko.',
      audio: { encoding: 'pcm_s16le', sample_rate_hz: 24000, channels: 1 },
      voice: 'QtY3JBOUKEB5xzrRfOKc',
      language: 'en',
    });
    expect(result.warnings).toEqual([]);
  });

  it('wraps the PCM as WAV at the requested sample rate and reports the route', async () => {
    const { model } = createModel();

    const result = await model.doGenerate({
      text: 'hi',
      providerOptions: { speko: { sampleRate: 16000 } },
    });

    const audio = result.audio as Uint8Array;
    expect(new TextDecoder().decode(audio.slice(0, 4))).toBe('RIFF');
    expect(new DataView(audio.buffer).getUint32(24, true)).toBe(16000);
    expect(audio.slice(44)).toEqual(PCM);
    expect(result.response.modelId).toBe('cartesia/sonic-3.6');
    expect(result.providerMetadata?.['speko']).toEqual({
      provider: 'cartesia',
      model: 'sonic-3.6',
      region: 'us-east-1',
      attemptId: 'att_9',
      requestId: 'req_9',
      characters: 17,
      sampleRate: 16000,
      outputFormat: 'wav',
    });
  });

  it('returns raw PCM for outputFormat pcm', async () => {
    const { model } = createModel();
    const result = await model.doGenerate({ text: 'hi', outputFormat: 'pcm', providerOptions: {} });
    expect(result.audio).toEqual(PCM);
  });

  it('maps model id, objective, providers and vendor settings onto routing and options', async () => {
    const { model, requests } = createModel('auto-cheap');

    await model.doGenerate({
      text: 'hi',
      providerOptions: {
        speko: { providers: ['cartesia'], providerOptions: { cartesia: { speed: 1.1 } } },
      },
    });

    expect(requests[0]?.body).toMatchObject({
      routing: { mode: 'auto', objective: 'cost', allow_providers: ['cartesia'] },
      options: { provider_options: { cartesia: { speed: 1.1 } } },
    });
  });

  it('routes a provider/model id explicitly', async () => {
    const { model, requests } = createModel('cartesia/sonic-3.6');
    await model.doGenerate({ text: 'hi', providerOptions: {} });
    expect(requests[0]?.body).toMatchObject({
      routing: { mode: 'explicit', provider: 'cartesia', model: 'sonic-3.6' },
    });
  });

  it('warns on settings the router has no field for, and omits them', async () => {
    const { model, requests } = createModel();

    const result = await model.doGenerate({
      text: 'hi',
      speed: 1.2,
      instructions: 'Warmly.',
      language: 'auto',
      outputFormat: 'mp3',
      providerOptions: {},
    });

    expect(result.warnings.map((w) => (w as { feature: string }).feature).sort()).toEqual([
      'instructions',
      'language',
      'outputFormat',
      'speed',
    ]);
    expect(requests[0]?.body).toEqual({
      input: 'hi',
      audio: { encoding: 'pcm_s16le', sample_rate_hz: 24000, channels: 1 },
    });
  });

  it("turns the router's error envelope into an APICallError", async () => {
    const { model } = createModel('auto', () => errorResponse(402, 'insufficient_credit', false));

    const failure = model.doGenerate({ text: 'hi', providerOptions: {} });

    await expect(failure).rejects.toSatisfy((error: unknown) => {
      if (!APICallError.isInstance(error)) return false;
      return (
        error.statusCode === 402 &&
        error.isRetryable === false &&
        error.message === 'Refused (insufficient_credit): Do the thing'
      );
    });
  });

  it('marks a retryable router error as retryable when the call has its own key', async () => {
    const { model } = createModel('auto', () => errorResponse(409, 'request_in_progress', true));
    await expect(
      model.doGenerate({ text: 'hi', providerOptions: {}, headers: { 'Idempotency-Key': 'op-1' } }),
    ).rejects.toSatisfy(
      (error: unknown) => APICallError.isInstance(error) && error.isRetryable === true,
    );
  });
});

it('maps supported controls onto one explicitly selected vendor', async () => {
  const { model, requests } = createModel('cartesia/sonic-3.6');
  const response = await model.doGenerate({
    text: 'Book 2',
    speed: 2,
    providerOptions: { speko: { spokenForm: true } },
  });
  expect(requests[0]?.body).toMatchObject({
    options: { provider_options: { cartesia: { speed: 1.5, normalization: 'auto' } } },
  });
  expect(response.warnings).toEqual([expect.objectContaining({ feature: 'speed' })]);
});

it('maps neutral instructions to a native Gemini speech route', async () => {
  const { model, requests } = createModel('gemini/gemini-3.8-flash-lite-tts');
  const response = await model.doGenerate({ text: 'Hello', instructions: 'Warmly.\r\nSlowly.' });
  expect(requests[0]?.body).toMatchObject({
    options: { provider_options: { gemini: { instructions: 'Warmly.\nSlowly.' } } },
  });
  expect(response.warnings).toEqual([]);
});
