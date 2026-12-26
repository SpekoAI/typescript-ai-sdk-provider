import { APICallError } from '@ai-sdk/provider';
import { convertUint8ArrayToBase64 } from '@ai-sdk/provider-utils';
import { describe, expect, it, vi } from 'vitest';
import { createSpeko } from '../src/speko-provider.js';
import { pcmToWav } from '../src/wav.js';

const AUDIO = new Uint8Array([9, 8, 7, 6, 5, 4]);

const SSE_OK = [
  'event: meta',
  'data: {"provider":"deepgram","model":"nova-3","failoverCount":0,"scoresRunId":"run_456"}',
  '',
  'event: transcript',
  'data: {"text":"hello world","isFinal":true,"confidence":0.93}',
  '',
  'event: done',
  'data: {"text":"hello world","provider":"deepgram","model":"nova-3","confidence":0.93,"failoverCount":0,"scoresRunId":"run_456"}',
  '',
  '',
].join('\n');

interface CapturedRequest {
  url: string;
  method: string | undefined;
  headers: Headers;
  body: Uint8Array;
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
      body: new Uint8Array(init?.body as Uint8Array),
    });
    return response();
  });
  return { fetch: fetchMock as typeof globalThis.fetch, requests };
}

function sseResponse(body = SSE_OK): Response {
  return new Response(body, {
    status: 200,
    headers: { 'content-type': 'text/event-stream' },
  });
}

function createModel(modelId = 'auto', response: () => Response = () => sseResponse()) {
  const { fetch, requests } = createFetchMock(response);
  const provider = createSpeko({ apiKey: 'sk_test_key', fetch });
  return { model: provider.transcription(modelId), requests };
}

