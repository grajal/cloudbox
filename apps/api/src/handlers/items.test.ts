import { TransactionCanceledException } from '@aws-sdk/client-dynamodb';
import { DeleteObjectCommand, S3Client } from '@aws-sdk/client-s3';
import {
  DeleteCommand,
  DynamoDBDocumentClient,
  GetCommand,
  QueryCommand,
  TransactWriteCommand,
} from '@aws-sdk/lib-dynamodb';
import { mockClient } from 'aws-sdk-client-mock';
import { beforeEach, describe, expect, it } from 'vitest';
import { apiEvent, context } from '../testing/events.js';
import { handler as deleteItem } from './deleteItem.js';

const ddb = mockClient(DynamoDBDocumentClient);
const s3 = mockClient(S3Client);

const FOLDER_ID = '11111111-1111-4111-8111-111111111111';
const FILE_ID = '22222222-2222-4222-8222-222222222222';
const NOW = '2026-12-06T10:00:00.000Z';

// What is stored in the table for an item in user-a's root folder.
const record = (id: string, type: 'FOLDER' | 'FILE') => ({
  PK: 'USER#user-a',
  SK: `ITEM#${id}`,
  GSI1PK: 'USER#user-a#PARENT#root',
  GSI1SK: type === 'FOLDER' ? '1#docs' : '2#photo.png',
  id,
  type,
  name: type === 'FOLDER' ? 'Docs' : 'photo.png',
  parentId: 'root',
  ...(type === 'FILE' && { size: 1024, contentType: 'image/png', status: 'READY' }),
  createdAt: NOW,
  updatedAt: NOW,
});

describe('DELETE /items/{id}', () => {
  const remove = (sub?: string, id = FILE_ID) =>
    deleteItem(apiEvent({ sub, pathParameters: { id } }), context);

  // Records the order of the delete calls across both services.
  let deletes: string[];

  beforeEach(() => {
    ddb.reset();
    s3.reset();
    deletes = [];

    ddb.on(GetCommand).resolves({}); // like the real service: a missing item is an empty result
    ddb.on(QueryCommand).resolves({ Items: [] });
    ddb.on(DeleteCommand).callsFake(() => {
      deletes.push('dynamodb');
      return {};
    });
    ddb.on(TransactWriteCommand).callsFake(() => {
      deletes.push('dynamodb');
      return {};
    });
    s3.on(DeleteObjectCommand).callsFake(() => {
      deletes.push('s3');
      return {};
    });

    process.env.TABLE_NAME = 'test-table';
    process.env.BUCKET_NAME = 'test-bucket';
  });

  it('deletes a file from S3 first, then its row and its usage, and answers 204', async () => {
    ddb.on(GetCommand).resolves({ Item: record(FILE_ID, 'FILE') });

    const res = await remove('user-a');

    expect(res.statusCode).toBe(204);
    expect(res.body).toBeUndefined();

    // S3 before DynamoDB: if the second step fails, the file stays visible and can be retried.
    expect(deletes).toEqual(['s3', 'dynamodb']);

    expect(s3.commandCalls(DeleteObjectCommand)[0]!.args[0].input).toEqual({
      Bucket: 'test-bucket',
      Key: `user-a/${FILE_ID}`,
    });

    // One transaction: delete the row (only if it is still there) and give its size back.
    const [row, usage] = ddb.commandCalls(TransactWriteCommand)[0]!.args[0].input.TransactItems!;
    expect(row!.Delete).toEqual({
      TableName: 'test-table',
      Key: { PK: 'USER#user-a', SK: `ITEM#${FILE_ID}` },
      ConditionExpression: 'attribute_exists(PK)',
    });
    expect(usage!.Update).toMatchObject({
      Key: { PK: 'USER#user-a', SK: 'USAGE' },
      UpdateExpression: 'ADD usedBytes :size',
      ExpressionAttributeValues: { ':size': -1024 },
    });
  });

  it('deletes a pending file without touching the usage (it was never counted)', async () => {
    ddb.on(GetCommand).resolves({ Item: { ...record(FILE_ID, 'FILE'), status: 'PENDING' } });

    expect((await remove('user-a')).statusCode).toBe(204);
    expect(deletes).toEqual(['s3', 'dynamodb']);
    expect(ddb.commandCalls(DeleteCommand)).toHaveLength(1);
    expect(ddb.commandCalls(TransactWriteCommand)).toHaveLength(0);
  });

  it('answers 204 when a concurrent delete removed the row first, without subtracting twice', async () => {
    ddb.on(GetCommand).resolves({ Item: record(FILE_ID, 'FILE') });
    ddb.on(TransactWriteCommand).rejects(
      new TransactionCanceledException({
        message: 'Transaction cancelled',
        $metadata: {},
        CancellationReasons: [{ Code: 'ConditionalCheckFailed' }, { Code: 'None' }],
      }),
    );

    // The whole transaction was cancelled, so the size was not given back a second time.
    expect((await remove('user-a')).statusCode).toBe(204);
  });

  it('keeps the row when the S3 delete fails, so the user can retry', async () => {
    ddb.on(GetCommand).resolves({ Item: record(FILE_ID, 'FILE') });
    s3.on(DeleteObjectCommand).rejects(new Error('S3 is down'));

    expect((await remove('user-a')).statusCode).toBe(500);
    expect(deletes).toEqual([]);
  });

  it('deletes an empty folder without touching S3', async () => {
    ddb.on(GetCommand).resolves({ Item: record(FOLDER_ID, 'FOLDER') });

    const res = await remove('user-a', FOLDER_ID);

    expect(res.statusCode).toBe(204);
    expect(s3.calls()).toHaveLength(0);
    expect(deletes).toEqual(['dynamodb']);

    // It asked the index for at most one child of this folder.
    const query = ddb.commandCalls(QueryCommand)[0]!.args[0].input;
    expect(query.IndexName).toBe('GSI1');
    expect(query.ExpressionAttributeValues).toEqual({
      ':pk': `USER#user-a#PARENT#${FOLDER_ID}`,
    });
    expect(query.Limit).toBe(1);
  });

  it('answers 409 for a folder that still has items, and deletes nothing', async () => {
    ddb.on(GetCommand).resolves({ Item: record(FOLDER_ID, 'FOLDER') });
    ddb.on(QueryCommand).resolves({ Items: [record(FILE_ID, 'FILE')] });

    const res = await remove('user-a', FOLDER_ID);

    expect(res.statusCode).toBe(409);
    expect(deletes).toEqual([]);
  });

  it('answers 404 for a missing item, or one that is not the caller’s, and deletes nothing', async () => {
    // Another user's id: read from user-b's partition, it finds nothing.
    expect((await remove('user-b')).statusCode).toBe(404);

    const get = ddb.commandCalls(GetCommand)[0]!.args[0].input;
    expect(get.Key).toEqual({ PK: 'USER#user-b', SK: `ITEM#${FILE_ID}` });
    expect(deletes).toEqual([]);
  });

  it('rejects an id that is not a UUID with 400', async () => {
    expect((await remove('user-a', 'root')).statusCode).toBe(400);
    expect(ddb.calls()).toHaveLength(0);
  });

  it('answers 401 when the token has no subject', async () => {
    expect((await remove()).statusCode).toBe(401);
    expect(ddb.calls()).toHaveLength(0);
    expect(s3.calls()).toHaveLength(0);
  });
});
