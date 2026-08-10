import { SetMetadata } from '@nestjs/common';

export const RAW_RESPONSE_KEY = 'raw_response';

/**
 * Opts a route out of the `{ "data": ... }` envelope.
 *
 * Used by the rejected-rows CSV download, which streams a file body rather
 * than returning a JSON resource.
 */
export const RawResponse = () => SetMetadata(RAW_RESPONSE_KEY, true);
