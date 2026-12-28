// The only code that holds Storage credentials (ADR-021). S3 access keys reach file storage
// and nothing else, but they bypass Storage's own access rules, so callers must build every
// key from a verified tenant context (spec 15.4). Never pass a browser-supplied key here.
import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";

export type StorageConfig = {
  endpoint: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
  bucket: string;
};

export interface MediaStorage {
  /** A link that lets one PUT of this exact key and content type, until it expires. */
  signUpload(key: string, contentType: string, ttlSeconds: number): Promise<string>;
  /** A link to read one object, until it expires. */
  signDownload(key: string, ttlSeconds: number): Promise<string>;
  /** The object's bytes, or null if it doesn't exist or is larger than maxBytes. */
  read(key: string, maxBytes: number): Promise<Buffer | null>;
  write(key: string, body: Buffer, contentType: string): Promise<void>;
  remove(key: string): Promise<void>;
}

const notFound = (e: unknown) => {
  const name = (e as { name?: string }).name;
  const status = (e as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode;
  return name === "NoSuchKey" || name === "NotFound" || status === 404;
};

export function createS3Storage(config: StorageConfig): MediaStorage {
  const s3 = new S3Client({
    endpoint: config.endpoint,
    region: config.region,
    forcePathStyle: true,
    credentials: { accessKeyId: config.accessKeyId, secretAccessKey: config.secretAccessKey },
  });
  const Bucket = config.bucket;

  return {
    signUpload: (key, contentType, ttlSeconds) =>
      getSignedUrl(s3, new PutObjectCommand({ Bucket, Key: key, ContentType: contentType }), { expiresIn: ttlSeconds }),
    signDownload: (key, ttlSeconds) => getSignedUrl(s3, new GetObjectCommand({ Bucket, Key: key }), { expiresIn: ttlSeconds }),
    async read(key, maxBytes) {
      try {
        const res = await s3.send(new GetObjectCommand({ Bucket, Key: key }));
        if ((res.ContentLength ?? 0) > maxBytes) {
          await res.Body?.transformToByteArray().catch(() => undefined);
          return null;
        }
        const bytes = Buffer.from(await res.Body!.transformToByteArray());
        return bytes.length > maxBytes ? null : bytes;
      } catch (e) {
        if (notFound(e)) return null;
        throw e;
      }
    },
    async write(key, body, contentType) {
      await s3.send(new PutObjectCommand({ Bucket, Key: key, Body: body, ContentType: contentType }));
    },
    async remove(key) {
      await s3.send(new DeleteObjectCommand({ Bucket, Key: key }));
    },
  };
}
