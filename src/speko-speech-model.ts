import type { SharedV4Warning, SpeechModelV4 } from '@ai-sdk/provider';
import {
  createBinaryResponseHandler,
  parseProviderOptions,
  postJsonToApi,
} from '@ai-sdk/provider-utils';
import type { SpekoSpeechRequest } from './speko-api-types.js';
import type { SpekoConfig } from './speko-config.js';
import { spekoFailedResponseHandler } from './speko-error.js';
import { parseModelId, routingFor, type SpekoModelId } from './speko-model-id.js';
import { spekoSpeechProviderOptionsSchema } from './speko-options.js';
import { pcmToWav } from './wav.js';
import { noRetryAfterUnkeyedSend, withIdempotencyKey } from './idempotency.js';

const DEFAULT_SAMPLE_RATE = 24_000;

type SpeechModelV4DoGenerateResult = Awaited<ReturnType<SpeechModelV4['doGenerate']>>;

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

    const spekoOptions = await parseProviderOptions({
      provider: 'speko',
      providerOptions,
      schema: spekoSpeechProviderOptionsSchema,
    });

    // The router returns raw PCM in the format asked for; this provider wraps
    // it as WAV. `pcm` opts out of the container.
    let resolvedOutputFormat: 'wav' | 'pcm' = 'wav';
    if (outputFormat === 'pcm') {
      resolvedOutputFormat = 'pcm';
    } else if (outputFormat !== undefined && outputFormat !== 'wav') {
      warnings.push({
        type: 'unsupported',
        feature: 'outputFormat',
        details: `Supported values: "wav" (default), "pcm" (raw s16le mono). Requested "${outputFormat}" was ignored; WAV was returned.`,
      });
    }

    // `language: 'auto'` is an AI SDK convention for detection; the router
    // takes an explicit tag and defaults to English.
    let resolvedLanguage = language ?? spekoOptions?.language;
    if (language === 'auto') {
      resolvedLanguage = spekoOptions?.language;
      warnings.push({
        type: 'unsupported',
        feature: 'language',
        details: 'Speko takes an explicit BCP-47 language tag, not "auto". Omitted, the router uses English.',
      });
    }

    if (speed !== undefined) {
      warnings.push({
        type: 'unsupported',
        feature: 'speed',
        details:
          'Speed is a vendor setting on the router. Pass it as providerOptions.speko.providerOptions, e.g. { cartesia: { speed: 1.1 } }.',
      });
    }
    if (instructions !== undefined) {
      warnings.push({
        type: 'unsupported',
        feature: 'instructions',
        details: 'The Speko router has no speaking-style instructions; they were ignored.',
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

    const sampleRate = spekoOptions?.sampleRate ?? DEFAULT_SAMPLE_RATE;
    const requestBody: SpekoSpeechRequest = {
      input: text,
      audio: { encoding: 'pcm_s16le', sample_rate_hz: sampleRate, channels: 1 },
      ...(routing !== undefined && { routing }),
      ...(voice !== undefined && { voice }),
      ...(resolvedLanguage !== undefined && { language: resolvedLanguage }),
      ...(spekoOptions?.providerOptions !== undefined && {
        options: { provider_options: spekoOptions.providerOptions },
      }),
    };

    return { requestBody, warnings, outputFormat: resolvedOutputFormat, sampleRate };
  }

  async doGenerate(
    options: Parameters<SpeechModelV4['doGenerate']>[0],
  ): Promise<SpeechModelV4DoGenerateResult> {
    const currentDate = this.config._internal?.currentDate?.() ?? new Date();
    const { requestBody, warnings, outputFormat, sampleRate } = await this.getArgs(options);

    const sent = withIdempotencyKey(this.config.headers(), options.headers);
    const { value: pcm, responseHeaders } = await postJsonToApi({
      url: this.config.url({ path: '/v1/tts/speech', modelId: this.modelId }),
      headers: sent.headers,
      body: requestBody,
      failedResponseHandler: spekoFailedResponseHandler,
      successfulResponseHandler: createBinaryResponseHandler(),
      abortSignal: options.abortSignal,
      fetch: this.config.fetch,
    }).catch((error: unknown) => {
      throw noRetryAfterUnkeyedSend(error, sent.generated);
    });

    const audio = outputFormat === 'pcm' ? pcm : pcmToWav(pcm, { sampleRate });
    const routedProvider = responseHeaders?.['speko-provider'];
    const routedModel = responseHeaders?.['speko-model'];
    const characters = Number(responseHeaders?.['speko-usage-characters']);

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
          region: responseHeaders?.['speko-region'] ?? null,
          attemptId: responseHeaders?.['speko-attempt-id'] ?? null,
          requestId: responseHeaders?.['speko-request-id'] ?? null,
          characters: Number.isFinite(characters) ? characters : null,
          sampleRate,
          outputFormat,
        },
      },
    };
  }
}
