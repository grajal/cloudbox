import { CreateUploadRequest, CreateUploadResponse } from '@cloudbox/shared';
import middy from '@middy/core';
import type { APIGatewayProxyStructuredResultV2 } from 'aws-lambda';
import { getUserId, json, parseBody, type ApiEvent } from '../lib/http.js';
import { httpErrorHandler } from '../lib/middleware.js';
import { createPendingFile } from '../repos/items.js';
import { createUploadPost, objectKey } from '../repos/storage.js';

/** POST /files: save a pending file and return a presigned POST */
const baseHandler = async (event: ApiEvent): Promise<APIGatewayProxyStructuredResultV2> => {
  const sub = getUserId(event);
  const input = parseBody(event, CreateUploadRequest);
  const item = await createPendingFile(sub, input);
  const upload = await createUploadPost({
    key: objectKey(sub, item.id),
    size: input.size,
    contentType: input.contentType,
  });

  return json(201, CreateUploadResponse.parse({ item, upload }));
};

export const handler = middy(baseHandler).use(httpErrorHandler());
