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

function pcmResponse(headers: Record<string, string> = {}): Response {
  return new Response(PCM, {
    status: 200,
    headers: {
      'content-type': 'audio/pcm;rate=24000',
      'x-speko-provider': 'elevenlabs',
      'x-speko-model': 'eleven_flash_v2_5',
      'x-speko-failover-count': '0',
      'x-speko-scores-run-id': 'run_123',
      ...headers,
    },
  });
}

function createModel(modelId = 'auto', response: () => Response = pcmResponse) {
  const { fetch, requests } = createFetchMock(response);
  const provider = createSpeko({ apiKey: 'sk_test_key', fetch });
  return { model: provider.speech(modelId), requests };
}

describe('SpekoSpeechModel.doGenerate', () => {
  it('posts to /v1/synthesize with auth and maps the request body', async () => {
    const { model, requests } = createModel();

    const result = await model.doGenerate({
      text: 'Welcome to Speko.',
      voice: 'QtY3JBOUKEB5xzrRfOKc',
      speed: 1.2,
      instructions: 'Speak warmly.',
      language: 'en',
      providerOptions: {},
    });

    expect(requests).toHaveLength(1);
    const request = requests[0];
    expect(request?.url).toBe('https://api.speko.dev/v1/synthesize');
    expect(request?.method).toBe('POST');
    expect(request?.headers.get('authorization')).toBe('Bearer sk_test_key');
    expect(request?.headers.get('user-agent')).toContain('@spekoai/ai-sdk-provider/');
    expect(request?.body).toEqual({
      text: 'Welcome to Speko.',
      intent: { language: 'en' },
      voice: 'QtY3JBOUKEB5xzrRfOKc',
      speed: 1.2,
      instructions: 'Speak warmly.',
    });
    expect(result.warnings).toEqual([]);
  });

  it('wraps the raw PCM into a WAV container with the reported sample rate', async () => {
    const { model } = createModel();

    const result = await model.doGenerate({ text: 'hi', providerOptions: {} });

    const audio = result.audio as Uint8Array;
    const view = new DataView(audio.buffer, audio.byteOffset, audio.byteLength);
    expect(audio.byteLength).toBe(44 + PCM.byteLength);
    expect(String.fromCharCode(...audio.slice(0, 4))).toBe('RIFF');
    expect(String.fromCharCode(...audio.slice(8, 12))).toBe('WAVE');
    expect(view.getUint16(22, true)).toBe(1); // mono
    expect(view.getUint32(24, true)).toBe(24000); // sample rate from content-type
    expect(view.getUint16(34, true)).toBe(16); // s16le
    expect(view.getUint32(40, true)).toBe(PCM.byteLength);
    expect([...audio.slice(44)]).toEqual([...PCM]);
  });

  it('honors a 48 kHz content type', async () => {
    const { model } = createModel('auto', () =>
      pcmResponse({ 'content-type': 'audio/pcm;rate=48000' }),
    );

    const result = await model.doGenerate({ text: 'hi', providerOptions: {} });

    const audio = result.audio as Uint8Array;
    const view = new DataView(audio.buffer, audio.byteOffset, audio.byteLength);
    expect(view.getUint32(24, true)).toBe(48000);
    expect(view.getUint32(28, true)).toBe(96000);
  });

  it('returns raw PCM when outputFormat is pcm', async () => {
    const { model } = createModel();

    const result = await model.doGenerate({
      text: 'hi',
      outputFormat: 'pcm',
      providerOptions: {},
    });

    expect([...(result.audio as Uint8Array)]).toEqual([...PCM]);
    expect(result.warnings).toEqual([]);
  });

  it('warns on unsupported output formats and falls back to WAV', async () => {
    const { model } = createModel();

    const result = await model.doGenerate({
      text: 'hi',
      outputFormat: 'mp3',
      providerOptions: {},
    });

    expect(result.warnings).toEqual([
      expect.objectContaining({ type: 'unsupported', feature: 'outputFormat' }),
    ]);
    expect(String.fromCharCode(...(result.audio as Uint8Array).slice(0, 4))).toBe('RIFF');
  });

  it('warns on language auto and defaults to en', async () => {
    const { model, requests } = createModel();

    const result = await model.doGenerate({
      text: 'hi',
      language: 'auto',
      providerOptions: {},
    });

    expect(result.warnings).toEqual([
      expect.objectContaining({ type: 'unsupported', feature: 'language' }),
    ]);
    expect((requests[0]?.body as { intent: { language: string } }).intent.language).toBe('en');
  });

  it('clamps out-of-range speed with a warning', async () => {
    const { model, requests } = createModel();

    const result = await model.doGenerate({
      text: 'hi',
      speed: 5,
      providerOptions: {},
    });

    expect(result.warnings).toEqual([
      expect.objectContaining({ type: 'unsupported', feature: 'speed' }),
    ]);
    expect((requests[0]?.body as { speed: number }).speed).toBe(2);
  });

  it('maps a provider/model id to a TTS pin plus model override', async () => {
    const { model, requests } = createModel('elevenlabs/eleven_multilingual_v2');

    await model.doGenerate({ text: 'hi', providerOptions: {} });

    expect(requests[0]?.body).toEqual(
      expect.objectContaining({
        model: 'eleven_multilingual_v2',
        constraints: { allowedProviders: { tts: ['elevenlabs'] } },
      }),
    );
  });

  it('maps auto-fast to a latency intent', async () => {
    const { model, requests } = createModel('auto-fast');

    await model.doGenerate({ text: 'hi', providerOptions: {} });

    expect((requests[0]?.body as { intent: { optimizeFor: string } }).intent.optimizeFor).toBe(
      'latency',
    );
  });

  it('applies providerOptions.speko routing controls', async () => {
    const { model, requests } = createModel('auto-fast');

    await model.doGenerate({
      text: 'hola',
      providerOptions: {
        speko: {
          language: 'es-MX',
          region: 'us-east4',
          optimizeFor: 'accuracy',
          providers: ['cartesia', 'elevenlabs'],
          model: 'sonic-2',
          spokenForm: true,
        },
      },
    });

    expect(requests[0]?.body).toEqual({
      text: 'hola',
      intent: { language: 'es-MX', region: 'us-east4', optimizeFor: 'accuracy' },
      model: 'sonic-2',
      spokenForm: true,
      constraints: { allowedProviders: { tts: ['cartesia', 'elevenlabs'] } },
    });
  });

  it('exposes routing metadata under providerMetadata.speko', async () => {
    const { model } = createModel();

    const result = await model.doGenerate({ text: 'hi', providerOptions: {} });

    expect(result.providerMetadata).toEqual({
      speko: {
        provider: 'elevenlabs',
        model: 'eleven_flash_v2_5',
        contentType: 'audio/pcm;rate=24000',
        sampleRate: 24000,
        outputFormat: 'wav',
        failoverCount: 0,
        scoresRunId: 'run_123',
      },
    });
    expect(result.response.modelId).toBe('elevenlabs/eleven_flash_v2_5');
  });

  it('maps API errors to APICallError with the server message', async () => {
    const { model } = createModel('auto', () =>
      Response.json(
        { error: 'No TTS provider available for language=xx', code: 'NO_PROVIDER_AVAILABLE' },
        { status: 400 },
      ),
    );

    await expect(model.doGenerate({ text: 'hi', providerOptions: {} })).rejects.toSatisfy(
      (error: unknown) =>
        APICallError.isInstance(error) &&
        error.message === 'No TTS provider available for language=xx' &&
        error.statusCode === 400,
    );
  });
});
