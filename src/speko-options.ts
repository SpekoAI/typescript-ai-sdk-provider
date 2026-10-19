import { z } from 'zod/v4';

/** Optimization preset that biases Speko's router. */
export type SpekoOptimizeFor = 'balanced' | 'accuracy' | 'latency' | 'cost';

const optimizeForSchema = z.enum(['balanced', 'accuracy', 'latency', 'cost']);

/**
 * `providerOptions.speko` for `speko.speech(...)`.
 *
 * These options control Speko's ROUTER (which upstream TTS provider serves
 * the request, plus the failover pool), not a single vendor model.
 */
export const spekoSpeechProviderOptionsSchema = z.object({
  /**
   * BCP-47 language tag, e.g. `"en"` or `"es-MX"`. Speko's routing is
   * language-aware. Overridden by the standard `language` call option
   * when that is set. Defaults to `"en"`.
   */
  language: z.string().optional(),
  /** Region to rank providers in, e.g. `"us-east4"`. Server default: `"global"`. */
  region: z.string().optional(),
  /**
   * Optimization preset for the router's weighted score. Overrides the
   * preset implied by the model id (`auto-fast`, `auto-quality`, `auto-cheap`).
   */
  optimizeFor: optimizeForSchema.optional(),
  /**
   * Restrict routing AND failover to this set of upstream providers,
   * e.g. `["elevenlabs", "cartesia"]`. Overrides a provider pinned via
   * the model id.
   */
  providers: z.array(z.string()).optional(),
  /**
   * Upstream model override, e.g. `"eleven_multilingual_v2"` or `"sonic-3.6"`.
   * Overrides a model pinned via the model id.
   */
  model: z.string().optional(),
  /**
   * Deterministic spoken-form normalization (markdown/URL strip,
   * number/currency spell-out) before synthesis.
   */
  spokenForm: z.boolean().optional(),
});

export type SpekoSpeechProviderOptions = z.infer<typeof spekoSpeechProviderOptionsSchema>;

/**
 * `providerOptions.speko` for `speko.transcription(...)`.
 */
export const spekoTranscriptionProviderOptionsSchema = z.object({
  /**
   * BCP-47 language tag of the audio, e.g. `"en"` or `"es-MX"`. Speko's
   * STT routing is language-aware. Defaults to `"en"`.
   */
  language: z.string().optional(),
  /** Region to rank providers in, e.g. `"us-east4"`. Server default: `"global"`. */
  region: z.string().optional(),
  /**
   * Optimization preset for the router's weighted score. Overrides the
   * preset implied by the model id (`auto-fast`, `auto-quality`, `auto-cheap`).
   */
  optimizeFor: optimizeForSchema.optional(),
  /**
   * Restrict routing AND failover to this set of upstream providers,
   * e.g. `["deepgram", "assemblyai"]`. Overrides a provider pinned via
   * the model id.
   */
  providers: z.array(z.string()).optional(),
  /**
   * Domain keywords to bias the STT toward. Forwarded to whichever
   * provider the router picks (Deepgram `keywords`, AssemblyAI
   * `keyterms_prompt`, Whisper prompt, ElevenLabs Scribe `biased_keywords`).
   */
  keywords: z.array(z.string()).optional(),
  /** Provider-facing STT overrides. Routing continues to use the top-level language. */
  sttOptions: z
    .object({
      language: z.string().optional(),
    })
    .optional(),
});

export type SpekoTranscriptionProviderOptions = z.infer<
  typeof spekoTranscriptionProviderOptionsSchema
>;
