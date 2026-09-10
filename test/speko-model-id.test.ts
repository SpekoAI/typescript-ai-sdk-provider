import { describe, expect, it } from 'vitest';
import { parseModelId } from '../src/speko-model-id.js';

describe('parseModelId', () => {
  it('maps auto to the router default (no forced preset)', () => {
    expect(parseModelId('auto')).toEqual({});
  });

  it('maps auto-* presets to optimizeFor values', () => {
    expect(parseModelId('auto-fast')).toEqual({ optimizeFor: 'latency' });
    expect(parseModelId('auto-quality')).toEqual({ optimizeFor: 'accuracy' });
    expect(parseModelId('auto-cheap')).toEqual({ optimizeFor: 'cost' });
  });

  it('treats a bare id as a provider pin', () => {
    expect(parseModelId('deepgram')).toEqual({ provider: 'deepgram' });
  });

  it('splits provider/model pins', () => {
    expect(parseModelId('elevenlabs/eleven_multilingual_v2')).toEqual({
      provider: 'elevenlabs',
      model: 'eleven_multilingual_v2',
    });
  });

  it('keeps slashes inside the model part', () => {
    expect(parseModelId('openai/tts-1/hd')).toEqual({
      provider: 'openai',
      model: 'tts-1/hd',
    });
  });

  it('ignores an empty model part', () => {
    expect(parseModelId('deepgram/')).toEqual({ provider: 'deepgram' });
  });
});
