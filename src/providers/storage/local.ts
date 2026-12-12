import fs from "node:fs/promises";
import path from "node:path";
import { MAX_SIGNED_URL_TTL_SECONDS } from "@/config/app";
import { getEnv } from "@/config/env";
import { signHmac, verifyHmac } from "@/lib/crypto";
import type { PutObjectInput, SignedUrlOptions, StorageProvider } from "./types";

/**
 * Private local filesystem storage for local development and tests.
 * Stores files outside public/ (in .data/storage) and prevents path traversal.
 * Issues short-lived (<= 10 min) HMAC-signed download tokens verified on the server.
 */
export class LocalStorageProvider implements StorageProvider {
  readonly name = "local";
  private readonly baseDir: string;

  constructor(baseDir?: string) {
    this.baseDir = path.resolve(baseDir ?? getEnv().LOCAL_STORAGE_DIR);
  }

  private resolveSafePath(key: string): string {
    const normalized = key.replace(/\\/g, "/").replace(/^\/+/, "");
    if (!normalized || normalized.includes("..") || normalized.includes("\0")) {
      throw new Error("Invalid storage object key");
    }
    const resolved = path.resolve(this.baseDir, normalized);
    if (!resolved.startsWith(this.baseDir + path.sep) && resolved !== this.baseDir) {
      throw new Error("Storage path traversal blocked");
    }
    return resolved;
  }

  async putObject(input: PutObjectInput): Promise<void> {
    const filePath = this.resolveSafePath(input.key);
    await fs.mkdir(path.dirname(filePath), { recursive: true });
    await fs.writeFile(filePath, input.body);
  }

  async getObject(key: string): Promise<Buffer | null> {
    const filePath = this.resolveSafePath(key);
    try {
      return await fs.readFile(filePath);
    } catch (err: unknown) {
      if ((err as NodeJS.ErrnoException)?.code === "ENOENT") {
        return null;
      }
      throw err;
    }
  }

  async exists(key: string): Promise<boolean> {
    const filePath = this.resolveSafePath(key);
    try {
      await fs.access(filePath);
      return true;
    } catch {
      return false;
    }
  }

  async deleteObject(key: string): Promise<void> {
    const filePath = this.resolveSafePath(key);
    try {
      await fs.unlink(filePath);
    } catch (err: unknown) {
      if ((err as NodeJS.ErrnoException)?.code !== "ENOENT") {
        throw err;
      }
    }
  }

  async getSignedDownloadUrl(options: SignedUrlOptions): Promise<{
    url: string;
    expiresAt: Date;
  }> {
    const env = getEnv();
    const requestedTtl = options.ttlSeconds ?? env.SIGNED_URL_TTL_SECONDS;
    const ttl = Math.max(1, Math.min(requestedTtl, MAX_SIGNED_URL_TTL_SECONDS));
    const expiresEpochSec = Math.floor(Date.now() / 1000) + ttl;
    const payload = `${options.key}|${expiresEpochSec}`;
    const sig = signHmac(payload, env.DOWNLOAD_SIGNING_SECRET);

    const qs = new URLSearchParams({
      key: options.key,
      exp: String(expiresEpochSec),
      sig,
      ...(options.downloadFilename ? { fn: options.downloadFilename } : {}),
    });

    return {
      url: `${env.APP_URL}/api/storage/signed?${qs.toString()}`,
      expiresAt: new Date(expiresEpochSec * 1000),
    };
  }

  static verifySignedDownloadParams(params: {
    key: string;
    exp: string;
    sig: string;
    nowEpochSec?: number;
  }): boolean {
    const expNum = Number(params.exp);
    const now = params.nowEpochSec ?? Math.floor(Date.now() / 1000);
    if (!Number.isInteger(expNum) || expNum < now) {
      return false;
    }
    const payload = `${params.key}|${expNum}`;
    return verifyHmac(payload, params.sig, getEnv().DOWNLOAD_SIGNING_SECRET);
  }
}
