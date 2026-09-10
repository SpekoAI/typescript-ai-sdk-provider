/**
 * Minimal WAV (RIFF) helpers.
 *
 * Speko's `/v1/synthesize` returns RAW PCM (s16le, mono, `audio/pcm;rate=N`).
 * AI SDK consumers expect a playable container, so the speech model wraps
 * the PCM into a WAV file. The transcription model uses the header parser
 * to derive `durationInSeconds` from WAV input deterministically.
 */

const RIFF_HEADER_BYTES = 44;

/** Parses the sample rate out of a `audio/pcm;rate=24000` content type. */
export function parsePcmSampleRate(contentType: string | undefined): number | undefined {
  if (!contentType) return undefined;
  const match = /^audio\/pcm\s*;\s*rate=(\d+)/i.exec(contentType.trim());
  if (!match?.[1]) return undefined;
  const rate = Number(match[1]);
  return Number.isFinite(rate) && rate > 0 ? rate : undefined;
}

export interface PcmFormat {
  sampleRate: number;
  /** Defaults to 1 (Speko synthesizes mono). */
  channels?: number;
  /** Defaults to 16 (s16le). */
  bitsPerSample?: number;
}

/** Wraps raw PCM samples into a WAV container. */
export function pcmToWav(pcm: Uint8Array, format: PcmFormat): Uint8Array {
  const channels = format.channels ?? 1;
  const bitsPerSample = format.bitsPerSample ?? 16;
  const blockAlign = (channels * bitsPerSample) / 8;
  const byteRate = format.sampleRate * blockAlign;
  // RIFF chunks are word-aligned: an odd-sized data chunk (possible only on
  // a truncated stream, since s16le frames are even) gets one pad byte that
  // is NOT counted in the data chunk size but IS counted in the RIFF size.
  const padding = pcm.byteLength % 2;

  const out = new Uint8Array(RIFF_HEADER_BYTES + pcm.byteLength + padding);
  const view = new DataView(out.buffer);

  writeAscii(out, 0, 'RIFF');
  view.setUint32(4, 36 + pcm.byteLength + padding, true);
  writeAscii(out, 8, 'WAVE');
  writeAscii(out, 12, 'fmt ');
  view.setUint32(16, 16, true); // fmt chunk size
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, channels, true);
  view.setUint32(24, format.sampleRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bitsPerSample, true);
  writeAscii(out, 36, 'data');
  view.setUint32(40, pcm.byteLength, true);
  out.set(pcm, RIFF_HEADER_BYTES);

  return out;
}

/**
 * Reads the duration of a WAV file from its `fmt ` and `data` chunks.
 * Returns `undefined` for anything that isn't a well-formed RIFF/WAVE file.
 */
export function wavDurationInSeconds(bytes: Uint8Array): number | undefined {
  if (bytes.byteLength < 12) return undefined;
  if (readAscii(bytes, 0, 4) !== 'RIFF' || readAscii(bytes, 8, 4) !== 'WAVE') {
    return undefined;
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let byteRate: number | undefined;
  let dataSize: number | undefined;
  let offset = 12;

  while (offset + 8 <= bytes.byteLength) {
    const chunkId = readAscii(bytes, offset, 4);
    const chunkSize = view.getUint32(offset + 4, true);
    const body = offset + 8;

    if (chunkId === 'fmt ' && body + 12 <= bytes.byteLength) {
      byteRate = view.getUint32(body + 8, true);
    } else if (chunkId === 'data') {
      dataSize = Math.min(chunkSize, bytes.byteLength - body);
    }

    // Chunks are word-aligned: odd sizes are padded with one byte.
    offset = body + chunkSize + (chunkSize % 2);
  }

  if (byteRate === undefined || byteRate === 0 || dataSize === undefined) {
    return undefined;
  }
  return dataSize / byteRate;
}

function writeAscii(target: Uint8Array, offset: number, value: string): void {
  for (let i = 0; i < value.length; i++) {
    target[offset + i] = value.charCodeAt(i);
  }
}

function readAscii(bytes: Uint8Array, offset: number, length: number): string {
  let value = '';
  for (let i = 0; i < length; i++) {
    value += String.fromCharCode(bytes[offset + i] ?? 0);
  }
  return value;
}
