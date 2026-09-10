import { createJsonErrorResponseHandler } from '@ai-sdk/provider-utils';
import { z } from 'zod/v4';

/**
 * Error body returned by the Speko API, e.g.
 * `{"error":"No STT provider available for language=xx","code":"NO_PROVIDER_AVAILABLE"}`.
 */
export const spekoErrorDataSchema = z.object({
  error: z.string(),
  code: z.string().optional(),
});

export type SpekoErrorData = z.infer<typeof spekoErrorDataSchema>;

export const spekoFailedResponseHandler = createJsonErrorResponseHandler({
  errorSchema: spekoErrorDataSchema,
  errorToMessage: (data) => data.error,
});
