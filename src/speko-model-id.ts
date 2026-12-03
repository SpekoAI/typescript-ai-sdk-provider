import type { SpekoObjective } from './speko-options.js';

/**
 * Model ids accepted by `speko.transcription()` and `speko.speech()`.
 *
 * The model id selects a ROUTING STRATEGY, not a single upstream model:
 *
 * - `auto` - the router picks (objective `balanced`)
 * - `auto-fast` - objective `latency`
 * - `auto-quality` - objective `quality`
 * - `auto-cheap` - objective `cost`
 * - `<provider>` - auto routing restricted to one provider, e.g. `deepgram`
 * - `<provider>/<model>` - explicit routing to one provider and model, e.g.
 *   `elevenlabs/eleven_multilingual_v2`
 */
export type SpekoModelId = 'auto' | 'auto-fast' | 'auto-quality' | 'auto-cheap' | (string & {});

export interface ParsedModelId {
  /** Objective implied by an `auto-*` model id. */
  objective?: SpekoObjective;
  /** Provider pinned via the model id. */
  provider?: string;
  /** Model pinned via the model id (`provider/model` form). */
  model?: string;
}

const AUTO_PRESETS: Record<string, SpekoObjective | undefined> = {
  auto: undefined,
  'auto-fast': 'latency',
  'auto-quality': 'quality',
  'auto-cheap': 'cost',
};

export function parseModelId(modelId: string): ParsedModelId {
  if (modelId in AUTO_PRESETS) {
    const objective = AUTO_PRESETS[modelId];
    return objective === undefined ? {} : { objective };
  }

  const slashIndex = modelId.indexOf('/');
  if (slashIndex === -1) {
    return { provider: modelId };
  }

  const provider = modelId.slice(0, slashIndex);
  const model = modelId.slice(slashIndex + 1);
  return {
    provider,
    ...(model.length > 0 && { model }),
  };
}

/** The router's `routing` object: auto (objective, allow-list) or explicit (provider and model). */
export type SpekoRouting =
  | { mode: 'auto'; objective?: SpekoObjective; allow_providers?: string[] }
  | { mode: 'explicit'; provider: string; model: string };

/**
 * Builds the router's `routing` from the model id and `providerOptions.speko`.
 * `providers` overrides a provider pinned by the model id. An explicit
 * `provider/model` id takes no objective. `undefined` means the router default.
 */
export function routingFor(
  parsed: ParsedModelId,
  options: { objective?: SpekoObjective; providers?: string[] } = {},
): { routing: SpekoRouting | undefined; objectiveIgnored: boolean } {
  const objective = options.objective ?? parsed.objective;
  const auto = (allow?: string[]): SpekoRouting => ({
    mode: 'auto',
    ...(objective !== undefined && { objective }),
    ...(allow !== undefined && { allow_providers: allow }),
  });

  if (options.providers !== undefined) {
    return { routing: auto(options.providers), objectiveIgnored: false };
  }
  if (parsed.provider !== undefined && parsed.model !== undefined) {
    return {
      routing: { mode: 'explicit', provider: parsed.provider, model: parsed.model },
      objectiveIgnored: options.objective !== undefined,
    };
  }
  if (parsed.provider !== undefined) {
    return { routing: auto([parsed.provider]), objectiveIgnored: false };
  }
  return { routing: objective !== undefined ? auto() : undefined, objectiveIgnored: false };
}