describe('SpekoTranscriptionModel.doGenerate', () => {
  it('posts the raw audio to /v1/transcribe with intent headers', async () => {
    const { model, requests } = createModel();

    const result = await model.doGenerate({
      audio: AUDIO,
      mediaType: 'audio/mpeg',
      providerOptions: {},
    });

    expect(requests).toHaveLength(1);
    const request = requests[0];
    expect(request?.url).toBe('https://api.speko.dev/v1/transcribe');
    expect(request?.method).toBe('POST');
    expect(request?.headers.get('authorization')).toBe('Bearer sk_test_key');
    expect(request?.headers.get('content-type')).toBe('audio/mpeg');
    expect(JSON.parse(request?.headers.get('x-speko-intent') ?? '')).toEqual({ language: 'en' });
    expect(request?.headers.get('x-speko-constraints')).toBeNull();
    expect(request?.headers.get('x-speko-stt-options')).toBeNull();
    expect([...(request?.body ?? [])]).toEqual([...AUDIO]);

    expect(result.text).toBe('hello world');
    expect(result.language).toBe('en');
    // Encoded input: duration is not deterministic, so no fabricated timing.
    expect(result.durationInSeconds).toBeUndefined();
    expect(result.segments).toEqual([]);
    expect(result.warnings).toEqual([]);
    expect(result.response.modelId).toBe('deepgram/nova-3');
  });

  it('exposes routing metadata under providerMetadata.speko', async () => {
    const { model } = createModel();

    const result = await model.doGenerate({
      audio: AUDIO,
      mediaType: 'audio/mpeg',
      providerOptions: {},
    });

    expect(result.providerMetadata).toEqual({
      speko: {
        provider: 'deepgram',
        model: 'nova-3',
        confidence: 0.93,
        failoverCount: 0,
        scoresRunId: 'run_456',
      },
    });
  });

  it('maps providerOptions.speko to routing headers', async () => {
    const { model, requests } = createModel();

    await model.doGenerate({
      audio: AUDIO,
      mediaType: 'audio/wav',
      providerOptions: {
        speko: {
          language: 'es-MX',
          region: 'us-east4',
          optimizeFor: 'accuracy',
          providers: ['deepgram', 'assemblyai'],
          keywords: ['Speko', 'Vercel'],
          sttOptions: { language: 'multi' },
        },
      },
    });

    const headers = requests[0]?.headers;
    expect(JSON.parse(headers?.get('x-speko-intent') ?? '')).toEqual({
      language: 'es-MX',
      region: 'us-east4',
      optimizeFor: 'accuracy',
    });
    expect(JSON.parse(headers?.get('x-speko-constraints') ?? '')).toEqual({
      allowedProviders: { stt: ['deepgram', 'assemblyai'] },
    });
    expect(JSON.parse(headers?.get('x-speko-stt-options') ?? '')).toEqual({
      keywords: ['Speko', 'Vercel'],
      language: 'multi',
    });
  });

  it('pins provider/model ids as provider:model STT constraints', async () => {
    const { model, requests } = createModel('deepgram/nova-3');

    await model.doGenerate({ audio: AUDIO, mediaType: 'audio/mpeg', providerOptions: {} });

    expect(JSON.parse(requests[0]?.headers.get('x-speko-constraints') ?? '')).toEqual({
      allowedProviders: { stt: ['deepgram:nova-3'] },
    });
  });

  it('maps auto-quality to an accuracy intent', async () => {
    const { model, requests } = createModel('auto-quality');

    await model.doGenerate({ audio: AUDIO, mediaType: 'audio/mpeg', providerOptions: {} });

    expect(JSON.parse(requests[0]?.headers.get('x-speko-intent') ?? '')).toEqual({
      language: 'en',
      optimizeFor: 'accuracy',
    });
  });

  it('accepts base64 audio input', async () => {
    const { model, requests } = createModel();

    await model.doGenerate({
      audio: convertUint8ArrayToBase64(AUDIO),
      mediaType: 'audio/mpeg',
      providerOptions: {},
    });

    expect([...(requests[0]?.body ?? [])]).toEqual([...AUDIO]);
  });

  it('derives duration and a whole-transcript segment from WAV input', async () => {
    // 2 seconds of 16 kHz mono s16le.
    const wav = pcmToWav(new Uint8Array(64000), { sampleRate: 16000 });
    const { model } = createModel();

    const result = await model.doGenerate({
      audio: wav,
      mediaType: 'audio/wav',
      providerOptions: {},
    });

    expect(result.durationInSeconds).toBe(2);
    expect(result.segments).toEqual([{ text: 'hello world', startSecond: 0, endSecond: 2 }]);
  });

  it('warns about a cut transcript and claims no segment for it', async () => {
    const body = SSE_OK.replace(
      /\}\n\n$/,
      ',"warnings":[null,{"kind":"transcript_truncated","provider":"gemini","model":"gemini-3.5-transcribe"}]}\n\n',
    );
    const { model } = createModel('auto', () => sseResponse(body));

    const result = await model.doGenerate({
      audio: pcmToWav(new Uint8Array(64000), { sampleRate: 16000 }),
      mediaType: 'audio/wav',
      providerOptions: {},
    });

    expect(result.text).toBe('hello world');
    expect(result.segments).toEqual([]);
    expect(result.warnings).toEqual([
      { type: 'other', message: expect.stringContaining('stopped before the audio ended') },
    ]);
  });

  it('throws APICallError when the stream reports an error event', async () => {
    const sse = [
      'event: error',
      'data: {"error":"All providers failed","code":"ALL_PROVIDERS_FAILED"}',
      '',
      '',
    ].join('\n');
    const { model } = createModel('auto', () => sseResponse(sse));

    await expect(
      model.doGenerate({ audio: AUDIO, mediaType: 'audio/mpeg', providerOptions: {} }),
    ).rejects.toSatisfy(
      (error: unknown) =>
        APICallError.isInstance(error) && error.message === 'All providers failed',
    );
  });

  it('throws APICallError on a malformed done event', async () => {
    const sse = ['event: done', 'data: {"provider":"deepgram"}', '', ''].join('\n');
    const { model } = createModel('auto', () => sseResponse(sse));

    await expect(
      model.doGenerate({ audio: AUDIO, mediaType: 'audio/mpeg', providerOptions: {} }),
    ).rejects.toSatisfy(
      (error: unknown) =>
        APICallError.isInstance(error) &&
        error.message === 'Speko transcription stream sent a malformed done event',
    );
  });

  it('uses a non-JSON error payload as the error message', async () => {
    const sse = ['event: error', 'data: upstream exploded', '', ''].join('\n');
    const { model } = createModel('auto', () => sseResponse(sse));

    await expect(
      model.doGenerate({ audio: AUDIO, mediaType: 'audio/mpeg', providerOptions: {} }),
    ).rejects.toSatisfy(
      (error: unknown) => APICallError.isInstance(error) && error.message === 'upstream exploded',
    );
  });

  it('reports language undefined for three-letter primary subtags', async () => {
    const { model } = createModel();

    const result = await model.doGenerate({
      audio: AUDIO,
      mediaType: 'audio/mpeg',
      providerOptions: { speko: { language: 'yue' } },
    });

    expect(result.language).toBeUndefined();
  });

  it('throws APICallError when the stream ends without a done event', async () => {
    const sse = ['event: transcript', 'data: {"text":"partial","isFinal":false}', '', ''].join(
      '\n',
    );
    const { model } = createModel('auto', () => sseResponse(sse));

    await expect(
      model.doGenerate({ audio: AUDIO, mediaType: 'audio/mpeg', providerOptions: {} }),
    ).rejects.toSatisfy(
      (error: unknown) =>
        APICallError.isInstance(error) &&
        error.message === 'Speko transcription stream ended without a done event',
    );
  });

  it('maps HTTP errors to APICallError with the server message', async () => {
    const { model } = createModel('auto', () =>
      Response.json({ error: 'Invalid API key' }, { status: 401 }),
    );

    await expect(
      model.doGenerate({ audio: AUDIO, mediaType: 'audio/mpeg', providerOptions: {} }),
    ).rejects.toSatisfy(
      (error: unknown) =>
        APICallError.isInstance(error) &&
        error.message === 'Invalid API key' &&
        error.statusCode === 401,
    );
  });
});
