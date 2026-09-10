import {
  type EmbeddingModelV4,
  type ImageModelV4,
  type LanguageModelV4,
  NoSuchModelError,
  type ProviderV4,
  type SpeechModelV4,
  type TranscriptionModelV4,
} from '@ai-sdk/provider';
import {
  type FetchFunction,
  loadApiKey,
  withoutTrailingSlash,
  withUserAgentSuffix,
} from '@ai-sdk/provider-utils';
import type { SpekoModelId } from './speko-model-id.js';
import { SpekoSpeechModel } from './speko-speech-model.js';
import { SpekoTranscriptionModel } from './speko-transcription-model.js';
import { VERSION } from './version.js';

const DEFAULT_BASE_URL = 'https://api.speko.dev';

export interface SpekoProvider extends ProviderV4 {
  /**
   * Creates a transcription model. Speko routes the request to the
   * best-ranked STT provider for the routing intent and fails over
   * automatically.
   *
   * @param modelId `auto` (default), `auto-fast`, `auto-quality`,
   * `auto-cheap`, a provider slug (`deepgram`), or `provider/model`
   * (`deepgram/nova-3`).
   */
  transcription(modelId?: SpekoModelId): TranscriptionModelV4;

  /**
   * Creates a speech model. Speko routes the request to the best-ranked
   * TTS provider for the routing intent and fails over automatically.
   *
   * @param modelId `auto` (default), `auto-fast`, `auto-quality`,
   * `auto-cheap`, a provider slug (`elevenlabs`), or `provider/model`
   * (`elevenlabs/eleven_multilingual_v2`).
   */
  speech(modelId?: SpekoModelId): SpeechModelV4;

  transcriptionModel(modelId: SpekoModelId): TranscriptionModelV4;
  speechModel(modelId: SpekoModelId): SpeechModelV4;
}

export interface SpekoProviderSettings {
  /**
   * Speko API key (`sk_live_...`). Defaults to the `SPEKO_API_KEY`
   * environment variable. Get one at https://platform.speko.dev/agents/keys.
   */
  apiKey?: string;
  /** Base URL of the Speko API. Defaults to `https://api.speko.dev`. */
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
  const baseURL = withoutTrailingSlash(options.baseURL) ?? DEFAULT_BASE_URL;

  // Resolved lazily (per request) so importing the default instance
  // without SPEKO_API_KEY set does not throw.
  const getHeaders = () =>
    withUserAgentSuffix(
      {
        authorization: `Bearer ${loadApiKey({
          apiKey: options.apiKey,
          environmentVariableName: 'SPEKO_API_KEY',
          description: 'Speko',
        })}`,
        ...options.headers,
      },
      `@spekoai/ai-sdk-provider/${VERSION}`,
    );

  const url = ({ path }: { path: string; modelId: string }) => `${baseURL}${path}`;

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
 * Default Speko provider instance. Reads the API key from the
 * `SPEKO_API_KEY` environment variable on first use.
 */
export const speko: SpekoProvider = createSpeko();
