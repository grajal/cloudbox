import {
  ConditionalCheckFailedException,
  DynamoDBClient,
  TransactionCanceledException,
} from '@aws-sdk/client-dynamodb';
import {
  DeleteCommand,
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  QueryCommand,
  TransactWriteCommand,
  UpdateCommand,
} from '@aws-sdk/lib-dynamodb';
import { Item, ItemType, QUOTA_BYTES, ROOT_ID } from '@cloudbox/shared';
import { randomUUID } from 'node:crypto';
import { HttpError } from '../lib/errors.js';

const client = DynamoDBDocumentClient.from(new DynamoDBClient({}));

const tableName = (): string => {
  const name = process.env.TABLE_NAME;

  if (!name) throw new Error('TABLE_NAME is not set');

  return name;
};

const userPk = (sub: string): string => `USER#${sub}`;
const itemSk = (id: string): string => `ITEM#${id}`;
const usageSk = 'USAGE';
const parentKey = (sub: string, parentId: string): string => `USER#${sub}#PARENT#${parentId}`;
const listSortKey = (type: Item['type'], name: string): string =>
  `${type === 'FOLDER' ? '1' : '2'}#${name.toLowerCase()}`;

type ItemRecord = Item & {
  PK: string;
  SK: string;
  GSI1PK?: string;
  GSI1SK?: string;
  status?: 'PENDING' | 'READY';
};

const toItem = (r: ItemRecord): Item => ({
  id: r.id,
  type: r.type,
  name: r.name,
  parentId: r.parentId,
  size: r.size,
  contentType: r.contentType,
  createdAt: r.createdAt,
  updatedAt: r.updatedAt,
});

async function getRecord(sub: string, id: string): Promise<ItemRecord | undefined> {
  const { Item: record } = await client.send(
    new GetCommand({
      TableName: tableName(),
      Key: { PK: userPk(sub), SK: itemSk(id) },
    }),
  );

  return record as ItemRecord | undefined;
}

export async function getItem(sub: string, id: string): Promise<Item | undefined> {
  const record = await getRecord(sub, id);
  return record ? toItem(record) : undefined;
}

async function assertFolderExists(sub: string, parentId: string): Promise<void> {
  if (parentId === ROOT_ID) return;

  const item = await getItem(sub, parentId);
  if (item?.type !== ItemType.enum.FOLDER) throw new HttpError(404, 'Folder not found');
}

export async function createFolder(sub: string, name: string, parentId: string): Promise<Item> {
  await assertFolderExists(sub, parentId);

  const now = new Date().toISOString();

  const item: Item = {
    id: randomUUID(),
    parentId,
    name,
    type: ItemType.enum.FOLDER,
    createdAt: now,
    updatedAt: now,
  };

  await client.send(
    new PutCommand({
      TableName: tableName(),
      Item: {
        ...item,
        PK: userPk(sub),
        SK: itemSk(item.id),
        GSI1PK: parentKey(sub, parentId),
        GSI1SK: listSortKey(item.type, name),
      },
      ConditionExpression: 'attribute_not_exists(PK)',
    }),
  );

  return item;
}

export async function createPendingFile(
  sub: string,
  input: { name: string; parentId: string; size: number; contentType: string },
): Promise<Item> {
  const { name, parentId, size, contentType } = input;

  await assertFolderExists(sub, parentId);

  const now = new Date().toISOString();

  const item: Item = {
    id: randomUUID(),
    name,
    parentId,
    size,
    contentType,
    type: ItemType.enum.FILE,
    createdAt: now,
    updatedAt: now,
  };

  await client.send(
    new PutCommand({
      TableName: tableName(),
      Item: {
        ...item,
        PK: userPk(sub),
        SK: itemSk(item.id),
        status: 'PENDING',
      },
      ConditionExpression: 'attribute_not_exists(PK)',
    }),
  );

  return item;
}

export async function listChildren(sub: string, parentId: string): Promise<Item[]> {
  await assertFolderExists(sub, parentId);

  const { Items } = await client.send(
    new QueryCommand({
      TableName: tableName(),
      IndexName: 'GSI1',
      KeyConditionExpression: 'GSI1PK = :pk',
      ExpressionAttributeValues: { ':pk': parentKey(sub, parentId) },
    }),
  );

  return (Items ?? []).map((r) => toItem(r as ItemRecord));
}

export async function renameItem(sub: string, id: string, name: string): Promise<Item> {
  const existing = await getItem(sub, id);

  if (!existing) throw new HttpError(404, 'Item not found');

  try {
    const { Attributes } = await client.send(
      new UpdateCommand({
        TableName: tableName(),
        Key: { PK: userPk(sub), SK: itemSk(id) },
        UpdateExpression: 'SET #name = :name, updatedAt = :now, GSI1SK = :sk',
        ConditionExpression: 'attribute_exists(PK)',
        ExpressionAttributeNames: { '#name': 'name' },
        ExpressionAttributeValues: {
          ':name': name,
          ':now': new Date().toISOString(),
          ':sk': listSortKey(existing.type, name),
        },
        ReturnValues: 'ALL_NEW',
      }),
    );

    return toItem(Attributes as ItemRecord);
  } catch (e) {
    if (e instanceof ConditionalCheckFailedException) throw new HttpError(404, 'Item not found');
    throw e;
  }
}

