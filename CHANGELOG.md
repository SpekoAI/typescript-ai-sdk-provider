# Changelog

## 1.0.0

For the new Speko platform: speech and transcription go to the Speko router.
Published under the npm dist-tag `next` until the platform swap. See
[MIGRATION.md](MIGRATION.md).

- The host is the router: `baseURL` or `SPEKO_ROUTER_URL`, required. There is no default host.
- API keys must start with `sk_speko_`.
- Speech calls `POST /v1/tts/speech`; transcription calls `POST /v1/stt/transcriptions` (multipart). PCM16 WAV works on earlier routers. Other audio containers and WAV encodings require native decoding.
- `optimizeFor` is now `objective` (`accuracy` is now `quality`). `region`, `model`, `spokenForm`, `sttOptions` and `keywords` are removed. New: `sampleRate` and `providerOptions` for speech.
- `providerMetadata.speko` reports `provider`, `model`, `region`, `requestId`, `attemptId` (and `characters` for speech). Transcription also reports provider `confidence` or `null`. The old `failoverCount` and `scoresRunId` fields are gone.
- Errors carry the router's code and hint; `isRetryable` follows the router's `retryable` when the call has its own `Idempotency-Key`, and is false otherwise unless the router refused the call before admission.
- Exported wire types follow the router: `SpekoRouting`, `SpekoSpeechRequest`, `SpekoTranscriptionRequest`, `SpekoTranscriptionResponse`, `SpekoRoute`, `SpekoAudioConfig`. `SpekoIntent`, `SpekoConstraints`, `SpekoSynthesizeAPITypes`, `SpekoTranscribeDoneEvent` and `SpekoOptimizeFor` (now `SpekoObjective`) are removed.

## 0.1.1

### Fixes

- Align the 0.1.1 request marker with package metadata. The 0.1.0 release already reports its correct version.
- Check emitted speech and transcription markers before publication.

## 0.1.0

Initial release, implementing the Vercel AI SDK provider specification v4
(`ai` v7, `@ai-sdk/provider` 4.x).

- `createSpeko` / `speko` provider factory (`apiKey`, `baseURL`, `headers`,
  `fetch`; reads `SPEKO_API_KEY`).
- `speko.speech(modelId)` - `SpeechModelV4` over Speko's routed
  `POST /v1/synthesize` endpoint. Wraps the raw PCM response into a WAV
  container at the routed provider's sample rate (`outputFormat: 'pcm'`
  opts out).
- `speko.transcription(modelId)` - `TranscriptionModelV4` over Speko's
  routed `POST /v1/transcribe` SSE endpoint.
- Routing model ids: `auto`, `auto-fast`, `auto-quality`, `auto-cheap`,
  provider pinning (`deepgram`), and `provider/model` pinning
  (`elevenlabs/eleven_multilingual_v2`).
- Per-call routing controls via `providerOptions.speko`: `language`,
  `region`, `optimizeFor`, `providers` (routing + failover pool),
  `keywords` (STT biasing), `model` (TTS upstream override), `spokenForm`.
- Routing observability via `providerMetadata.speko` (`provider`, `model`,
  `contentType`/`sampleRate`/`confidence`, `failoverCount`, `scoresRunId`).
