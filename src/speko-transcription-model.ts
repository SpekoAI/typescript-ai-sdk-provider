import { APICallError, type SharedV4Warning, type TranscriptionModelV4 } from '@ai-sdk/provider';
import {
  combineHeaders,
  convertBase64ToUint8Array,
  extractResponseHeaders,
  parseProviderOptions,
  postToApi,
  type ResponseHandler,
} from '@ai-sdk/provider-utils';
import type {
  SpekoConstraints,
  SpekoIntent,
  SpekoSttOptions,
  SpekoTranscribeDoneEvent,
  SpekoTranscribeErrorEvent,
} from './speko-api-types.js';
import type { SpekoConfig } from './speko-config.js';
import { spekoFailedResponseHandler } from './speko-error.js';
import { parseModelId, type SpekoModelId } from './speko-model-id.js';
import { spekoTranscriptionProviderOptionsSchema } from './speko-options.js';
import { parsePcmSampleRate, wavDurationInSeconds } from './wav.js';

const DEFAULT_LANGUAGE = 'en';

const TRUNCATED_MESSAGE =
  'The provider stopped before the audio ended. The text covers only the start of the recording.';

type TranscriptionModelV4DoGenerateResult = Awaited<ReturnType<TranscriptionModelV4['doGenerate']>>;

export class SpekoTranscriptionModel implements TranscriptionModelV4 {
  readonly specificationVersion = 'v4';

  get provider(): string {
    return this.config.provider;
  }

  constructor(
    readonly modelId: SpekoModelId,
    private readonly config: SpekoConfig,
  ) {}

  private async getArgs({
    audio,
    mediaType,
    providerOptions,
  }: Parameters<TranscriptionModelV4['doGenerate']>[0]) {
    const warnings: SharedV4Warning[] = [];

    const parsedId = parseModelId(this.modelId);
    const spekoOptions = await parseProviderOptions({
      provider: 'speko',
      providerOptions,
      schema: spekoTranscriptionProviderOptionsSchema,
    });

    const language = spekoOptions?.language ?? DEFAULT_LANGUAGE;
    const optimizeFor = spekoOptions?.optimizeFor ?? parsedId.optimizeFor;
    // A `provider/model` id pins both: the server accepts `provider:model`
    // entries in the STT allow-list.
    const pinnedEntry =
      parsedId.provider !== undefined
        ? parsedId.model !== undefined
          ? `${parsedId.provider}:${parsedId.model}`
          : parsedId.provider
        : undefined;
    const allowedProviders =
      spekoOptions?.providers ?? (pinnedEntry !== undefined ? [pinnedEntry] : undefined);

    const intent: SpekoIntent = {
      language,
      ...(spekoOptions?.region !== undefined && { region: spekoOptions.region }),
      ...(optimizeFor !== undefined && { optimizeFor }),
    };
    const constraints: SpekoConstraints | undefined =
      allowedProviders !== undefined ? { allowedProviders: { stt: allowedProviders } } : undefined;
    const keywords =
      spekoOptions?.keywords !== undefined && spekoOptions.keywords.length > 0
        ? spekoOptions.keywords
        : undefined;
    const sttLanguage = spekoOptions?.sttOptions?.language;
    const sttOptions: SpekoSttOptions | undefined =
      keywords !== undefined || sttLanguage !== undefined
        ? {
            ...(keywords !== undefined && { keywords }),
            ...(sttLanguage !== undefined && { language: sttLanguage }),
          }
        : undefined;

    const requestHeaders: Record<string, string> = {
      'content-type': mediaType,
      'x-speko-intent': JSON.stringify(intent),
      ...(constraints !== undefined && {
        'x-speko-constraints': JSON.stringify(constraints),
      }),
      ...(sttOptions !== undefined && {
        'x-speko-stt-options': JSON.stringify(sttOptions),
      }),
    };

    const audioBytes = typeof audio === 'string' ? convertBase64ToUint8Array(audio) : audio;

    return {
      audioBytes,
      requestHeaders,
      requestValues: { intent, constraints },
      language,
      warnings,
    };
  }

  async doGenerate(
    options: Parameters<TranscriptionModelV4['doGenerate']>[0],
  ): Promise<TranscriptionModelV4DoGenerateResult> {
    const currentDate = this.config._internal?.currentDate?.() ?? new Date();
    const { audioBytes, requestHeaders, requestValues, language, warnings } =
      await this.getArgs(options);

    const { value: done, responseHeaders } = await postToApi({
      url: this.config.url({ path: '/v1/transcribe', modelId: this.modelId }),
      headers: combineHeaders(this.config.headers(), options.headers, requestHeaders),
      body: {
        content: audioBytes,
        values: requestValues,
      },
      failedResponseHandler: spekoFailedResponseHandler,
      successfulResponseHandler: createSseTranscriptionResponseHandler(),
      abortSignal: options.abortSignal,
      fetch: this.config.fetch,
    });

    // The one-shot endpoint reports no per-word timing yet. When the input
    // container makes the audio duration deterministic (WAV header or raw
    // PCM with an explicit rate), report it and one whole-transcript segment.
    const durationInSeconds = audioDurationInSeconds(audioBytes, options.mediaType);
    const truncated =
      done.warnings?.some((warning) => warning.kind === 'transcript_truncated') ?? false;
    // A cut transcript covers less than the audio, so it gets no segment.
    const segments =
      durationInSeconds !== undefined && done.text.length > 0 && !truncated
        ? [{ text: done.text, startSecond: 0, endSecond: durationInSeconds }]
        : [];

    return {
      text: done.text,
      segments,
      language: primaryLanguageSubtag(language),
      durationInSeconds,
      warnings: truncated ? [...warnings, { type: 'other', message: TRUNCATED_MESSAGE }] : warnings,
      response: {
        timestamp: currentDate,
        modelId: `${done.provider}/${done.model}`,
        headers: responseHeaders,
      },
      providerMetadata: {
        speko: {
          provider: done.provider,
          model: done.model,
          confidence: done.confidence ?? null,
          failoverCount: done.failoverCount,
          scoresRunId: done.scoresRunId ?? null,
        },
      },
    };
  }
}

