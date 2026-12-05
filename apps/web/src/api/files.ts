import type { Item } from '@cloudbox/shared';
import { CreateUploadResponse, DownloadResponse, ItemResponse } from '@cloudbox/shared';
import { apiRequest } from './client';

/** Upload step 1: register the file (saved as pending) and get the signed form for S3. */
export const createUpload = async (input: {
  name: string;
  parentId: string;
  size: number;
  contentType: string;
}): Promise<CreateUploadResponse> => apiRequest('POST', '/files', CreateUploadResponse, input);

/** Upload step 3: confirm the bytes are in S3, so the file appears in its folder. */
export const completeUpload = async (id: string): Promise<Item> => {
  const { item } = await apiRequest(
    'POST',
    `/files/${encodeURIComponent(id)}/complete`,
    ItemResponse,
  );
  return item;
};

/** A short-lived (5 minutes) link that downloads the file under its real name. */
export const getDownloadUrl = async (id: string): Promise<string> => {
  const { url } = await apiRequest(
    'GET',
    `/files/${encodeURIComponent(id)}/download`,
    DownloadResponse,
  );
  return url;
};

/** Upload step 2: post the file straight to S3 with the signed form from step 1. */
export const uploadToS3 = async (
  upload: CreateUploadResponse['upload'],
  file: File,
): Promise<void> => {
  const { url, fields } = upload;
  const form = new FormData();

  for (const [name, value] of Object.entries(fields)) {
    form.append(name, value);
  }
  form.append('file', file);

  const response = await fetch(url, {
    method: 'POST',
    body: form,
  });

  if (!response.ok) throw new Error('Upload to storage failed');
};
