import { ItemId, ItemResponse } from '@cloudbox/shared';
import middy from '@middy/core';
import type { APIGatewayProxyStructuredResultV2 } from 'aws-lambda';
import { HttpError } from '../lib/errors.js';
import { getUserId, json, parsePathParam, type ApiEvent } from '../lib/http.js';
import { httpErrorHandler } from '../lib/middleware.js';
import { deleteItem, getItem, markFileReady } from '../repos/items.js';
import { deleteObject, fileExists, objectKey } from '../repos/storage.js';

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

  // 3. Mark it READY and count its size in the caller's usage (409 if already done, 413 if over quota).
  let item;
  try {
    item = await markFileReady(sub, existing);
  } catch (e) {
    if (e instanceof HttpError && e.status === 413) {
      // Over quota: the bytes are already in S3. Remove them and the pending row, so nothing is
      // left behind, billed and invisible. S3 first, then DynamoDB, as in delete.
      await deleteObject(objectKey(sub, id));
      await deleteItem(sub, id);
    }
    throw e;
  }

  return json(200, ItemResponse.parse({ item }));
};

export const handler = middy(baseHandler).use(httpErrorHandler());
