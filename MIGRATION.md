# Migrating to @spekoai/ai-sdk-provider 1.0

1.0 calls the Speko router of the new platform. Until the platform swap it is
published under the npm dist-tag `next`:

```sh
npm install @spekoai/ai-sdk-provider@next
```

## Host and key

| 0.x | 1.0 |
| --- | --- |
| `baseURL` defaulted to `https://api.speko.dev` | `baseURL` is the router host, from the option or `SPEKO_ROUTER_URL`; required, no default |
| any `SPEKO_API_KEY` | the key must start with `sk_speko_` (created in the new console) |

Set `Idempotency-Key` per call in `headers`, not on the provider (refused there). Without it, a failed call is not retried automatically unless the router refused it before admission (a 429, or a draining task's 503 `provider_unavailable`); a blank key is refused.

A missing, blank or relative host throws `LoadSettingError`, and a missing or legacy key throws
`LoadAPIKeyError`, before any request.

## Speech

`POST /v1/synthesize` became `POST /v1/tts/speech`.

| 0.x | 1.0 |
| --- | --- |
| `speed` | mapped to the provider speed control on supported explicit model IDs. For auto routing use `providerOptions.speko.providerOptions` |
| `instructions` | mapped to explicit Gemini 3.8 Flash or Flash Lite one-shot TTS. For auto routing use `providerOptions.speko.providerOptions` |
| sample rate chosen by the provider | you choose it: `providerOptions.speko.sampleRate` (default 24000; `hamsa/default` takes only 8000 or 16000) |
| `providerOptions.speko.model` | use a `provider/model` model id |
| `providerOptions.speko.spokenForm` | maps to native normalization on explicit Cartesia Sonic 3.6 models |
| `language` defaulted to `en` | omitted means English on the router |

## Transcription

`POST /v1/transcribe` (raw body, `X-Speko-*` headers, SSE response) became
`POST /v1/stt/transcriptions` (multipart `request` then `audio`, JSON response).

- Pass the original WAV, MP3, M4A, OGG, FLAC or WebM audio. A router that
  offers native file decoding handles compressed files and WAV encodings
  such as 24-bit PCM. Use PCM16 WAV with an earlier router. For decoded signed
  samples, call `pcm16ToWav(samples, { sampleRate, channels })` first.
- `providerOptions.speko.sttOptions` is removed; use `language`.
- Set `providerOptions.speko.keywords`, `wordTimestamps`, or `diarization` on
  supporting models with router and cell releases that serve native file options. Word
  timings are available in Speko provider metadata when returned.
- `segments` come from the router with real timings. `durationInSeconds` uses
  the billed duration when present. Without it, the SDK uses the duration it
  can read from PCM16 WAV and leaves it undefined for other inputs. Provider
  confidence is available in `providerMetadata.speko.confidence`.

## Routing options

| 0.x | 1.0 |
| --- | --- |
| `optimizeFor: 'balanced' \| 'accuracy' \| 'latency' \| 'cost'` | `objective: 'balanced' \| 'quality' \| 'latency' \| 'cost'` |
| `auto-quality` meant `accuracy` | `auto-quality` means `quality` |
| `region` | removed: the router picks its own region and reports it |
| `providers` | auto routing among these providers; refused (`InvalidArgumentError`) next to a `provider/model` id |
| `provider/model` id | explicit routing to that provider and model; an `objective` is ignored with a warning |

## Metadata and errors

`providerMetadata.speko` is `{ provider, model, region, attemptId, requestId,
characters, sampleRate, outputFormat }` for speech and `{ provider, model, region,
attemptId, requestId, confidence }` for transcription, plus segment speaker
and language labels when the router returns them. The confidence is a number
or `null`. The old `failoverCount` and `scoresRunId` fields are gone.

Errors are `APICallError` with the message `<message> (<code>): <hint>`.
`isRetryable` is the router's `retryable` when the call has its own
`Idempotency-Key`; without one it is false unless the router refused the call
before admission (see above).
