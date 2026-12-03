import { DynamoDBDocumentClient, GetCommand, PutCommand } from '@aws-sdk/lib-dynamodb';
import { mockClient } from 'aws-sdk-client-mock';
import { beforeEach, describe, expect, it, vi } from 'vitest';
// Because of vi.mock below, this import is the fake function, not the real one.
import { createPresignedPost } from '@aws-sdk/s3-presigned-post';
import { MAX_FILE_SIZE } from '@cloudbox/shared';
import { apiEvent, context } from '../testing/events.js';
import { handler as createUpload } from './createUpload.js';

const ddb = mockClient(DynamoDBDocumentClient);

// createPresignedPost is a plain function, not a client.send(), so aws-sdk-client-mock
// cannot intercept it: Vitest replaces the whole module with a fake one instead.
vi.mock('@aws-sdk/s3-presigned-post', () => ({ createPresignedPost: vi.fn() }));

const FOLDER_ID = '11111111-1111-4111-8111-111111111111';

// A valid request body; each test overrides only what it needs.
const upload = (overrides: Record<string, unknown> = {}) => ({
  name: 'photo.png',
  size: 1024,
  contentType: 'image/png',
  ...overrides,
});

const bodyOf = (res: { body?: string }) => JSON.parse(res.body ?? '');

beforeEach(() => {
  ddb.reset();
  vi.mocked(createPresignedPost).mockReset();

  ddb.on(GetCommand).resolves({}); // like the real service: a missing item is an empty result
  ddb.on(PutCommand).resolves({});
  vi.mocked(createPresignedPost).mockResolvedValue({
    url: 'https://test-bucket.s3.eu-west-1.amazonaws.com/',
    fields: { key: 'user-a/x', Policy: 'policy', 'X-Amz-Signature': 'signature' },
  });

  process.env.TABLE_NAME = 'test-table';
  process.env.BUCKET_NAME = 'test-bucket';
});

describe('POST /files', () => {
  it('saves a pending file and answers 201 with a presigned POST', async () => {
    const res = await createUpload(
      apiEvent({ sub: 'user-a', body: upload({ size: 50000 }) }),
      context,
    );

    // The response: the public item and the form the browser will post to S3.
    expect(res.statusCode).toBe(201);
    const { item, upload: form } = bodyOf(res);
    expect(item).toMatchObject({
      type: 'FILE',
      name: 'photo.png',
      parentId: 'root',
      size: 50000,
      contentType: 'image/png',
    });
    expect(item).not.toHaveProperty('status'); // internal only
    expect(form.url).toBe('https://test-bucket.s3.eu-west-1.amazonaws.com/');

    // What was saved: a PENDING record in the caller's partition...
    const put = ddb.commandCalls(PutCommand)[0]!.args[0].input;
    expect(put.Item).toMatchObject({
      PK: 'USER#user-a',
      SK: `ITEM#${item.id}`,
      status: 'PENDING',
    });
    // ...without the index keys, so it stays out of folder listings (sparse index).
    expect(put.Item).not.toHaveProperty('GSI1PK');
    expect(put.Item).not.toHaveProperty('GSI1SK');

    // What was signed: exactly this user's object, with the size limit and the declared type.
    expect(createPresignedPost).toHaveBeenCalledWith(
      expect.anything(), // the S3 client
      expect.objectContaining({
        Bucket: 'test-bucket',
        Key: `user-a/${item.id}`,
        Conditions: expect.arrayContaining([['content-length-range', 1, MAX_FILE_SIZE]]),
        Fields: { 'Content-Type': 'image/png' },
        Expires: 300,
      }),
    );
  });

  it('rejects a file over the size limit with 400, before saving or signing', async () => {
    const res = await createUpload(
      apiEvent({ sub: 'user-a', body: upload({ size: MAX_FILE_SIZE + 1 }) }),
      context,
    );

    expect(res.statusCode).toBe(400);
    expect(bodyOf(res).details[0].message).toBe('File must be 100 MB or smaller');
    expect(ddb.commandCalls(PutCommand)).toHaveLength(0);
    expect(createPresignedPost).not.toHaveBeenCalled();
  });

  it('rejects an empty file, a missing type and an invalid name with 400', async () => {
    for (const body of [
      upload({ size: 0 }),
      upload({ contentType: '' }),
      upload({ name: 'a/b' }),
    ]) {
      const res = await createUpload(apiEvent({ sub: 'user-a', body }), context);
      expect(res.statusCode).toBe(400);
    }
    expect(ddb.commandCalls(PutCommand)).toHaveLength(0);
  });

  it('answers 404 when the parent folder does not exist, before saving or signing', async () => {
    const res = await createUpload(
      apiEvent({ sub: 'user-a', body: upload({ parentId: FOLDER_ID }) }),
      context,
    );

    expect(res.statusCode).toBe(404);
    expect(ddb.commandCalls(PutCommand)).toHaveLength(0);
    expect(createPresignedPost).not.toHaveBeenCalled();
  });

  it('answers 401 when the token has no subject', async () => {
    const res = await createUpload(apiEvent({ body: upload() }), context);

    expect(res.statusCode).toBe(401);
    expect(ddb.calls()).toHaveLength(0);
    expect(createPresignedPost).not.toHaveBeenCalled();
  });
});
