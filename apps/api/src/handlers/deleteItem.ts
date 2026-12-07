import { ItemId } from '@cloudbox/shared';
import middy from '@middy/core';
import type { APIGatewayProxyStructuredResultV2 } from 'aws-lambda';
import { HttpError } from '../lib/errors.js';
import { getUserId, parsePathParam, type ApiEvent } from '../lib/http.js';
import { httpErrorHandler } from '../lib/middleware.js';
import { deleteItem, getItem, hasChildren } from '../repos/items.js';
import { deleteObject, objectKey } from '../repos/storage.js';

/**
 * DELETE /items/{id}: permanently deletes one of the caller's files, or one of their empty folders.
 * Folders that still have items return 409. Returns 204 with no body.
 */
const baseHandler = async (event: ApiEvent): Promise<APIGatewayProxyStructuredResultV2> => {
  const sub = getUserId(event);
  const id = parsePathParam(event, 'id', ItemId);

  const item = await getItem(sub, id);
  if (!item) throw new HttpError(404, 'Item not found');

  if (item.type === 'FOLDER' && (await hasChildren(sub, item.id)))
    throw new HttpError(409, 'Folder is not empty');

  // S3 first, then DynamoDB: if the row delete fails, the item stays visible and a retry finishes
  // the job (deleting an S3 object twice is fine). The other order could leave billed, orphaned bytes.
  if (item.type === 'FILE') await deleteObject(objectKey(sub, id));
  await deleteItem(sub, id);

  return { statusCode: 204 };
};

export const handler = middy(baseHandler).use(httpErrorHandler());
