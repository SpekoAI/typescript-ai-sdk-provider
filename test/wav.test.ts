import { describe, expect, it } from 'vitest';
import { isPcm16Wav, isWav, pcmToWav, wavDurationInSeconds } from '../src/wav.js';

describe('isWav', () => {
  it('accepts a RIFF/WAVE header and refuses anything else', () => {
    expect(isWav(pcmToWav(new Uint8Array([1, 2]), { sampleRate: 16000 }))).toBe(true);
    expect(isWav(new Uint8Array([0x49, 0x44, 0x33, 0, 0, 0, 0, 0, 0, 0, 0, 0]))).toBe(false);
    expect(isWav(new Uint8Array(0))).toBe(false);
  });
});

describe('pcmToWav', () => {
  it('writes a correct RIFF header for 24 kHz mono s16le', () => {
    const pcm = new Uint8Array([1, 2, 3, 4, 5, 6]);
    const wav = pcmToWav(pcm, { sampleRate: 24000 });
    const view = new DataView(wav.buffer);

    expect(wav.byteLength).toBe(44 + pcm.byteLength);
    expect(String.fromCharCode(...wav.slice(0, 4))).toBe('RIFF');
    expect(view.getUint32(4, true)).toBe(36 + pcm.byteLength);
    expect(String.fromCharCode(...wav.slice(8, 12))).toBe('WAVE');
    expect(String.fromCharCode(...wav.slice(12, 16))).toBe('fmt ');
    expect(view.getUint32(16, true)).toBe(16); // fmt chunk size
    expect(view.getUint16(20, true)).toBe(1); // PCM
    expect(view.getUint16(22, true)).toBe(1); // mono
    expect(view.getUint32(24, true)).toBe(24000); // sample rate
    expect(view.getUint32(28, true)).toBe(48000); // byte rate
    expect(view.getUint16(32, true)).toBe(2); // block align
    expect(view.getUint16(34, true)).toBe(16); // bits per sample
    expect(String.fromCharCode(...wav.slice(36, 40))).toBe('data');
    expect(view.getUint32(40, true)).toBe(pcm.byteLength);
    expect([...wav.slice(44)]).toEqual([...pcm]);
  });

  it('carries a non-default sample rate through the header', () => {
    const wav = pcmToWav(new Uint8Array(4), { sampleRate: 48000 });
    const view = new DataView(wav.buffer);
    expect(view.getUint32(24, true)).toBe(48000);
    expect(view.getUint32(28, true)).toBe(96000);
  });

  it('pads odd-length PCM to keep the RIFF chunk word-aligned', () => {
    const pcm = new Uint8Array([1, 2, 3]);
    const wav = pcmToWav(pcm, { sampleRate: 24000 });
    const view = new DataView(wav.buffer);

    expect(wav.byteLength).toBe(44 + 3 + 1); // one pad byte
    expect(view.getUint32(4, true)).toBe(36 + 3 + 1); // RIFF size counts the pad
    expect(view.getUint32(40, true)).toBe(3); // data size does not
    expect(wav[47]).toBe(0); // pad byte
  });
});

describe('wavDurationInSeconds', () => {
  it('round-trips through pcmToWav', () => {
    // 1 second of 16 kHz mono s16le = 32000 bytes.
    const wav = pcmToWav(new Uint8Array(32000), { sampleRate: 16000 });
    expect(wavDurationInSeconds(wav)).toBe(1);
  });

  it('returns undefined for non-WAV bytes', () => {
    expect(wavDurationInSeconds(new Uint8Array([1, 2, 3]))).toBeUndefined();
    expect(wavDurationInSeconds(new Uint8Array(64))).toBeUndefined();
  });
});

describe('isPcm16Wav', () => {
  it('accepts 16-bit PCM and refuses 24-bit or float WAV', () => {
    expect(isPcm16Wav(pcmToWav(new Uint8Array(4), { sampleRate: 16000 }))).toBe(true);
    expect(isPcm16Wav(pcmToWav(new Uint8Array(6), { sampleRate: 16000, bitsPerSample: 24 }))).toBe(false);
    const float = pcmToWav(new Uint8Array(8), { sampleRate: 16000, bitsPerSample: 32 });
    new DataView(float.buffer).setUint16(20, 3, true);
    expect(isPcm16Wav(float)).toBe(false);
  });
});
