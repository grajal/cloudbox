import { DownloadResponse, ItemId } from '@cloudbox/shared';
import middy from '@middy/core';
import type { APIGatewayProxyStructuredResultV2 } from 'aws-lambda';
import { HttpError } from '../lib/errors.js';
import { getUserId, json, parsePathParam, type ApiEvent } from '../lib/http.js';
import { httpErrorHandler } from '../lib/middleware.js';
import { getReadyFile } from '../repos/items.js';
import { createDownloadUrl, objectKey } from '../repos/storage.js';

/** GET /files/{id}/download: a short-lived link to download one of the caller's files. */
const baseHandler = async (event: ApiEvent): Promise<APIGatewayProxyStructuredResultV2> => {
  const sub = getUserId(event);
  const id = parsePathParam(event, 'id', ItemId);

  const file = await getReadyFile(sub, id);
  if (!file) throw new HttpError(404, 'File not found');

  const url = await createDownloadUrl(objectKey(sub, id), file.name);
  return json(200, DownloadResponse.parse({ url }));
};

export const handler = middy(baseHandler).use(httpErrorHandler());
