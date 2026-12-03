import { createJsonErrorResponseHandler } from '@ai-sdk/provider-utils';
import { z } from 'zod/v4';

/**
 * The router's error envelope, e.g.
 * `{"error":{"code":"insufficient_credit","message":"…","hint":"…","retryable":false,"request_id":"…"}}`.
 */
export const spekoErrorDataSchema = z.object({
  error: z.object({
    code: z.string(),
    message: z.string(),
    hint: z.string().optional(),
    retryable: z.boolean().optional(),
    request_id: z.string().optional(),
  }),
});

export type SpekoErrorData = z.infer<typeof spekoErrorDataSchema>;

export const spekoFailedResponseHandler = createJsonErrorResponseHandler({
  errorSchema: spekoErrorDataSchema,
  errorToMessage: ({ error }) =>
    `${error.message} (${error.code})${error.hint ? `: ${error.hint}` : ''}`,
  isRetryable: (response, data) =>
    data?.error.retryable ?? (response.status === 429 || response.status >= 500),
});
