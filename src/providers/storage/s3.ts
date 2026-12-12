import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { MAX_SIGNED_URL_TTL_SECONDS } from "@/config/app";
import { getEnv } from "@/config/env";
import type { PutObjectInput, SignedUrlOptions, StorageProvider } from "./types";

/**
 * Private S3-compatible object storage (Cloudflare R2 or AWS S3).
 * Objects are ALWAYS private; access is granted strictly via short-lived (<= 10 min) presigned URLs.
 */
export class S3StorageProvider implements StorageProvider {
  readonly name = "s3";
  private client: S3Client | null = null;

  private getClient(): { client: S3Client; bucket: string } {
    const env = getEnv();
    const bucket = env.S3_BUCKET || env.S3_BUCKET_NAME;
    if (!bucket) {
      throw new Error("S3_BUCKET (or S3_BUCKET_NAME) is not configured.");
    }
    if (!this.client) {
      this.client = new S3Client({
        region: env.AWS_REGION || env.S3_REGION || "auto",
        endpoint: env.S3_ENDPOINT || undefined,
        forcePathStyle: Boolean(env.S3_ENDPOINT),
        credentials:
          env.S3_ACCESS_KEY_ID && env.S3_SECRET_ACCESS_KEY
            ? {
                accessKeyId: env.S3_ACCESS_KEY_ID,
                secretAccessKey: env.S3_SECRET_ACCESS_KEY,
              }
            : undefined,
      });
    }
    return { client: this.client, bucket };
  }

  async putObject(input: PutObjectInput): Promise<void> {
    const { client, bucket } = this.getClient();
    await client.send(
      new PutObjectCommand({
        Bucket: bucket,
        Key: input.key,
        Body: input.body,
        ContentType: input.contentType,
      })
    );
  }

  async getObject(key: string): Promise<Buffer | null> {
    const { client, bucket } = this.getClient();
    try {
      const res = await client.send(
        new GetObjectCommand({ Bucket: bucket, Key: key })
      );
      if (!res.Body) return null;
      const bytes = await res.Body.transformToByteArray();
      return Buffer.from(bytes);
    } catch (err: unknown) {
      const status = (err as { $metadata?: { httpStatusCode?: number } })?.$metadata
        ?.httpStatusCode;
      if (status === 404) return null;
      throw err;
    }
  }

  async exists(key: string): Promise<boolean> {
    const { client, bucket } = this.getClient();
    try {
      await client.send(new HeadObjectCommand({ Bucket: bucket, Key: key }));
      return true;
    } catch {
      return false;
    }
  }

  async deleteObject(key: string): Promise<void> {
    const { client, bucket } = this.getClient();
    await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
  }

  async getSignedDownloadUrl(options: SignedUrlOptions): Promise<{
    url: string;
    expiresAt: Date;
  }> {
    const { client, bucket } = this.getClient();
    const env = getEnv();
    const requestedTtl = options.ttlSeconds ?? env.SIGNED_URL_TTL_SECONDS;
    const ttl = Math.max(1, Math.min(requestedTtl, MAX_SIGNED_URL_TTL_SECONDS));

    const command = new GetObjectCommand({
      Bucket: bucket,
      Key: options.key,
      ...(options.downloadFilename
        ? {
            ResponseContentDisposition: `attachment; filename="${options.downloadFilename.replace(/"/g, "")}"`,
          }
        : {}),
    });

    const url = await getSignedUrl(client, command, { expiresIn: ttl });
    return {
      url,
      expiresAt: new Date(Date.now() + ttl * 1000),
    };
  }
}
