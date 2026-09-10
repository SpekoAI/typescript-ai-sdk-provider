import type { SharedV4Warning, SpeechModelV4 } from '@ai-sdk/provider';
import {
  combineHeaders,
  createBinaryResponseHandler,
  parseProviderOptions,
  postJsonToApi,
} from '@ai-sdk/provider-utils';
import type { SpekoConstraints, SpekoSynthesizeAPITypes } from './speko-api-types.js';
import type { SpekoConfig } from './speko-config.js';
import { spekoFailedResponseHandler } from './speko-error.js';
import { parseModelId, type SpekoModelId } from './speko-model-id.js';
import { spekoSpeechProviderOptionsSchema } from './speko-options.js';
import { parsePcmSampleRate, pcmToWav } from './wav.js';

const DEFAULT_LANGUAGE = 'en';
const DEFAULT_SAMPLE_RATE = 24_000;
const SPEED_MIN = 0.5;
const SPEED_MAX = 2;

type SpeechModelV4DoGenerateResult = Awaited<ReturnType<SpeechModelV4['doGenerate']>>;

/** providerMetadata values must be JSON values, so never NaN. */
function parseFailoverCount(header: string | undefined): number {
  const value = Number(header ?? 0);
  return Number.isFinite(value) ? value : 0;
}

export class SpekoSpeechModel implements SpeechModelV4 {
  readonly specificationVersion = 'v4';

  get provider(): string {
    return this.config.provider;
  }

  constructor(
    readonly modelId: SpekoModelId,
    private readonly config: SpekoConfig,
  ) {}

  private async getArgs({
    text,
    voice,
    outputFormat,
    instructions,
    speed,
    language,
    providerOptions,
  }: Parameters<SpeechModelV4['doGenerate']>[0]) {
    const warnings: SharedV4Warning[] = [];

    const parsedId = parseModelId(this.modelId);
    const spekoOptions = await parseProviderOptions({
      provider: 'speko',
      providerOptions,
      schema: spekoSpeechProviderOptionsSchema,
    });

    // The server returns raw PCM; this provider containerizes it as WAV.
    // `pcm` opts out of the container. Anything else (mp3, opus, ...) is
    // not supported and falls back to WAV.
    let resolvedOutputFormat: 'wav' | 'pcm' = 'wav';
    if (outputFormat === 'pcm') {
      resolvedOutputFormat = 'pcm';
    } else if (outputFormat !== undefined && outputFormat !== 'wav') {
      warnings.push({
        type: 'unsupported',
        feature: 'outputFormat',
        details: `Speko synthesizes raw PCM which this provider wraps as WAV. Supported values: "wav" (default), "pcm" (raw s16le). Requested "${outputFormat}" was ignored; WAV was returned.`,
      });
    }

    // `language: 'auto'` is an AI SDK convention for automatic detection;
    // Speko routes by explicit language, so fall back to the default.
    let standardLanguage = language;
    if (language === 'auto') {
      standardLanguage = undefined;
      warnings.push({
        type: 'unsupported',
        feature: 'language',
        details: `Speko routes by explicit BCP-47 language tag and does not support "auto". Set language (or providerOptions.speko.language) to e.g. "en" or "es-MX". Defaulted to "${spekoOptions?.language ?? DEFAULT_LANGUAGE}".`,
      });
    }

    let resolvedSpeed = speed;
    if (speed !== undefined && !Number.isFinite(speed)) {
      // NaN/Infinity bypass the range clamp (all comparisons false) and
      // would serialize as null in the request body - drop the value.
      resolvedSpeed = undefined;
      warnings.push({
        type: 'unsupported',
        feature: 'speed',
        details: `Requested speed ${speed} is not a finite number; it was ignored.`,
      });
    } else if (speed !== undefined && (speed < SPEED_MIN || speed > SPEED_MAX)) {
      resolvedSpeed = Math.min(SPEED_MAX, Math.max(SPEED_MIN, speed));
      warnings.push({
        type: 'unsupported',
        feature: 'speed',
        details: `Speko supports speed between ${SPEED_MIN} and ${SPEED_MAX}. Requested ${speed} was clamped to ${resolvedSpeed}.`,
      });
    }

    const resolvedLanguage = standardLanguage ?? spekoOptions?.language ?? DEFAULT_LANGUAGE;
    const optimizeFor = spekoOptions?.optimizeFor ?? parsedId.optimizeFor;
    const allowedProviders =
      spekoOptions?.providers ??
      (parsedId.provider !== undefined ? [parsedId.provider] : undefined);
    const upstreamModel = spekoOptions?.model ?? parsedId.model;
    const constraints: SpekoConstraints | undefined =
      allowedProviders !== undefined ? { allowedProviders: { tts: allowedProviders } } : undefined;

    const requestBody: SpekoSynthesizeAPITypes = {
      text,
      intent: {
        language: resolvedLanguage,
        ...(spekoOptions?.region !== undefined && { region: spekoOptions.region }),
        ...(optimizeFor !== undefined && { optimizeFor }),
      },
      ...(voice !== undefined && { voice }),
      ...(upstreamModel !== undefined && { model: upstreamModel }),
      ...(resolvedSpeed !== undefined && { speed: resolvedSpeed }),
      ...(instructions !== undefined && { instructions }),
      ...(spekoOptions?.spokenForm !== undefined && { spokenForm: spekoOptions.spokenForm }),
      ...(constraints !== undefined && { constraints }),
    };

    return { requestBody, warnings, outputFormat: resolvedOutputFormat };
  }

  async doGenerate(
    options: Parameters<SpeechModelV4['doGenerate']>[0],
  ): Promise<SpeechModelV4DoGenerateResult> {
    const currentDate = this.config._internal?.currentDate?.() ?? new Date();
    const { requestBody, warnings, outputFormat } = await this.getArgs(options);

    const { value: pcm, responseHeaders } = await postJsonToApi({
      url: this.config.url({ path: '/v1/synthesize', modelId: this.modelId }),
      headers: combineHeaders(this.config.headers(), options.headers),
      body: requestBody,
      failedResponseHandler: spekoFailedResponseHandler,
      successfulResponseHandler: createBinaryResponseHandler(),
      abortSignal: options.abortSignal,
      fetch: this.config.fetch,
    });

    // The server reports the PCM sample rate in the content type
    // (`audio/pcm;rate=24000`; 48 kHz and 16 kHz providers exist too).
    const contentType =
      responseHeaders?.['content-type'] ?? responseHeaders?.['x-speko-audio-format'];
    const sampleRate = parsePcmSampleRate(contentType) ?? DEFAULT_SAMPLE_RATE;
    const audio = outputFormat === 'pcm' ? pcm : pcmToWav(pcm, { sampleRate });

    const routedProvider = responseHeaders?.['x-speko-provider'];
    const routedModel = responseHeaders?.['x-speko-model'];

    return {
      audio,
      warnings,
      request: {
        body: JSON.stringify(requestBody),
      },
      response: {
        timestamp: currentDate,
        modelId:
          routedProvider !== undefined && routedModel !== undefined
            ? `${routedProvider}/${routedModel}`
            : this.modelId,
        headers: responseHeaders,
      },
      providerMetadata: {
        speko: {
          provider: routedProvider ?? null,
          model: routedModel ?? null,
          contentType: contentType ?? null,
          sampleRate,
          outputFormat,
          failoverCount: parseFailoverCount(responseHeaders?.['x-speko-failover-count']),
          scoresRunId: responseHeaders?.['x-speko-scores-run-id'] || null,
        },
      },
    };
  }
}
