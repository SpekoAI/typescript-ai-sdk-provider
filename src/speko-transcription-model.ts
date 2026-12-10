import {
  InvalidArgumentError,
  type SharedV4Warning,
  type TranscriptionModelV4,
} from '@ai-sdk/provider';
import {
  convertBase64ToUint8Array,
  createJsonResponseHandler,
  detectMediaType,
  parseProviderOptions,
  postFormDataToApi,
} from '@ai-sdk/provider-utils';
import { z } from 'zod/v4';
import type { SpekoTranscriptionRequest } from './speko-api-types.js';
import type { SpekoConfig } from './speko-config.js';
import { spekoFailedResponseHandler } from './speko-error.js';
import { parseModelId, routingFor, type SpekoModelId } from './speko-model-id.js';
import { spekoTranscriptionProviderOptionsSchema } from './speko-options.js';
import { isPcm16Wav, isWav, pcmToWav, wavDurationInSeconds } from './wav.js';
import { noRetryAfterUnkeyedSend, withIdempotencyKey } from './idempotency.js';

type TranscriptionModelV4DoGenerateResult = Awaited<ReturnType<TranscriptionModelV4['doGenerate']>>;

/** `POST /v1/stt/transcriptions` response (the fields this provider reads). */
const transcriptionResponseSchema = z.object({
  text: z.string(),
  segments: z
    .array(z.object({ text: z.string(), start_ms: z.number(), end_ms: z.number(), speaker: z.string().optional(), language: z.string().optional() }))
    .optional(),
  words: z.array(z.object({
    text: z.string(), start_ms: z.number(), end_ms: z.number(), speaker: z.string().optional(),
  })).optional(),
  route: z.object({
    provider: z.string(),
    model: z.string(),
    region: z.string(),
    attempt_id: z.string(),
  }),
  usage: z.object({ duration_ms: z.number().optional() }),
});

export class SpekoTranscriptionModel implements TranscriptionModelV4 {
  readonly specificationVersion = 'v4';

  get provider(): string {
    return this.config.provider;
  }

  constructor(
    readonly modelId: SpekoModelId,
    private readonly config: SpekoConfig,
  ) {}

  private async getArgs({ audio, mediaType, providerOptions }: Parameters<TranscriptionModelV4['doGenerate']>[0]) {
    const warnings: SharedV4Warning[] = [];

    const spekoOptions = await parseProviderOptions({
      provider: 'speko',
      providerOptions,
      schema: spekoTranscriptionProviderOptionsSchema,
    });

    let audioBytes = typeof audio === 'string' ? convertBase64ToUint8Array(audio) : audio;
    if (spekoOptions?.pcm && !isWav(audioBytes)) {
      if (!canWrapRawPcm(audioBytes, mediaType, spekoOptions.pcm)) {
        throw new InvalidArgumentError({ argument: 'audio', message: 'Raw PCM options require signed 16-bit little-endian samples. Convert encoded audio to PCM16 WAV first.' });
      }
      if (!audioBytes.byteLength || audioBytes.byteLength % (2 * spekoOptions.pcm.channels) !== 0) {
        throw new InvalidArgumentError({ argument: 'audio', message: 'PCM audio must contain complete samples.' });
      }
      audioBytes = pcmToWav(audioBytes, spekoOptions.pcm);
    }
    // The router reads the format from the WAV header; anything else is
    // refused here, before an upload that would be billed and then fail.
    if (!isPcm16Wav(audioBytes)) {
      throw new InvalidArgumentError({
        argument: 'audio',
        message: 'Speko transcribes PCM16 WAV audio (RIFF/WAVE). Convert other formats first.',
      });
    }

    const { routing, objectiveIgnored } = routingFor(parseModelId(this.modelId), {
      ...(spekoOptions?.objective !== undefined && { objective: spekoOptions.objective }),
      ...(spekoOptions?.providers !== undefined && { providers: spekoOptions.providers }),
    });
    if (objectiveIgnored) {
      warnings.push({
        type: 'unsupported',
        feature: 'objective',
        details: 'A provider/model id routes explicitly, so the objective was ignored.',
      });
    }

    const batchOptions = {
      ...(spekoOptions?.keywords?.length && { keywords: spekoOptions.keywords }),
      ...(spekoOptions?.wordTimestamps !== undefined && { word_timestamps: spekoOptions.wordTimestamps }),
      ...(spekoOptions?.diarization !== undefined && { diarization: spekoOptions.diarization }),
    };

    const request: SpekoTranscriptionRequest = {
      ...(routing !== undefined && { routing }),
      ...(spekoOptions?.language !== undefined && { language: spekoOptions.language }),
      ...(Object.keys(batchOptions).length > 0 && { options: batchOptions }),
    };

    const formData = new FormData();
    // Part order matters: the router hashes `request`, then `audio`.
    formData.append(
      'request',
      new Blob([JSON.stringify(request)], { type: 'application/json' }),
      'request.json',
    );
    formData.append(
      'audio',
      new Blob([audioBytes as Uint8Array<ArrayBuffer>], { type: 'application/octet-stream' }),
      'audio.wav',
    );

    return { formData, request, audioBytes, warnings };
  }

