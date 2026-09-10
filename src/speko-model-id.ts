import type { SpekoOptimizeFor } from './speko-options.js';

/**
 * Model ids accepted by `speko.transcription()` and `speko.speech()`.
 *
 * The model id selects a ROUTING STRATEGY, not a single upstream model:
 *
 * - `auto` - Speko's router picks the best provider for the routing intent
 * - `auto-fast` - bias the router toward latency
 * - `auto-quality` - bias the router toward accuracy/quality
 * - `auto-cheap` - bias the router toward cost
 * - `<provider>` - pin routing (and failover) to one upstream provider,
 *   e.g. `deepgram` or `elevenlabs`
 * - `<provider>/<model>` - pin the provider and request a specific upstream
 *   model, e.g. `elevenlabs/eleven_multilingual_v2`
 */
export type SpekoModelId = 'auto' | 'auto-fast' | 'auto-quality' | 'auto-cheap' | (string & {});

export interface ParsedModelId {
  /** Optimization preset implied by an `auto-*` model id. */
  optimizeFor?: SpekoOptimizeFor;
  /** Upstream provider slug pinned via the model id. */
  provider?: string;
  /** Upstream model pinned via the model id (`provider/model` form). */
  model?: string;
}

const AUTO_PRESETS: Record<string, SpekoOptimizeFor> = {
  auto: 'balanced',
  'auto-fast': 'latency',
  'auto-quality': 'accuracy',
  'auto-cheap': 'cost',
};

export function parseModelId(modelId: string): ParsedModelId {
  const preset = AUTO_PRESETS[modelId];
  if (preset !== undefined) {
    // `auto` means "router default" - don't force `balanced` so the
    // organization's routing policy stays in control.
    return modelId === 'auto' ? {} : { optimizeFor: preset };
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