/**
 * `/v1/transcribe` responds `200 text/event-stream` and reports terminal
 * failures as an in-stream `error` event. This handler drains the stream,
 * throws on `error`, and resolves with the final `done` payload.
 */
function createSseTranscriptionResponseHandler(): ResponseHandler<SpekoTranscribeDoneEvent> {
  return async ({ response, url, requestBodyValues }) => {
    const responseHeaders = extractResponseHeaders(response);
    const body = await response.text();

    let done: SpekoTranscribeDoneEvent | undefined;
    for (const { event, data } of parseSseEvents(body)) {
      if (event === 'error') {
        throw new APICallError({
          message: errorEventMessage(data),
          url,
          requestBodyValues,
          statusCode: response.status,
          responseHeaders,
          responseBody: body,
          isRetryable: false,
          data,
        });
      }
      if (event === 'done') {
        const parsed = parseDoneEvent(data);
        if (parsed === undefined) {
          throw new APICallError({
            message: 'Speko transcription stream sent a malformed done event',
            url,
            requestBodyValues,
            statusCode: response.status,
            responseHeaders,
            responseBody: body,
            isRetryable: false,
            data,
          });
        }
        done = parsed;
      }
    }

    if (done === undefined) {
      throw new APICallError({
        message: 'Speko transcription stream ended without a done event',
        url,
        requestBodyValues,
        statusCode: response.status,
        responseHeaders,
        responseBody: body,
        isRetryable: true,
      });
    }

    return { value: done, rawValue: body, responseHeaders };
  };
}

/**
 * Structurally validates a `done` SSE payload so a malformed server
 * response surfaces as `APICallError`, not a downstream `TypeError`.
 */
function parseDoneEvent(data: unknown): SpekoTranscribeDoneEvent | undefined {
  if (typeof data !== 'object' || data === null) return undefined;
  const record = data as Record<string, unknown>;
  if (typeof record['text'] !== 'string') return undefined;
  return {
    text: record['text'],
    provider: typeof record['provider'] === 'string' ? record['provider'] : 'unknown',
    model: typeof record['model'] === 'string' ? record['model'] : 'unknown',
    confidence:
      typeof record['confidence'] === 'number' && Number.isFinite(record['confidence'])
        ? record['confidence']
        : null,
    failoverCount:
      typeof record['failoverCount'] === 'number' && Number.isFinite(record['failoverCount'])
        ? record['failoverCount']
        : 0,
    scoresRunId: typeof record['scoresRunId'] === 'string' ? record['scoresRunId'] : null,
    ...(Array.isArray(record['warnings']) && {
      warnings: record['warnings'].filter((warning) => typeof warning?.kind === 'string'),
    }),
  };
}

function errorEventMessage(data: unknown): string {
  if (typeof data === 'object' && data !== null) {
    const error = (data as SpekoTranscribeErrorEvent).error;
    if (typeof error === 'string' && error.length > 0) return error;
  }
  if (typeof data === 'string' && data.length > 0) return data;
  return 'Speko transcription failed';
}

function parseSseEvents(body: string): Array<{ event: string; data: unknown }> {
  const events: Array<{ event: string; data: unknown }> = [];

  for (const block of body.split(/\n\n|\r\n\r\n/)) {
    if (!block.trim()) continue;

    let event = 'message';
    const dataLines: string[] = [];
    for (const line of block.split(/\r?\n/)) {
      if (line.startsWith('event:')) {
        event = line.slice('event:'.length).trim();
      } else if (line.startsWith('data:')) {
        dataLines.push(line.slice('data:'.length).trimStart());
      }
    }

    const rawData = dataLines.join('\n');
    let data: unknown = rawData;
    try {
      data = JSON.parse(rawData);
    } catch {
      // Keep non-JSON SSE payloads as strings.
    }
    events.push({ event, data });
  }

  return events;
}

function audioDurationInSeconds(audio: Uint8Array, mediaType: string): number | undefined {
  const normalized = mediaType.trim().toLowerCase();
  if (
    normalized.startsWith('audio/wav') ||
    normalized.startsWith('audio/wave') ||
    normalized.startsWith('audio/x-wav') ||
    normalized.startsWith('audio/vnd.wave')
  ) {
    return wavDurationInSeconds(audio);
  }
  const pcmRate = parsePcmSampleRate(mediaType);
  if (pcmRate !== undefined) {
    // Raw s16le mono PCM: 2 bytes per sample.
    return audio.byteLength / (pcmRate * 2);
  }
  return undefined;
}

/**
 * `es-MX` -> `es`. The V4 result wants an ISO 639-1 (two-letter) code;
 * the server also accepts three-letter (ISO 639-2/3) primary subtags,
 * which have no V4 representation, so those report `undefined`.
 */
function primaryLanguageSubtag(language: string): string | undefined {
  const dashIndex = language.indexOf('-');
  const primary = dashIndex === -1 ? language : language.slice(0, dashIndex);
  return primary.length === 2 ? primary : undefined;
}
