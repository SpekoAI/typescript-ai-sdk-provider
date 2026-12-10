import { z } from 'zod/v4';

/** What the router ranks auto-mode candidates on. */
export type SpekoObjective = 'balanced' | 'quality' | 'latency' | 'cost';

const objectiveSchema = z.enum(['balanced', 'quality', 'latency', 'cost']);

/**
 * `providerOptions.speko` for `speko.speech(...)`.
 *
 * These options control the Speko router (which provider serves the
 * request), not a single vendor model.
 */
export const spekoSpeechProviderOptionsSchema = z.object({
  /**
   * BCP-47 language tag, e.g. `"en"` or `"es-MX"`. Auto routing ranks
   * candidates for it and picks a voice for it. Overridden by the standard
   * `language` call option. Omitted means English.
   */
  language: z.string().optional(),
  /** Overrides the objective implied by the model id (`auto-fast`, ...). */
  objective: objectiveSchema.optional(),
  /** Auto routing only among these providers, e.g. `["cartesia", "hopper"]`. */
  providers: z.array(z.string()).optional(),
  /** Map spoken form to native normalization on supporting model IDs. */
  spokenForm: z.boolean().optional(),
  /** Output sample rate in Hz, 8000 to 192000. Defaults to 24000. */
  sampleRate: z.number().int().min(8000).max(192000).optional(),
  /**
   * The vendor's own settings, by provider name, sent as
   * `options.provider_options`, e.g. `{ cartesia: { speed: 1.1 } }`.
   * Values are scalars only.
   */
  providerOptions: z
    .record(z.string(), z.record(z.string(), z.union([z.boolean(), z.number(), z.string()])))
    .optional(),
});

export type SpekoSpeechProviderOptions = z.infer<typeof spekoSpeechProviderOptionsSchema>;

/**
 * `providerOptions.speko` for `speko.transcription(...)`.
 */
export const spekoTranscriptionProviderOptionsSchema = z.object({
  /** BCP-47 language hint for the audio, e.g. `"en"` or `"es-MX"`. */
  language: z.string().optional(),
  /** Overrides the objective implied by the model id (`auto-fast`, ...). */
  objective: objectiveSchema.optional(),
  /** Auto routing only among these providers, e.g. `["deepgram", "cartesia"]`. */
  providers: z.array(z.string()).optional(),
  /** Format of headerless signed 16-bit little-endian PCM input. */
  pcm: z.object({
    sampleRate: z.number().int().min(8000).max(192000),
    channels: z.union([z.literal(1), z.literal(2)]).default(1),
  }).optional(),
  /** Vocabulary bias on supporting native file transcription models. */
  keywords: z.array(z.string()).optional(),
  wordTimestamps: z.boolean().optional(),
  diarization: z.boolean().optional(),
});

export type SpekoTranscriptionProviderOptions = z.infer<
  typeof spekoTranscriptionProviderOptionsSchema
>;
