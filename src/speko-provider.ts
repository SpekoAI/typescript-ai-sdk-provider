import {
  type EmbeddingModelV4,
  type ImageModelV4,
  type LanguageModelV4,
  LoadAPIKeyError,
  LoadSettingError,
  NoSuchModelError,
  type ProviderV4,
  type SpeechModelV4,
  type TranscriptionModelV4,
} from '@ai-sdk/provider';
import {
  type FetchFunction,
  loadApiKey,
  loadSetting,
  withoutTrailingSlash,
  withUserAgentSuffix,
} from '@ai-sdk/provider-utils';
import type { SpekoModelId } from './speko-model-id.js';
import { SpekoSpeechModel } from './speko-speech-model.js';
import { SpekoTranscriptionModel } from './speko-transcription-model.js';
import { VERSION } from './version.js';

export interface SpekoProvider extends ProviderV4 {
  /**
   * Creates a transcription model on the Speko router.
   *
   * @param modelId `auto` (default), `auto-fast`, `auto-quality`,
   * `auto-cheap`, a provider (`deepgram`), or `provider/model`
   * (`deepgram/nova-3`).
   */
  transcription(modelId?: SpekoModelId): TranscriptionModelV4;

  /**
   * Creates a speech model on the Speko router.
   *
   * @param modelId `auto` (default), `auto-fast`, `auto-quality`,
   * `auto-cheap`, a provider (`cartesia`), or `provider/model`
   * (`cartesia/sonic-3.6`).
   */
  speech(modelId?: SpekoModelId): SpeechModelV4;

  transcriptionModel(modelId: SpekoModelId): TranscriptionModelV4;
  speechModel(modelId: SpekoModelId): SpeechModelV4;
}

export interface SpekoProviderSettings {
  /**
   * Speko API key (`sk_speko_...`). Defaults to the `SPEKO_API_KEY`
   * environment variable.
   */
  apiKey?: string;
  /**
   * The Speko router host. Defaults to the `SPEKO_ROUTER_URL` environment
   * variable; there is no built-in default.
   */
  baseURL?: string;
  /** Custom headers to include in every request. */
  headers?: Record<string, string>;
  /**
   * Custom fetch implementation. Use it as a middleware to intercept
   * requests, or to provide a custom fetch implementation for testing.
   */
  fetch?: FetchFunction;
}

/**
 * Create a Speko provider instance for the Vercel AI SDK.
 */
export function createSpeko(options: SpekoProviderSettings = {}): SpekoProvider {
  // The key and the host are resolved per request, so importing the default
  // instance without them set does not throw.
  const getHeaders = () => {
    const apiKey = loadApiKey({
      apiKey: options.apiKey,
      environmentVariableName: 'SPEKO_API_KEY',
      description: 'Speko',
    });
    if (!apiKey.startsWith('sk_speko_')) {
      throw new LoadAPIKeyError({
        message: 'Speko API key must start with sk_speko_. Create one in the Speko console.',
      });
    }
    return withUserAgentSuffix(
      { authorization: `Bearer ${apiKey}`, ...options.headers },
      `@spekoai/ai-sdk-provider/${VERSION}`,
    );
  };

  const url = ({ path }: { path: string; modelId: string }) => {
    const baseURL = withoutTrailingSlash(
      loadSetting({
        settingValue: options.baseURL,
        environmentVariableName: 'SPEKO_ROUTER_URL',
        settingName: 'baseURL',
        description: 'Speko router host',
      }).replace(/^[ \t\n\r]+|[ \t\n\r]+$/g, ''),
    );
    let parsed: URL | undefined;
    try {
      parsed = new URL(baseURL ?? '');
    } catch {
      parsed = undefined;
    }
    // A blank or relative host would send the key to the page's own origin.
    if (
      !parsed ||
      (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') ||
      !/^https?:\/\/[^/?#\\]/i.test(baseURL ?? '') ||
      parsed.username !== '' ||
      parsed.password !== '' ||
      parsed.search !== '' ||
      parsed.hash !== ''
    ) {
      throw new LoadSettingError({
        message:
          'Speko router host (baseURL or SPEKO_ROUTER_URL) must be an absolute http(s) URL such as https://router.example.com, without user info, query or fragment.',
      });
    }
    return `${parsed.origin}${parsed.pathname.replace(/\/+$/, '')}${path}`;
  };

  const createTranscriptionModel = (modelId: SpekoModelId = 'auto'): TranscriptionModelV4 =>
    new SpekoTranscriptionModel(modelId, {
      provider: 'speko.transcription',
      url,
      headers: getHeaders,
      fetch: options.fetch,
    });

  const createSpeechModel = (modelId: SpekoModelId = 'auto'): SpeechModelV4 =>
    new SpekoSpeechModel(modelId, {
      provider: 'speko.speech',
      url,
      headers: getHeaders,
      fetch: options.fetch,
    });

  return {
    specificationVersion: 'v4',
    transcription: createTranscriptionModel,
    transcriptionModel: createTranscriptionModel,
    speech: createSpeechModel,
    speechModel: createSpeechModel,
    languageModel(modelId: string): LanguageModelV4 {
      throw new NoSuchModelError({
        modelId,
        modelType: 'languageModel',
        message: 'Speko does not provide language models',
      });
    },
    embeddingModel(modelId: string): EmbeddingModelV4 {
      throw new NoSuchModelError({
        modelId,
        modelType: 'embeddingModel',
        message: 'Speko does not provide embedding models',
      });
    },
    imageModel(modelId: string): ImageModelV4 {
      throw new NoSuchModelError({
        modelId,
        modelType: 'imageModel',
        message: 'Speko does not provide image models',
      });
    },
  };
}

/**
 * Default Speko provider instance. Reads `SPEKO_API_KEY` and
 * `SPEKO_ROUTER_URL` from the environment on first use.
 */
export const speko: SpekoProvider = createSpeko();
