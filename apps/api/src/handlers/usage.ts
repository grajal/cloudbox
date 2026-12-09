import { QUOTA_BYTES, UsageResponse } from '@cloudbox/shared';
import middy from '@middy/core';
import type { APIGatewayProxyStructuredResultV2 } from 'aws-lambda';
import { getUserId, json, type ApiEvent } from '../lib/http.js';
import { httpErrorHandler } from '../lib/middleware.js';
import { getUsage } from '../repos/items.js';

/** GET /usage: how much storage the caller uses, and their limit. */
const baseHandler = async (event: ApiEvent): Promise<APIGatewayProxyStructuredResultV2> => {
  const sub = getUserId(event);
  const usedBytes = await getUsage(sub);

  return json(200, UsageResponse.parse({ usedBytes, quotaBytes: QUOTA_BYTES }));
};

export const handler = middy(baseHandler).use(httpErrorHandler());
