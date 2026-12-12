export interface PutObjectInput {
  key: string;
  body: Buffer;
  contentType: string;
}

export interface SignedUrlOptions {
  key: string;
  ttlSeconds?: number; // clamped to <= 600s (10 minutes)
  downloadFilename?: string;
}

export interface StorageProvider {
  readonly name: string;
  putObject(input: PutObjectInput): Promise<void>;
  getObject(key: string): Promise<Buffer | null>;
  exists(key: string): Promise<boolean>;
  deleteObject(key: string): Promise<void>;
  getSignedDownloadUrl(options: SignedUrlOptions): Promise<{
    url: string;
    expiresAt: Date;
  }>;
}
