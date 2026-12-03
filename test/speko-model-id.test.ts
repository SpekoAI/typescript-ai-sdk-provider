import { describe, expect, it } from 'vitest';
import { parseModelId, routingFor } from '../src/speko-model-id.js';

describe('parseModelId', () => {
  it('maps auto to the router default', () => {
    expect(parseModelId('auto')).toEqual({});
  });

  it('maps auto-* presets to router objectives', () => {
    expect(parseModelId('auto-fast')).toEqual({ objective: 'latency' });
    expect(parseModelId('auto-quality')).toEqual({ objective: 'quality' });
    expect(parseModelId('auto-cheap')).toEqual({ objective: 'cost' });
  });

  it('treats a bare id as a provider pin', () => {
    expect(parseModelId('deepgram')).toEqual({ provider: 'deepgram' });
  });

  it('splits provider/model pins, keeping slashes inside the model', () => {
    expect(parseModelId('elevenlabs/eleven_multilingual_v2')).toEqual({
      provider: 'elevenlabs',
      model: 'eleven_multilingual_v2',
    });
    expect(parseModelId('together/meta-llama/x')).toEqual({ provider: 'together', model: 'meta-llama/x' });
  });

  it('refuses a pin missing its provider or model', () => {
    expect(() => parseModelId('deepgram/')).toThrow(/provider\/model/);
    expect(() => parseModelId('/nova-3')).toThrow(/provider\/model/);
  });
});

describe('routingFor', () => {
  it('omits routing for plain auto', () => {
    expect(routingFor(parseModelId('auto')).routing).toBeUndefined();
  });

  it('sends an auto objective', () => {
    expect(routingFor(parseModelId('auto-fast')).routing).toEqual({ mode: 'auto', objective: 'latency' });
  });

  it('restricts auto routing to a pinned provider', () => {
    expect(routingFor(parseModelId('deepgram')).routing).toEqual({
      mode: 'auto',
      allow_providers: ['deepgram'],
    });
  });

  it('routes provider/model explicitly, with no auto fields', () => {
    expect(routingFor(parseModelId('deepgram/nova-3')).routing).toEqual({
      mode: 'explicit',
      provider: 'deepgram',
      model: 'nova-3',
    });
  });

  it('reports an objective an explicit route cannot take', () => {
    expect(routingFor(parseModelId('deepgram/nova-3'), { objective: 'cost' }).objectiveIgnored).toBe(true);
  });

  it('lets providers override a provider-only id', () => {
    expect(routingFor(parseModelId('deepgram'), { providers: ['a', 'b'], objective: 'cost' }).routing).toEqual({
      mode: 'auto',
      objective: 'cost',
      allow_providers: ['a', 'b'],
    });
  });

  it('refuses providers next to an exact provider/model pin', () => {
    expect(() => routingFor(parseModelId('deepgram/nova-3'), { providers: ['cartesia'] })).toThrow(/exact model/);
  });
});
