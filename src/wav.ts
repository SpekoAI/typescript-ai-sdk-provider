/**
 * Minimal WAV (RIFF) helpers.
 *
 * The router's `/v1/tts/speech` returns raw PCM in the format the request
 * asked for (s16le mono here). AI SDK consumers expect a playable container,
 * so the speech model wraps the PCM into a WAV file. Transcription uses these
 * helpers for raw PCM input and for a duration fallback on PCM16 WAV uploads.
 */

const RIFF_HEADER_BYTES = 44;

/** Encode decoded, interleaved signed 16-bit samples for the transcription input. */
export function pcm16ToWav(samples: Int16Array, { sampleRate, channels = 1 }: { sampleRate: number; channels?: 1 | 2 }): Uint8Array {
  if (!(samples instanceof Int16Array) || samples.length === 0 || (channels !== 1 && channels !== 2) || samples.length % channels !== 0) {
    throw new TypeError('PCM16 needs complete mono or stereo frames in an Int16Array.');
  }
  if (!Number.isInteger(sampleRate) || sampleRate < 8000 || sampleRate > 192000) {
    throw new RangeError('PCM16 sample rate must be an integer from 8000 to 192000 Hz.');
  }
  const bytes = new Uint8Array(samples.length * 2);
  const view = new DataView(bytes.buffer);
  samples.forEach((sample, index) => view.setInt16(index * 2, sample, true));
  return pcmToWav(bytes, { sampleRate, channels });
}

/** A RIFF/WAVE header: bytes 0-3 `RIFF`, 8-11 `WAVE`. */
export function isWav(bytes: Uint8Array): boolean {
  return bytes.byteLength >= 12 && readAscii(bytes, 0, 4) === 'RIFF' && readAscii(bytes, 8, 4) === 'WAVE';
}

/** True for a RIFF/WAVE file whose `fmt ` chunk says integer PCM at 16 bits. */
export function isPcm16Wav(bytes: Uint8Array): boolean {
  if (!isWav(bytes)) return false;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 12;
  while (offset + 8 <= bytes.byteLength) {
    const chunkSize = view.getUint32(offset + 4, true);
    const body = offset + 8;
    if (readAscii(bytes, offset, 4) === 'fmt ') {
      if (body + 16 > bytes.byteLength) return false;
      const audioFormat = view.getUint16(body, true);
      // 0xFFFE (extensible) carries its real format in a sub-format GUID; only plain PCM is read here.
      return audioFormat === 1 && view.getUint16(body + 14, true) === 16;
    }
    offset = body + chunkSize + (chunkSize % 2);
  }
  return false;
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
