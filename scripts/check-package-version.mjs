import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createSpeko, VERSION } from '../dist/index.js';

const manifest = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
const marker = `${manifest.name}/${manifest.version}`;
const requests = [];
const provider = createSpeko({
  apiKey: 'synthetic-version-check',
  baseURL: 'https://provider-version.invalid',
  headers: { 'user-agent': 'caller/1', 'x-session-id': 'synthetic-session' },
  fetch: async (url, options) => {
    requests.push({ url, method: options.method, headers: new Headers(options.headers) });
    return Response.json(
      { error: 'Synthetic rejection', code: 'INVALID_API_KEY' },
      { status: 401 },
    );
  },
});

for (const invoke of [
  () => provider.speech().doGenerate({ text: '', providerOptions: {} }),
  () =>
    provider.transcription().doGenerate({
      audio: new Uint8Array(0),
      mediaType: 'audio/wav',
      providerOptions: {},
    }),
]) {
  await assert.rejects(invoke, (error) => error.statusCode === 401);
}

assert.deepEqual(
  requests.map(({ url, method }) => ({ url, method })),
  ['/v1/synthesize', '/v1/transcribe'].map((path) => ({
    url: `https://provider-version.invalid${path}`,
    method: 'POST',
  })),
);
for (const { headers } of requests) {
  assert.equal(headers.get('authorization'), 'Bearer synthetic-version-check');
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
