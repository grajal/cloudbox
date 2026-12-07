import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  NotFound,
  S3Client,
} from '@aws-sdk/client-s3';
import { createPresignedPost } from '@aws-sdk/s3-presigned-post';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { MAX_FILE_SIZE } from '@cloudbox/shared';

const client = new S3Client({});

const bucketName = (): string => {
  const name = process.env.BUCKET_NAME;
  if (!name) throw new Error('BUCKET_NAME is not set');

  return name;
};

export const objectKey = (sub: string, id: string): string => `${sub}/${id}`;

export async function createUploadPost(input: {
  key: string;
  contentType: string;
}): Promise<{ url: string; fields: Record<string, string> }> {
  const { contentType, key: Key } = input;

  return createPresignedPost(client, {
    Bucket: bucketName(),
    Key,
    Conditions: [['content-length-range', 1, MAX_FILE_SIZE], { 'Content-Type': contentType }],
    Fields: { 'Content-Type': contentType },
    Expires: 300,
  });
}

export async function fileExists(key: string): Promise<boolean> {
  try {
    await client.send(new HeadObjectCommand({ Bucket: bucketName(), Key: key }));
    return true;
  } catch (e) {
    if (e instanceof NotFound) return false;
    throw e;
  }
}

export async function createDownloadUrl(key: string, fileName: string): Promise<string> {
  const command = new GetObjectCommand({
    Bucket: bucketName(),
    Key: key,
    ResponseContentDisposition: `attachment; filename*=UTF-8''${encodeURIComponent(fileName)}`,
  });

  return getSignedUrl(client, command, { expiresIn: 300 });
}

export async function deleteObject(key: string): Promise<void> {
  await client.send(
    new DeleteObjectCommand({
      Bucket: bucketName(),
      Key: key,
    }),
  );
}
