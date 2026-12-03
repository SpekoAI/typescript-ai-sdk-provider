import {
  InvalidArgumentError,
  type SharedV4Warning,
  type TranscriptionModelV4,
} from '@ai-sdk/provider';
import {
  combineHeaders,
  convertBase64ToUint8Array,
  createJsonResponseHandler,
  parseProviderOptions,
  postFormDataToApi,
} from '@ai-sdk/provider-utils';
import { z } from 'zod/v4';
import type { SpekoTranscriptionRequest } from './speko-api-types.js';
import type { SpekoConfig } from './speko-config.js';
import { spekoFailedResponseHandler } from './speko-error.js';
import { parseModelId, routingFor, type SpekoModelId } from './speko-model-id.js';
import { spekoTranscriptionProviderOptionsSchema } from './speko-options.js';
import { isWav, wavDurationInSeconds } from './wav.js';

type TranscriptionModelV4DoGenerateResult = Awaited<ReturnType<TranscriptionModelV4['doGenerate']>>;

/** `POST /v1/stt/transcriptions` response (the fields this provider reads). */
const transcriptionResponseSchema = z.object({
  text: z.string(),
  segments: z
    .array(z.object({ text: z.string(), start_ms: z.number(), end_ms: z.number() }))
    .optional(),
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

  private async getArgs({ audio, providerOptions }: Parameters<TranscriptionModelV4['doGenerate']>[0]) {
    const warnings: SharedV4Warning[] = [];

    const spekoOptions = await parseProviderOptions({
      provider: 'speko',
      providerOptions,
      schema: spekoTranscriptionProviderOptionsSchema,
    });

    const audioBytes = typeof audio === 'string' ? convertBase64ToUint8Array(audio) : audio;
    // The router reads the format from the WAV header; anything else is
    // refused here, before an upload that would be billed and then fail.
    if (!isWav(audioBytes)) {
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

    const keywords =
      spekoOptions?.keywords !== undefined && spekoOptions.keywords.length > 0
        ? spekoOptions.keywords
        : undefined;
    const request: SpekoTranscriptionRequest = {
      ...(routing !== undefined && { routing }),
      ...(spekoOptions?.language !== undefined && { language: spekoOptions.language }),
      ...(keywords !== undefined && { options: { keywords } }),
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

    const { value, responseHeaders } = await postFormDataToApi({
      url: this.config.url({ path: '/v1/stt/transcriptions', modelId: this.modelId }),
      headers: combineHeaders(
        this.config.headers(),
        { 'idempotency-key': globalThis.crypto.randomUUID() },
        options.headers,
      ),
      formData,
      failedResponseHandler: spekoFailedResponseHandler,
      successfulResponseHandler: createJsonResponseHandler(transcriptionResponseSchema),
      abortSignal: options.abortSignal,
      fetch: this.config.fetch,
    });

    const durationInSeconds =
      value.usage.duration_ms !== undefined
        ? value.usage.duration_ms / 1000
        : wavDurationInSeconds(audioBytes);

    return {
      text: value.text,
      segments: (value.segments ?? []).map((segment) => ({
        text: segment.text,
        startSecond: segment.start_ms / 1000,
        endSecond: segment.end_ms / 1000,
      })),
      language: request.language !== undefined ? primaryLanguageSubtag(request.language) : undefined,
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
        },
      },
    };
  }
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
