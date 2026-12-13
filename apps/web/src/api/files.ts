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
  onProgress?: (fraction: number) => void,
): Promise<void> => {
  const { url, fields } = upload;
  const form = new FormData();

  for (const [name, value] of Object.entries(fields)) {
    form.append(name, value);
  }
  form.append('file', file);

  // XHR instead of fetch: fetch can't report upload progress. XHR reports through events,
  // so wrap it in a Promise that settles when one of the final events fires.
  return new Promise<void>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', url);

    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) onProgress?.(event.loaded / event.total);
    };

    // "load" means S3 answered, even with an error status such as 403.
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) resolve();
      else reject(new Error('Upload to storage failed'));
    };
    xhr.onerror = () => reject(new Error('Network error during upload'));
    xhr.onabort = () => reject(new Error('Upload cancelled'));

    xhr.send(form);
  });
};
