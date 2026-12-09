import { UsageResponse } from '@cloudbox/shared';
import { apiRequest } from './client';

/** How much storage the signed-in user uses, and their limit. */
export const getUsage = async (): Promise<UsageResponse> =>
  apiRequest('GET', '/usage', UsageResponse);
