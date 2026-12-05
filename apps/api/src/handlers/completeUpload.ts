import { ItemId, ItemResponse } from '@cloudbox/shared';
import middy from '@middy/core';
import type { APIGatewayProxyStructuredResultV2 } from 'aws-lambda';
import { HttpError } from '../lib/errors.js';
import { getUserId, json, parsePathParam, type ApiEvent } from '../lib/http.js';
import { httpErrorHandler } from '../lib/middleware.js';
import { getItem, markFileReady } from '../repos/items.js';
import { fileExists, objectKey } from '../repos/storage.js';

/** POST /files/{id}/complete: confirm an upload and make the file visible in its folder. */
const baseHandler = async (event: ApiEvent): Promise<APIGatewayProxyStructuredResultV2> => {
  const sub = getUserId(event);
  const id = parsePathParam(event, 'id', ItemId);

  // 1. It must be one of the caller's files (someone else's id finds nothing: 404).
  const existing = await getItem(sub, id);
  if (existing?.type !== 'FILE') throw new HttpError(404, 'File not found');

  // 2. The bytes must really be in S3: a client can't complete an upload it never made.
  const exists = await fileExists(objectKey(sub, id));
  if (!exists) throw new HttpError(409, 'Upload failed');

  // 3. Mark it READY and add the index keys, so it appears in its folder (409 if already done).
  const item = await markFileReady(sub, existing);

  return json(200, ItemResponse.parse({ item }));
};

export const handler = middy(baseHandler).use(httpErrorHandler());
