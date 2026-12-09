import { z } from 'zod';
import { Item, ItemName, ParentId, ROOT_ID } from './items.js';

// 100 MB max file size to upload
export const MAX_FILE_SIZE = 100 * 1024 * 1024;

// 1 GB of storage per user
export const QUOTA_BYTES = 1024 ** 3;

// POST /files
export const CreateUploadRequest = z.object({
  name: ItemName,
  parentId: ParentId.default(ROOT_ID),
  size: z.int().min(1, 'File cannot be empty').max(MAX_FILE_SIZE, 'File must be 100 MB or smaller'),
  contentType: z.string().min(1, 'File type is required').max(255),
});

// POST /files --> response 201
export const CreateUploadResponse = z.object({
  item: Item,
  upload: z.object({
    url: z.url('Must be a valid URL'),
    fields: z.record(z.string(), z.string()),
  }),
});
export type CreateUploadResponse = z.infer<typeof CreateUploadResponse>;

// GET /files/{id}/download
export const DownloadResponse = z.object({
  url: z.url(),
});

// GET /usage: the quota comes from the server, so per-user limits (plans) won't need a UI change.
export const UsageResponse = z.object({
  usedBytes: z.int().nonnegative(),
  quotaBytes: z.int().positive(),
});
export type UsageResponse = z.infer<typeof UsageResponse>;
