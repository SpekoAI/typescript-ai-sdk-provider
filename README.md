# @spekoai/ai-sdk-provider

[Speko](https://speko.com) provider for the [Vercel AI SDK](https://ai-sdk.dev) -
routed speech and transcription across every voice provider.

Speko is an OpenRouter-style routing layer for the voice stack (TTS + STT).
One API key, one provider entry in your AI SDK code, and Speko's
benchmark-driven router picks the best upstream provider (ElevenLabs,
Cartesia, Deepgram, AssemblyAI, OpenAI, and more) per request - and fails
over automatically when a provider degrades.

Implements the AI SDK provider specification v4 (`SpeechModelV4` +
`TranscriptionModelV4`), for `ai` v7.

## Install

```sh
npm install @spekoai/ai-sdk-provider@next ai
```

## Setup

1.x calls the Speko router. Set the router host and an API key (`sk_speko_...`,
created in the Speko console), or pass them explicitly. There is no default
host.

```ts
import { createSpeko } from '@spekoai/ai-sdk-provider';

const speko = createSpeko({
  apiKey: process.env.SPEKO_API_KEY,
  baseURL: process.env.SPEKO_ROUTER_URL,
});
```

The default instance reads `SPEKO_API_KEY` and `SPEKO_ROUTER_URL` from the
environment:

```ts
import { speko } from '@spekoai/ai-sdk-provider';
```

## Speech

```ts
import { speko } from '@spekoai/ai-sdk-provider';
import { generateSpeech } from 'ai';

const { audio } = await generateSpeech({
  model: speko.speech('auto'),
  text: 'Welcome to Speko.',
  providerOptions: {
    speko: { language: 'en', objective: 'latency' },
  },
});

// audio.uint8Array - WAV bytes. The router returns raw 16-bit mono PCM at
// the requested sample rate (24 kHz unless providerOptions.speko.sampleRate);
// this provider wraps it in a WAV container.
```

Pass `outputFormat: 'pcm'` to receive the raw s16le mono PCM instead of WAV.

## Transcription

```ts
import { speko } from '@spekoai/ai-sdk-provider';
import { transcribe } from 'ai';
import { readFile } from 'node:fs/promises';

const result = await transcribe({
  model: speko.transcription('auto'),
  audio: await readFile('call.wav'),
  providerOptions: {
    speko: {
      language: 'es-MX',
    },
  },
});

console.log(result.text);
console.log(result.providerMetadata.speko);
// { provider: 'deepgram', model: 'nova-3', region: '...', attemptId: '...', requestId: '...', confidence: 0.93 }
```

Pass the original WAV, MP3, M4A, OGG, FLAC or WebM for file and URL inputs.
Files other than PCM16 WAV require native decoding on the router. For decoded
signed samples in an `Int16Array`, use `pcm16ToWav(samples, { sampleRate, channels })`
from this package and pass its result as `audio`. Channels default to mono.

## Model ids

The model id selects a routing strategy, not a single model:

| Model id | Behavior |
| --- | --- |
| `auto` | The router picks (objective `balanced`) |
| `auto-fast` | Objective `latency` |
| `auto-quality` | Objective `quality` |
| `auto-cheap` | Objective `cost` |
| `deepgram` | Auto routing among that provider's models only |
| `cartesia/sonic-3.6` | Explicit routing to that provider and model |

```ts
speko.transcription('auto-quality');
speko.speech('cartesia/sonic-3.6');
```

## Routing options (`providerOptions.speko`)

This is where Speko differs from single-vendor providers: the options
control the router, not one model.

| Option | Applies to | Description |
| --- | --- | --- |
| `language` | both | BCP-47 language tag, e.g. `en`, `es-MX`. Omitted means English for speech |
| `objective` | both | `balanced` \| `quality` \| `latency` \| `cost`; overrides the model id preset |
| `providers` | both | Auto routing among these providers only; overrides a provider-only model id, and is refused next to a `provider/model` id |
| `sampleRate` | speech | Output sample rate in Hz, 8000 to 192000. Default 24000; some models take fewer rates (`hamsa/default`: 8000 or 16000 only) |
| `providerOptions` | speech | The vendor's own settings by provider, e.g. `{ cartesia: { speed: 1.1 } }` |
| `spokenForm` | speech | Native normalization on `cartesia/sonic-3.6`. `true` selects `auto` and `false` selects `off` |
| `keywords`, `wordTimestamps`, `diarization` | transcription | Native file options on models advertising the requested capability. Requires the router and cell releases that support them |

## Failover

In auto mode the router may fall back to another candidate before the call
returns; `providerMetadata.speko` names the provider, model and attempt that
served it. Use `providers` to control the pool the router may use. A
`provider/model` id routes explicitly and does not fall back.

## Notes

- `segments` have times in seconds. `providerMetadata.speko.confidence`
  is `null` when the provider reports no score. Word timings and speaker
  labels are also available in Speko provider metadata when returned.
- Neutral speech `speed` applies to explicit Cartesia Sonic 3, 3.5 and 3.6
  and ElevenLabs Flash v2, Flash v2.5 and Multilingual v2. Neutral
  `instructions` apply to `gemini/gemini-3.8-flash-tts` and
  `gemini/gemini-3.8-flash-lite-tts`. These require the matching one-shot
  profiles. For auto routing, pass settings through `providerOptions.speko.providerOptions`.
- Every request carries an `Idempotency-Key`: the one in the call's
  `headers`, otherwise a fresh one. One key is one operation: use a new key
  for each operation, and the same key for retries of it. A key in the
  provider's `headers` is refused, since every call would share it.
- Without your key, a failed call is not retried by the AI SDK unless the
  router refused it before admission (a 429, or a draining task's 503
  `provider_unavailable`), since a retry under a fresh key could be charged
  again. With your key,
  the AI SDK retries and the router dedupes; a retry after the router already
  ran it is refused rather than answered with the earlier output. A blank
  key is refused.
- `languageModel`, `embeddingModel`, and `imageModel` throw
  `NoSuchModelError` - Speko is a voice platform.

## Links

- [Speko documentation](https://docs.speko.dev)
- [TypeScript SDK](https://github.com/SpekoAI/typescript-sdk) (`@spekoai/sdk`)

## License

MIT
