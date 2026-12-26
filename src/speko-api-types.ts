/**
 * Wire types for the Speko API surfaces this provider wraps.
 * Mirrors the zod schemas in `apps/server/src/routes/synthesize.ts` and
 * `apps/server/src/routes/transcribe.ts` of the platform monorepo.
 */

/** Routing intent shared by both endpoints. */
export type SpekoIntent = {
  /** BCP-47 tag like `en` or `es-MX` (required by the server). */
  language: string;
  region?: string;
  optimizeFor?: 'balanced' | 'accuracy' | 'latency' | 'cost';
};

/** Provider allow-lists. STT entries may pin a model as `provider:model`. */
export type SpekoConstraints = {
  allowedProviders?: {
    stt?: string[];
    tts?: string[];
  };
};

/** JSON body of `POST /v1/synthesize`. Response: raw PCM s16le mono. */
export type SpekoSynthesizeAPITypes = {
  text: string;
  intent: SpekoIntent;
  voice?: string;
  /** Upstream model override, e.g. `eleven_multilingual_v2`, `sonic-3.6`. */
  model?: string;
  /** 0.5 - 2. */
  speed?: number;
  /** Free-text speaking-style instruction (instruction-capable models only). */
  instructions?: string;
  /** Deterministic spoken-form normalization before synthesis. */
  spokenForm?: boolean;
  constraints?: SpekoConstraints;
};

/**
 * `POST /v1/transcribe` sends the raw audio bytes as the request body and
 * the routing parameters as headers:
 * - `X-Speko-Intent`: JSON {@link SpekoIntent} (required)
 * - `X-Speko-Constraints`: JSON {@link SpekoConstraints}
 * - `X-Speko-Stt-Options`: JSON {@link SpekoSttOptions}
 * The response is a server-sent event stream (`meta`, `transcript`+,
 * `done` | `error`).
 */
export type SpekoSttOptions = {
  keywords?: string[];
  language?: string;
};

/** `done` SSE event payload of `POST /v1/transcribe`. */
export type SpekoTranscribeDoneEvent = {
  text: string;
  provider: string;
  model: string;
  confidence: number | null;
  failoverCount: number;
  scoresRunId: string | null;
  /** `transcript_truncated`: the provider stopped before the audio ended. */
  warnings?: Array<{ kind: string }>;
};

/** `error` SSE event payload of `POST /v1/transcribe`. */
export type SpekoTranscribeErrorEvent = {
  error: string;
  code?: string;
};
