import { pcm16ToWav } from '../src/index.js';
import { APICallError, InvalidArgumentError } from '@ai-sdk/provider';
import { convertUint8ArrayToBase64 } from '@ai-sdk/provider-utils';
import { describe, expect, it, vi } from 'vitest';
import { createSpeko } from '../src/speko-provider.js';
import { pcmToWav } from '../src/wav.js';

// One second of 16 kHz mono s16le.
const WAV = pcmToWav(new Uint8Array(32000), { sampleRate: 16000 });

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

function okResponse(body: Record<string, unknown> = {}): Response {
  return Response.json(
    {
      text: 'hello world',
      segments: [{ text: 'hello world', start_ms: 0, end_ms: 900 }],
      route: { provider: 'deepgram', model: 'nova-3', region: 'us-east-1', attempt_id: 'att_1' },
      usage: { duration_ms: 1000 },
      ...body,
    },
    { headers: { 'speko-request-id': 'req_7' } },
  );
}

function createModel(modelId = 'auto', response: () => Response = () => okResponse()) {
  const { fetch, requests } = createFetchMock(response);
  const provider = createSpeko({ apiKey: 'sk_speko_test', baseURL: 'https://router.test', fetch });
  return { model: provider.transcription(modelId), requests };
}

async function parts(body: unknown) {
  const form = body as FormData;
  return {
    names: [...form.keys()],
    request: JSON.parse(await (form.get('request') as Blob).text()),
    audio: new Uint8Array(await (form.get('audio') as Blob).arrayBuffer()),
  };
}

describe('SpekoTranscriptionModel.doGenerate', () => {
  it('posts the request part, then the audio part, with auth and an idempotency key', async () => {
    const { model, requests } = createModel('deepgram/nova-3');

    await model.doGenerate({
      audio: WAV,
      mediaType: 'audio/wav',
      providerOptions: { speko: { language: 'es-MX' } },
    });

    const request = requests[0];
    expect(request?.url).toBe('https://router.test/v1/stt/transcriptions');
    expect(request?.headers.get('authorization')).toBe('Bearer sk_speko_test');
    expect(request?.headers.get('idempotency-key')).toMatch(/^[0-9a-f-]{36}$/);
    const { names, request: meta, audio } = await parts(request?.body);
    expect(names).toEqual(['request', 'audio']);
    expect(meta).toEqual({
      routing: { mode: 'explicit', provider: 'deepgram', model: 'nova-3' },
      language: 'es-MX',
    });
    expect(audio).toEqual(WAV);
  });

  it('sends an empty request part for plain auto', async () => {
    const { model, requests } = createModel();
    await model.doGenerate({ audio: WAV, mediaType: 'audio/wav', providerOptions: {} });
    expect((await parts(requests[0]?.body)).request).toEqual({});
  });

  it('accepts base64 audio', async () => {
    const { model, requests } = createModel();
    await model.doGenerate({ audio: convertUint8ArrayToBase64(WAV), mediaType: 'audio/wav', providerOptions: {} });
    expect((await parts(requests[0]?.body)).audio).toEqual(WAV);
  });

  it('maps the result, segments in seconds and the route', async () => {
    const { model } = createModel();

    const result = await model.doGenerate({
      audio: WAV,
      mediaType: 'audio/wav',
      providerOptions: { speko: { language: 'es-MX' } },
    });

    expect(result.text).toBe('hello world');
    expect(result.segments).toEqual([{ text: 'hello world', startSecond: 0, endSecond: 0.9 }]);
    expect(result.durationInSeconds).toBe(1);
    expect(result.language).toBe('es');
    expect(result.response.modelId).toBe('deepgram/nova-3');
    expect(result.providerMetadata?.['speko']).toEqual({
      provider: 'deepgram',
      model: 'nova-3',
      region: 'us-east-1',
      attemptId: 'att_1',
      requestId: 'req_7',
      confidence: null,
    });
  });

  it('uploads encoded containers unchanged and returns the measured confidence', async () => {
    const { model, requests } = createModel('auto', () => okResponse({ confidence: 0, usage: { duration_ms: 1250 } }));
    const audio = new Uint8Array([0x49, 0x44, 0x33, 4, 0, 0, 0, 0, 0, 0, 0, 0]);
    const result = await model.doGenerate({ audio, mediaType: 'audio/mpeg', providerOptions: {} });
    expect((await parts(requests[0]?.body)).audio).toEqual(audio);
    expect(result.durationInSeconds).toBe(1.25);
    expect(result.providerMetadata?.['speko']?.['confidence']).toBe(0);
  });

  it('refuses empty audio before any request', async () => {
    const { model, requests } = createModel();
    await expect(
      model.doGenerate({ audio: new Uint8Array(), mediaType: 'audio/wav', providerOptions: {} }),
    ).rejects.toSatisfy((error: unknown) => InvalidArgumentError.isInstance(error));
    expect(requests).toHaveLength(0);
  });

  it("turns the router's error envelope into an APICallError", async () => {
    const { model } = createModel('auto', () => errorResponse(400, 'capability_unsupported', false));
    await expect(
      model.doGenerate({ audio: WAV, mediaType: 'audio/wav', providerOptions: {} }),
    ).rejects.toSatisfy(
      (error: unknown) =>
        APICallError.isInstance(error) &&
        error.statusCode === 400 &&
        error.message === 'Refused (capability_unsupported): Do the thing',
    );
  });
});

it('accepts explicit PCM16 conversion and preserves reported segment attribution', async () => {
  const { model, requests } = createModel('auto', () => okResponse({
    segments: [{ text: 'salut', start_ms: 0, end_ms: 900, speaker: 'S1', language: 'fr' }],
    words: [{ text: 'salut', start_ms: 0, end_ms: 900, speaker: 'S1' }],
  }));
  const result = await model.doGenerate({
    audio: pcm16ToWav(new Int16Array(16000), { sampleRate: 16000 }),
    mediaType: 'audio/wav',
    providerOptions: { speko: { keywords: ['salut'], wordTimestamps: true, diarization: true } },
  });
  expect((await parts(requests[0]?.body)).audio).toEqual(WAV);
  expect(result.language).toBe('fr');
  expect(result.providerMetadata?.['speko']?.['segments']).toEqual([{ index: 0, speaker: 'S1', language: 'fr' }]);
  expect((await parts(requests[0]?.body)).request.options).toEqual({ keywords: ['salut'], word_timestamps: true, diarization: true });
  expect(result.providerMetadata?.['speko']?.['words']).toEqual([{ text: 'salut', startSecond: 0, endSecond: 0.9, speaker: 'S1' }]);
  expect(result.warnings).toEqual([]);
});
