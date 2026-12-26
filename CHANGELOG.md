# Changelog

## Unreleased

### Fixes

- Report a transcript that stops before the audio ends as a warning, and give
  it no segment.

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