  async doGenerate(
    options: Parameters<TranscriptionModelV4['doGenerate']>[0],
  ): Promise<TranscriptionModelV4DoGenerateResult> {
    const currentDate = this.config._internal?.currentDate?.() ?? new Date();
    const { formData, request, audioBytes, warnings } = await this.getArgs(options);

    const sent = withIdempotencyKey(this.config.headers(), options.headers);
    const { value, responseHeaders } = await postFormDataToApi({
      url: this.config.url({ path: '/v1/stt/transcriptions', modelId: this.modelId }),
      headers: sent.headers,
      formData,
      failedResponseHandler: spekoFailedResponseHandler,
      successfulResponseHandler: createJsonResponseHandler(transcriptionResponseSchema),
      abortSignal: options.abortSignal,
      fetch: this.config.fetch,
    }).catch((error: unknown) => {
      throw noRetryAfterUnkeyedSend(error, sent.generated);
    });

    const durationInSeconds =
      value.usage.duration_ms !== undefined
        ? value.usage.duration_ms / 1000
        : wavDurationInSeconds(audioBytes);

    const evidence = (value.segments ?? []).flatMap((segment, index) =>
      segment.speaker || segment.language
        ? [{ index, ...(segment.speaker ? { speaker: segment.speaker } : {}), ...(segment.language ? { language: segment.language } : {}) }]
        : [],
    );
    const detectedLanguages = [...new Set(evidence.flatMap((item) => item.language ? [item.language] : []))];
    const language = detectedLanguages.length === 1 ? detectedLanguages[0]
      : detectedLanguages.length === 0 ? request.language : undefined;

    return {
      text: value.text,
      segments: (value.segments ?? []).map((segment) => ({
        text: segment.text,
        startSecond: segment.start_ms / 1000,
        endSecond: segment.end_ms / 1000,
      })),
      language: language !== undefined ? primaryLanguageSubtag(language) : undefined,
      durationInSeconds,
      warnings,
      response: {
        timestamp: currentDate,
        modelId: `${value.route.provider}/${value.route.model}`,
        headers: responseHeaders,
      },
      providerMetadata: {
        speko: {
          provider: value.route.provider,
          model: value.route.model,
          region: value.route.region,
          attemptId: value.route.attempt_id,
          requestId: responseHeaders?.['speko-request-id'] ?? null,
          ...(evidence.length > 0 && { segments: evidence }),
          ...(value.words?.length && {
            words: value.words.map(({ text, start_ms, end_ms, speaker }) => ({
              text, startSecond: start_ms / 1000, endSecond: end_ms / 1000,
              ...(speaker !== undefined && { speaker }),
            })),
          }),
        },
      },
    };
  }
}

function canWrapRawPcm(bytes: Uint8Array, mediaType: string, format: { sampleRate: number; channels: number }): boolean {
  const [mime, ...parameters] = mediaType.toLowerCase().split(';').map((part) => part.trim());
  // AI SDK labels an unrecognized byte input audio/wav. An explicit pcm option
  // declares raw samples, and container bytes take precedence over that option.
  if (mime !== 'audio/pcm' && mime !== 'audio/x-pcm' && mime !== 'audio/s16le' &&
      mime !== 'audio/wav' && mime !== 'application/octet-stream') return false;
  if (!parameters.every((parameter) => {
    const [name, value] = parameter.split('=').map((part) => part.trim());
    switch (name) {
      case 'rate': return value === String(format.sampleRate);
      case 'channels': return value === String(format.channels);
      case 'encoding': return value === 's16le' || value === 'pcm_s16le';
      default: return false;
    }
  })) return false;
  const header = String.fromCharCode(...bytes.subarray(0, 12));
  return detectMediaType({ data: bytes }) === undefined && !/^(?:ID3|RIFF|FORM|.{4}ftyp)/s.test(header);
}

/**
 * `es-MX` -> `es`. The V4 result wants an ISO 639-1 (two-letter) code;
 * three-letter primary subtags have no V4 representation and report
 * `undefined`.
 */
function primaryLanguageSubtag(language: string): string | undefined {
  const dashIndex = language.indexOf('-');
  const primary = dashIndex === -1 ? language : language.slice(0, dashIndex);
  return primary.length === 2 ? primary : undefined;
}
