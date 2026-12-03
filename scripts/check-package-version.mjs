import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createSpeko, VERSION } from '../dist/index.js';

// The smallest valid WAV: transcription refuses anything else before a request.
const wav = new Uint8Array(44);
wav.set(new TextEncoder().encode('RIFF'), 0);
wav.set(new TextEncoder().encode('WAVE'), 8);
// A 16-bit PCM fmt chunk: the provider refuses any other WAV before the request.
wav.set(new TextEncoder().encode('fmt '), 12);
const header = new DataView(wav.buffer);
header.setUint32(16, 16, true);
header.setUint16(20, 1, true);
header.setUint16(22, 1, true);
header.setUint32(24, 16000, true);
header.setUint32(28, 32000, true);
header.setUint16(32, 2, true);
header.setUint16(34, 16, true);
wav.set(new TextEncoder().encode('data'), 36);

const manifest = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
const marker = `${manifest.name}/${manifest.version}`;
const requests = [];
const provider = createSpeko({
  apiKey: 'sk_speko_version_check',
  baseURL: 'https://provider-version.invalid',
  headers: { 'user-agent': 'caller/1', 'x-session-id': 'synthetic-session' },
  fetch: async (url, options) => {
    requests.push({ url, method: options.method, headers: new Headers(options.headers) });
    return Response.json(
      {
        error: {
          code: 'authentication_failed',
          message: 'Synthetic rejection',
          hint: 'Synthetic',
          retryable: false,
        },
      },
      { status: 401 },
    );
  },
});

for (const invoke of [
  () => provider.speech().doGenerate({ text: '', providerOptions: {} }),
  () =>
    provider.transcription().doGenerate({
      audio: wav,
      mediaType: 'audio/wav',
      providerOptions: {},
    }),
]) {
  await assert.rejects(invoke, (error) => error.statusCode === 401);
}

assert.deepEqual(
  requests.map(({ url, method }) => ({ url, method })),
  ['/v1/tts/speech', '/v1/stt/transcriptions'].map((path) => ({
    url: `https://provider-version.invalid${path}`,
    method: 'POST',
  })),
);
for (const { headers } of requests) {
  assert.equal(headers.get('authorization'), 'Bearer sk_speko_version_check');
  assert.equal(headers.get('x-session-id'), 'synthetic-session');
  const userAgent = headers.get('user-agent').split(/\s+/);
  assert(userAgent.includes('caller/1'), 'Preserve the caller User-Agent');
  assert(
    userAgent.includes(marker),
    'Provider User-Agent must match package.json before publication',
  );
}
assert.equal(
  VERSION,
  manifest.version,
  'Provider VERSION must match package.json before publication',
);
console.log(`Provider request version matches package.json: ${marker}`);
