import { ConditionalCheckFailedException } from '@aws-sdk/client-dynamodb';
import { HeadObjectCommand, NotFound, S3Client } from '@aws-sdk/client-s3';
import {
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  UpdateCommand,
} from '@aws-sdk/lib-dynamodb';
import { mockClient } from 'aws-sdk-client-mock';
import { beforeEach, describe, expect, it, vi } from 'vitest';
// Because of vi.mock below, this import is the fake function, not the real one.
import { createPresignedPost } from '@aws-sdk/s3-presigned-post';
import { MAX_FILE_SIZE } from '@cloudbox/shared';
import { apiEvent, context } from '../testing/events.js';
import { handler as completeUpload } from './completeUpload.js';
import { handler as createUpload } from './createUpload.js';

const ddb = mockClient(DynamoDBDocumentClient);
const s3 = mockClient(S3Client);

// createPresignedPost is a plain function, not a client.send(), so aws-sdk-client-mock
// cannot intercept it: Vitest replaces the whole module with a fake one instead.
vi.mock('@aws-sdk/s3-presigned-post', () => ({ createPresignedPost: vi.fn() }));

const FOLDER_ID = '11111111-1111-4111-8111-111111111111';
const FILE_ID = '22222222-2222-4222-8222-222222222222';
const NOW = '2026-12-01T10:00:00.000Z';

// A pending file as stored in the table: no index keys yet, internal status PENDING.
const pendingRecord = {
  PK: 'USER#user-a',
  SK: `ITEM#${FILE_ID}`,
  id: FILE_ID,
  type: 'FILE',
  name: 'photo.png',
  parentId: 'root',
  size: 1024,
  contentType: 'image/png',
  status: 'PENDING',
  createdAt: NOW,
  updatedAt: NOW,
};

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
  s3.reset();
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

describe('POST /files/{id}/complete', () => {
  const complete = (sub?: string, id = FILE_ID) =>
    completeUpload(apiEvent({ sub, pathParameters: { id } }), context);

  beforeEach(() => {
    ddb.on(GetCommand).resolves({ Item: pendingRecord });
    s3.on(HeadObjectCommand).resolves({ ContentLength: 1024 });
    ddb.on(UpdateCommand).resolves({
      Attributes: {
        ...pendingRecord,
        status: 'READY',
        GSI1PK: 'USER#user-a#PARENT#root',
        GSI1SK: '2#photo.png',
      },
    });
  });

  it('checks the object in S3, then marks the file READY and adds the index keys', async () => {
    const res = await complete('user-a');

    expect(res.statusCode).toBe(200);
    const { item } = bodyOf(res);
    expect(item).toMatchObject({ id: FILE_ID, type: 'FILE', name: 'photo.png' });
    expect(item).not.toHaveProperty('status'); // internal only

    // It looked for exactly this user's object.
    const head = s3.commandCalls(HeadObjectCommand)[0]!.args[0].input;
    expect(head).toEqual({ Bucket: 'test-bucket', Key: `user-a/${FILE_ID}` });

    // One atomic update: only if still PENDING, and it adds the keys that put it in the index.
    const update = ddb.commandCalls(UpdateCommand)[0]!.args[0].input;
    expect(update.Key).toEqual({ PK: 'USER#user-a', SK: `ITEM#${FILE_ID}` });
    expect(update.ConditionExpression).toBe('#status = :pending');
    expect(update.ExpressionAttributeValues).toMatchObject({
      ':ready': 'READY',
      ':pending': 'PENDING',
      ':pk': 'USER#user-a#PARENT#root',
      ':sk': '2#photo.png',
    });
    expect(update.ReturnValues).toBe('ALL_NEW');
  });

  it('answers 409 when nothing was uploaded to S3, without touching the record', async () => {
    s3.on(HeadObjectCommand).rejects(new NotFound({ message: 'not found', $metadata: {} }));

    const res = await complete('user-a');

    expect(res.statusCode).toBe(409);
    expect(ddb.commandCalls(UpdateCommand)).toHaveLength(0);
  });

  it('answers 409 when the upload was already completed', async () => {
    ddb
      .on(UpdateCommand)
      .rejects(new ConditionalCheckFailedException({ message: 'not pending', $metadata: {} }));

    const res = await complete('user-a');

    expect(res.statusCode).toBe(409);
    expect(bodyOf(res).message).toBe('Upload already completed');
  });

  it('answers 404 for a folder, or a file that is not the caller’s, before calling S3', async () => {
    // A folder id: it exists, but it is not a file.
    ddb.on(GetCommand).resolves({ Item: { ...pendingRecord, type: 'FOLDER', status: undefined } });
    expect((await complete('user-a')).statusCode).toBe(404);

    // Another user's id: built with user-b's partition, the read finds nothing.
    ddb.on(GetCommand).resolves({});
    expect((await complete('user-b')).statusCode).toBe(404);

    expect(s3.commandCalls(HeadObjectCommand)).toHaveLength(0);
    expect(ddb.commandCalls(UpdateCommand)).toHaveLength(0);
  });

  it('rejects an id that is not a UUID with 400', async () => {
    expect((await complete('user-a', 'root')).statusCode).toBe(400);
  });

  it('answers 500 without leaking details when S3 fails for another reason', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    s3.on(HeadObjectCommand).rejects(new Error('arn:aws:s3:::secret-bucket AccessDenied'));

    const res = await complete('user-a');

    expect(res.statusCode).toBe(500);
    expect(res.body).not.toContain('secret');
  });
});
