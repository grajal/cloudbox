import { DynamoDBDocumentClient, GetCommand } from '@aws-sdk/lib-dynamodb';
import { QUOTA_BYTES } from '@cloudbox/shared';
import { mockClient } from 'aws-sdk-client-mock';
import { beforeEach, describe, expect, it } from 'vitest';
import { apiEvent, context } from '../testing/events.js';
import { handler as usage } from './usage.js';

const ddb = mockClient(DynamoDBDocumentClient);

const bodyOf = (res: { body?: string }) => JSON.parse(res.body ?? '');

describe('GET /usage', () => {
  beforeEach(() => {
    ddb.reset();
    ddb.on(GetCommand).resolves({}); // like the real service: a missing item is an empty result
    process.env.TABLE_NAME = 'test-table';
  });

  it('answers the caller’s usage, read from their own usage row, and the quota', async () => {
    ddb.on(GetCommand).resolves({ Item: { usedBytes: 5000 } });

    const res = await usage(apiEvent({ sub: 'user-a' }), context);

    expect(res.statusCode).toBe(200);
    expect(bodyOf(res)).toEqual({ usedBytes: 5000, quotaBytes: QUOTA_BYTES });
    expect(ddb.commandCalls(GetCommand)[0]!.args[0].input.Key).toEqual({
      PK: 'USER#user-a',
      SK: 'USAGE',
    });
  });

  it('answers 0 for a user who has never uploaded (no usage row yet)', async () => {
    const res = await usage(apiEvent({ sub: 'user-a' }), context);

    expect(bodyOf(res)).toEqual({ usedBytes: 0, quotaBytes: QUOTA_BYTES });
  });

  it('answers 401 when the token has no subject', async () => {
    expect((await usage(apiEvent(), context)).statusCode).toBe(401);
    expect(ddb.calls()).toHaveLength(0);
  });
});
