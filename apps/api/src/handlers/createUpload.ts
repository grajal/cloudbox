import { CreateUploadRequest, CreateUploadResponse, QUOTA_BYTES } from '@cloudbox/shared';
import middy from '@middy/core';
import type { APIGatewayProxyStructuredResultV2 } from 'aws-lambda';
import { HttpError } from '../lib/errors.js';
import { getUserId, json, parseBody, type ApiEvent } from '../lib/http.js';
import { httpErrorHandler } from '../lib/middleware.js';
import { createPendingFile, getUsage } from '../repos/items.js';
import { createUploadPost, objectKey } from '../repos/storage.js';

/** POST /files: save a pending file and return a presigned POST */
const baseHandler = async (event: ApiEvent): Promise<APIGatewayProxyStructuredResultV2> => {
  const sub = getUserId(event);
  const input = parseBody(event, CreateUploadRequest);

  // Early check, so the user doesn't upload a file that can't fit. The real limit is enforced
  // atomically when the upload completes (two uploads at once can both pass this check).
  const used = await getUsage(sub);
  if (used + input.size > QUOTA_BYTES) throw new HttpError(413, 'Storage quota exceeded');

  const item = await createPendingFile(sub, input);
  const upload = await createUploadPost({
    key: objectKey(sub, item.id),
    size: input.size,
    contentType: input.contentType,
  });

  return json(201, CreateUploadResponse.parse({ item, upload }));
};

export const handler = middy(baseHandler).use(httpErrorHandler());