/**
 * Marks a pending file READY and adds its size to the caller's usage, in one transaction:
 * both happen or neither does. 409 if it was already completed, 413 if it doesn't fit the quota.
 */
export async function markFileReady(sub: string, item: Item): Promise<Item> {
  const now = new Date().toISOString();
  const size = item.size ?? 0;

  try {
    await client.send(
      new TransactWriteCommand({
        TransactItems: [
          // [0] The file: update the file to READY state
          {
            Update: {
              TableName: tableName(),
              Key: { PK: userPk(sub), SK: itemSk(item.id) },
              UpdateExpression:
                'SET #status = :ready, updatedAt = :now, GSI1PK = :pk, GSI1SK = :sk',
              ConditionExpression: '#status = :pending',
              ExpressionAttributeNames: { '#status': 'status' },
              ExpressionAttributeValues: {
                ':ready': 'READY',
                ':pending': 'PENDING',
                ':now': now,
                ':pk': parentKey(sub, item.parentId),
                ':sk': listSortKey('FILE', item.name),
              },
            },
          },

          // [1] The usage: add the size, only if it still fits. Condition expressions can't do
          //     arithmetic (usedBytes + size <= quota), so the limit is computed here instead.
          //     ADD creates the row (from 0) on the user's first upload.
          {
            Update: {
              TableName: tableName(),
              Key: { PK: userPk(sub), SK: usageSk },
              UpdateExpression: 'ADD usedBytes :size',
              ConditionExpression: 'attribute_not_exists(usedBytes) OR usedBytes <= :max',
              ExpressionAttributeValues: { ':size': size, ':max': QUOTA_BYTES - size },
            },
          },
        ],
      }),
    );

    return { ...item, updatedAt: now };
  } catch (e) {
    // CancellationReasons is in the same order as TransactItems.
    if (e instanceof TransactionCanceledException) {
      const [file, usage] = e.CancellationReasons ?? [];
      if (file?.Code === 'ConditionalCheckFailed') {
        throw new HttpError(409, 'Upload already completed');
      }
      if (usage?.Code === 'ConditionalCheckFailed') {
        throw new HttpError(413, 'Storage quota exceeded');
      }
    }
    throw e;
  }
}

export async function getReadyFile(sub: string, id: string): Promise<Item | undefined> {
  const record = await getRecord(sub, id);

  return record?.status === 'READY' && record.type === 'FILE' ? toItem(record) : undefined;
}

export async function hasChildren(sub: string, folderId: string): Promise<boolean> {
  const { Items } = await client.send(
    new QueryCommand({
      TableName: tableName(),
      IndexName: 'GSI1',
      KeyConditionExpression: 'GSI1PK = :pk',
      ExpressionAttributeValues: { ':pk': parentKey(sub, folderId) },
      Limit: 1,
    }),
  );

  return (Items?.length ?? 0) > 0;
}

/**
 * Deletes an item's row. For a READY file it also gives its size back to the caller's usage, in
 * one transaction: deleting the row without subtracting would lose that quota for good.
 */
export async function deleteItem(sub: string, id: string): Promise<void> {
  const key = { PK: userPk(sub), SK: itemSk(id) };

  const record = await getRecord(sub, id);
  if (!record) return; // already gone: nothing to do (idempotent)

  // A folder or a PENDING file was never counted: a plain delete is enough.
  if (record.status !== 'READY') {
    await client.send(new DeleteCommand({ TableName: tableName(), Key: key }));
    return;
  }

  try {
    await client.send(
      new TransactWriteCommand({
        TransactItems: [
          // The condition makes a second, concurrent delete (a double click) fail here instead
          // of subtracting the size twice.
          {
            Delete: {
              TableName: tableName(),
              Key: key,
              ConditionExpression: 'attribute_exists(PK)',
            },
          },
          {
            Update: {
              TableName: tableName(),
              Key: { PK: userPk(sub), SK: usageSk },
              UpdateExpression: 'ADD usedBytes :size', // ADD with a negative number subtracts
              ExpressionAttributeValues: { ':size': -(record.size ?? 0) },
            },
          },
        ],
      }),
    );
  } catch (e) {
    // The row was deleted by someone else in the meantime: it's gone, which is what we wanted.
    const [row] = e instanceof TransactionCanceledException ? (e.CancellationReasons ?? []) : [];
    if (row?.Code === 'ConditionalCheckFailed') return;
    throw e;
  }
}

export async function getUsage(sub: string): Promise<number> {
  const { Item } = await client.send(
    new GetCommand({
      TableName: tableName(),
      Key: { PK: userPk(sub), SK: usageSk },
    }),
  );

  return (Item?.usedBytes as number | undefined) ?? 0;
}
