/**
 * Request headers with an `Idempotency-Key`: the caller's when one was given
 * (provider or call headers, any case), a fresh UUID otherwise. Later header
 * sets win, as in `combineHeaders`.
 */
export function withIdempotencyKey(
  ...sets: Array<Record<string, string | undefined> | undefined>
): Record<string, string | undefined> {
  const out: Record<string, string | undefined> = {};
  let key: string | undefined;
  for (const set of sets) {
    for (const [name, value] of Object.entries(set ?? {})) {
      if (name.toLowerCase() === 'idempotency-key') {
        if (value !== undefined) key = value;
      } else {
        out[name] = value;
      }
    }
  }
  out['idempotency-key'] = key ?? globalThis.crypto.randomUUID();
  return out;
}
