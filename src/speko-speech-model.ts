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

    const { routing, objectiveIgnored } = routingFor(parseModelId(this.modelId), {
      ...(spekoOptions?.objective !== undefined && { objective: spekoOptions.objective }),
      ...(spekoOptions?.providers !== undefined && { providers: spekoOptions.providers }),
    });
    let vendorOptions = spekoOptions?.providerOptions;
    if (routing?.mode === 'explicit') {
      const provider = routing.provider.trim().toLowerCase();
      const model = routing.model.trim().toLowerCase();
      const supplied = vendorOptions?.[provider] ?? {};
      const resolved: Record<string, boolean | number | string> = {};
      const range = speedRange(provider, model);
      if (speed !== undefined && Number.isFinite(speed) && range && supplied['speed'] === undefined) {
        const value = Math.min(range[1], Math.max(range[0], speed));
        resolved['speed'] = value;
        if (value !== speed) {
          warnings.push({ type: 'unsupported', feature: 'speed', details: `Speed was clamped to ${value} for ${provider}/${model}.` });
        }
      }
      if (instructions !== undefined && supplied['instructions'] === undefined &&
          (provider === 'gemini' || (provider === 'openai' && !model.startsWith('tts-1')))) {
        resolved['instructions'] = instructions;
      }
      if (spekoOptions?.spokenForm !== undefined && supplied['normalization'] === undefined &&
          provider === 'cartesia' && /^sonic-3\.6(?:$|-)/.test(model)) {
        resolved['normalization'] = spekoOptions.spokenForm ? 'auto' : 'off';
      }
      if (Object.keys(resolved).length) {
        vendorOptions = { ...vendorOptions, [provider]: { ...resolved, ...supplied } };
      }
    }
    for (const [feature, value] of [['speed', speed], ['instructions', instructions]] as const) {
      if (value === undefined) continue;
      if (routing?.mode === 'explicit' && vendorOptions?.[routing.provider.trim().toLowerCase()]?.[feature] !== undefined) continue;
      warnings.push({
        type: 'unsupported', feature,
        details: `Pin a model that supports ${feature}, or pass vendor-specific providerOptions.`,
      });
    }

    if (spekoOptions?.spokenForm !== undefined &&
        (routing?.mode !== 'explicit' || vendorOptions?.[routing.provider.trim().toLowerCase()]?.['normalization'] === undefined)) {
      warnings.push({
        type: 'unsupported', feature: 'spokenForm',
        details: 'Spoken form is available as native normalization on Cartesia Sonic 3.6.',
      });
    }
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
      ...(vendorOptions !== undefined && {
        options: { provider_options: vendorOptions },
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

// Matches the relay's neutral settings for explicit speech routes.
function speedRange(provider: string, model: string): readonly [number, number] | undefined {
  switch (provider) {
    case 'cartesia':
      return /^sonic-3(?:\.[56])?(?:$|-)/.test(model)
        ? [0.6, 1.5] : undefined;
    case 'elevenlabs':
      return model.startsWith('eleven_v3') || model.startsWith('eleven_v4') ? undefined : [0.7, 1.2];
    case 'minimax':
    case 'fish':
      return [0.5, 2];
    case 'openai':
      return [0.25, 4];
    default:
      return undefined;
  }
}
