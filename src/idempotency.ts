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
  for (const [name, value] of Object.entries(callHeaders ?? {})) {
    // A blank call key is a missing operation id, not "mint one": a fresh key
    // would let a retry of the same operation be charged again.
    if (isKeyHeader(name) && value !== undefined && value.trim() === '') {
      throw new InvalidArgumentError({
        argument: 'headers',
        message: 'Idempotency-Key is blank. Pass the operation id, or leave the header out to get a fresh key.',
      });
    }
  }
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
 * A router refusal that never reached admission, so retrying it cannot charge
 * twice: a 429 (slot or admission refusal), or a draining task's
 * `503 provider_unavailable` with no `request_id`. Nothing broader: a 500
 * after the lease expired also lacks a `request_id`, yet the work was billed.
 */
function refusedBeforeAdmission(error: APICallError): boolean {
  if (error.statusCode === 429) return true;
  if (error.statusCode !== 503) return false;
  const body = (error.data as { error?: { code?: unknown; request_id?: unknown } } | undefined)?.error;
  return body?.code === 'provider_unavailable' && (body.request_id === undefined || body.request_id === '');
}

/**
 * The AI SDK retries a retryable failure by calling the model again, which
 * mints a fresh key, so the router cannot tell it from a new operation and may
 * charge both (a lost response, or a 5xx after the work was billed). Without a
 * caller's key such a failure is non-retryable unless the router refused it
 * before admission; with one, the retry
 * reuses it and the router dedupes.
 */
export function noRetryAfterUnkeyedSend(error: unknown, generated: boolean): unknown {
  if (generated && APICallError.isInstance(error) && error.isRetryable && !refusedBeforeAdmission(error)) {
    return new APICallError({
      message: `${error.message} Not retried automatically: without an Idempotency-Key a retry could be charged again. Pass one per call to allow retries.`,
      url: error.url,
      requestBodyValues: error.requestBodyValues,
      ...(error.statusCode !== undefined && { statusCode: error.statusCode }),
      ...(error.responseHeaders !== undefined && { responseHeaders: error.responseHeaders }),
      ...(error.responseBody !== undefined && { responseBody: error.responseBody }),
      ...(error.data !== undefined && { data: error.data }),
      cause: error,
      isRetryable: false,
    });
  }
  return error;
}
