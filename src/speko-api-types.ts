/**
 * Wire types for the Speko router routes this provider wraps, from its
 * relayapi spec: `POST /v1/tts/speech` and `POST /v1/stt/transcriptions`.
 */
import type { SpekoRouting } from './speko-model-id.js';

export type { SpekoRouting };

/** Output format of a speech request. This provider asks for mono 16-bit PCM. */
export type SpekoAudioConfig = {
  encoding: 'pcm_s16le' | 'opus';
  sample_rate_hz: number;
  channels: number;
};

/** JSON body of `POST /v1/tts/speech`. Response: raw audio in `audio`'s format. */
export type SpekoSpeechRequest = {
  input: string;
  audio: SpekoAudioConfig;
  routing?: SpekoRouting;
  voice?: string;
  language?: string;
  options?: { provider_options: Record<string, Record<string, boolean | number | string>> };
};

/** The `request` part of `POST /v1/stt/transcriptions`; the `audio` part follows it. */
export type SpekoTranscriptionRequest = {
  routing?: SpekoRouting;
  language?: string;
  options?: { keywords?: string[]; word_timestamps?: boolean; diarization?: boolean };
};

/** Where the router sent a request. */
export type SpekoRoute = {
  provider: string;
  model: string;
  region: string;
  attempt_id: string;
};

/** `POST /v1/stt/transcriptions` response. */
export type SpekoTranscriptionResponse = {
  text: string;
  confidence?: number;
  segments?: { text: string; start_ms: number; end_ms: number; speaker?: string; language?: string }[];
  words?: { text: string; start_ms: number; end_ms: number; speaker?: string }[];
  route: SpekoRoute;
  usage: { duration_ms?: number };
};
