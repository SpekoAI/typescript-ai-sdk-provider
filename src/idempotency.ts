import { APICallError, InvalidArgumentError } from '@ai-sdk/provider';

const isKeyHeader = (name: string) => name.toLowerCase() === 'idempotency-key';

/**
 * Request headers with an `Idempotency-Key`. The key is per operation: one
 * set in the call's `headers` is kept (an empty one counts as unset), else a
 * fresh UUID is minted. A key in the provider's headers would be shared by
 * every call, so the router would refuse the second operation; it is refused
 * here instead. Later header sets win, as in `combineHeaders`.
 */
export function withIdempotencyKey(
  providerHeaders: Record<string, string | undefined>,
  callHeaders: Record<string, string | undefined> | undefined,
): { headers: Record<string, string | undefined>; generated: boolean } {
  if (Object.entries(providerHeaders).some(([name, value]) => isKeyHeader(name) && value)) {
    throw new InvalidArgumentError({
      argument: 'headers',
      message: 'Set Idempotency-Key per call (generateSpeech / transcribe headers), not on the provider: one key serves one operation.',
    });
  }
  const headers: Record<string, string | undefined> = {};
  let key: string | undefined;
  for (const set of [providerHeaders, callHeaders ?? {}]) {
    for (const [name, value] of Object.entries(set)) {
      if (isKeyHeader(name)) {
        if (value) key = value;
      } else {
        headers[name] = value;
      }
    }
  }
  headers['idempotency-key'] = key ?? globalThis.crypto.randomUUID();
  return { headers, generated: key === undefined };
}

/**
 * A send that failed with no response may still have reached the router. The
 * AI SDK would retry it by calling the model again, with a fresh key, and the
 * router could run and charge both. Without a caller's key, such a failure is
 * made non-retryable; with one, the retry reuses it and the router dedupes.
 */
export function noRetryAfterUnkeyedSend(error: unknown, generated: boolean): unknown {
  if (generated && APICallError.isInstance(error) && error.isRetryable && error.statusCode === undefined) {
    return new APICallError({
      message: `${error.message} The request may have reached the router, so it is not retried automatically. Pass an Idempotency-Key header per call to make retries safe.`,
      url: error.url,
      requestBodyValues: error.requestBodyValues,
      cause: error,
      isRetryable: false,
    });
  }
  return error;
}
