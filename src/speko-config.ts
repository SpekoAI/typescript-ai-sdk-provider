import type { FetchFunction } from '@ai-sdk/provider-utils';

export type SpekoConfig = {
  /** Provider name reported on the model, e.g. `speko.speech`. */
  provider: string;
  /** Builds the request URL for an API path. */
  url: (options: { modelId: string; path: string }) => string;
  /** Lazily builds request headers (the API key is resolved per call). */
  headers: () => Record<string, string | undefined>;
  /** Custom fetch implementation (middleware or test double). */
  fetch?: FetchFunction;
  _internal?: {
    currentDate?: () => Date;
  };
};
