# Drafted vercel/ai docs PR content

This file stages the two-file docs PR to `vercel/ai` that lists Speko as a
community provider (Soniox precedent: vercel/ai#11787). Do NOT open that PR
until `@spekoai/ai-sdk-provider` is live on npm.

PR title: `docs: add Speko community provider`

Files:

1. `content/providers/05-community-providers/41-speko.mdx` (new; duplicate
   `41-` numbers sort alphabetically, so this lands after `41-soniox`) -
   full content below.
2. `content/docs/02-foundations/02-providers-and-models.mdx` - add one line
   to the community providers list:

```md
- [Speko Provider](/providers/community-providers/speko) (`@spekoai/ai-sdk-provider`)
```

Requirements from the vercel/ai contributing guide: signed commits, pnpm 10,
Node 22, prettier runs on pre-commit, no changeset needed for docs-only PRs.

---

## 41-speko.mdx

````mdx
---
title: 'Speko'
description: 'Learn how to use the Speko provider for the AI SDK.'
---

# Speko Provider

[Speko](https://speko.com) is a routing layer for voice AI: one API that picks
the best upstream speech and transcription provider (ElevenLabs, Cartesia,
Deepgram, AssemblyAI, OpenAI, and more) per request based on live benchmarks,
and fails over automatically when a provider degrades.

The [Speko provider](https://github.com/SpekoAI/typescript-ai-sdk-provider)
contains speech and transcription model support for the Speko API.

## Installation

<Tabs items={['pnpm', 'npm', 'yarn', 'bun']}>
  <Tab>
    <Snippet text="pnpm add @spekoai/ai-sdk-provider" dark />
  </Tab>
  <Tab>
    <Snippet text="npm install @spekoai/ai-sdk-provider" dark />
  </Tab>
  <Tab>
    <Snippet text="yarn add @spekoai/ai-sdk-provider" dark />
  </Tab>
  <Tab>
    <Snippet text="bun add @spekoai/ai-sdk-provider" dark />
  </Tab>
</Tabs>

## Authentication

Set `SPEKO_API_KEY` (an `sk_speko_` key from the Speko console) and
`SPEKO_ROUTER_URL` in your environment, or pass `apiKey` and `baseURL` when
creating the provider.

## Example

```ts
import { speko } from '@spekoai/ai-sdk-provider';
import { generateSpeech, transcribe } from 'ai';
import { readFile } from 'node:fs/promises';

// Speech: Speko routes to the best-ranked TTS provider.
const { audio } = await generateSpeech({
  model: speko.speech('auto'),
  text: 'Welcome to Speko.',
});

// Transcription: Speko routes to the best-ranked STT provider.
const { text } = await transcribe({
  model: speko.transcription('auto'),
  audio: await readFile('call.wav'),
});
```

The model id selects a routing strategy, not a single model: `auto`
(router default), `auto-fast`, `auto-quality`, `auto-cheap`, a provider pin
(`deepgram`), or a provider/model pin (`elevenlabs/eleven_multilingual_v2`).

## Provider options

Use `createSpeko` to customize the provider instance:

```ts
import { createSpeko } from '@spekoai/ai-sdk-provider';

const speko = createSpeko({
  apiKey: process.env.SPEKO_API_KEY,
  baseURL: process.env.SPEKO_ROUTER_URL,
});
```

Options:

- `apiKey`: override `SPEKO_API_KEY` (`sk_speko_...`).
- `baseURL`: the Speko router host; overrides `SPEKO_ROUTER_URL`. Required.
- `headers`: additional request headers.
- `fetch`: custom fetch implementation.

## Routing options

Per-request routing controls are passed via `providerOptions.speko`. They
steer Speko's router rather than a single vendor model:

```ts
const { text } = await transcribe({
  model: speko.transcription('auto'),
  audio,
  providerOptions: {
    speko: {
      language: 'es-MX',
      objective: 'quality',
      providers: ['deepgram', 'assemblyai'],
      keywords: ['Speko', 'Vercel'],
    },
  },
});
```

Available options:

- `language` - BCP-47 language tag (e.g. `en`, `es-MX`). Routing is
  language-aware.
- `objective` - `balanced` | `quality` | `latency` | `cost`. Overrides
  the preset implied by the model id.
- `providers` - Auto routing among these providers only.
- `keywords` - Transcription only: vocabulary-biasing terms.
- `sampleRate` - Speech only: output sample rate in Hz (default 24000).
- `providerOptions` - Speech only: the vendor's own settings by provider,
  e.g. `{ cartesia: { speed: 1.1 } }`.

Every result reports which provider actually served it under
`providerMetadata.speko` (`provider`, `model`, `region`, `requestId`).

Speech responses are WAV (the router returns raw 16-bit mono PCM at the
requested sample rate, which the provider wraps); pass `outputFormat: 'pcm'`
for the raw audio. Transcription takes PCM16 WAV.
````
