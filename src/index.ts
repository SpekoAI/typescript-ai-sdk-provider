export type {
  SpekoAudioConfig,
  SpekoRoute,
  SpekoRouting,
  SpekoSpeechRequest,
  SpekoTranscriptionRequest,
  SpekoTranscriptionResponse,
} from './speko-api-types.js';
export type { SpekoModelId } from './speko-model-id.js';
export type {
  SpekoObjective,
  SpekoSpeechProviderOptions,
  SpekoTranscriptionProviderOptions,
} from './speko-options.js';
export type { SpekoProvider, SpekoProviderSettings } from './speko-provider.js';
export { createSpeko, speko } from './speko-provider.js';
export { SpekoSpeechModel } from './speko-speech-model.js';
export { SpekoTranscriptionModel } from './speko-transcription-model.js';
export { pcm16ToWav } from './wav.js';
export { VERSION } from './version.js';
