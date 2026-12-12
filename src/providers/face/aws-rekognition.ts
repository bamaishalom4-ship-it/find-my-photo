import {
  CreateCollectionCommand,
  DeleteCollectionCommand,
  DeleteFacesCommand,
  IndexFacesCommand,
  RekognitionClient,
  SearchFacesByImageCommand,
} from "@aws-sdk/client-rekognition";
import { getEnv } from "@/config/env";
import { AppError } from "@/lib/errors";
import { logger } from "@/lib/logger";
import type {
  FaceProvider,
  FaceSearchMatch,
  FaceSearchOptions,
  IndexedFace,
} from "./types";

const REKOGNITION_TIMEOUT_MS = 10_000;
const MAX_DELETE_BATCH_SIZE = 1_000;
const RETRYABLE_ERROR_NAMES = new Set([
  "ThrottlingException",
  "ProvisionedThroughputExceededException",
  "ServiceUnavailableException",
  "InternalServerError",
]);

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * AWS Rekognition FaceProvider.
 * Guarded by ALLOW_LIVE_FACE_MATCHING=true so live biometric calls cannot fire accidentally.
 * Uses strictly one Rekognition collection per event: fmp_event_<eventId>.
 */
export class AwsRekognitionProvider implements FaceProvider {
  readonly name = "aws_rekognition";
  private client: RekognitionClient | null;

  constructor(injectedClient?: RekognitionClient) {
    this.client = injectedClient ?? null;
  }

  private getClient(): RekognitionClient {
    const env = getEnv();
    if (!env.ALLOW_LIVE_FACE_MATCHING) {
      throw new Error(
        "AwsRekognitionProvider is disabled unless ALLOW_LIVE_FACE_MATCHING=true."
      );
    }
    if (!this.client) {
      this.client = new RekognitionClient({
        region: env.AWS_REKOGNITION_REGION,
        credentials:
          env.AWS_REKOGNITION_ACCESS_KEY_ID && env.AWS_REKOGNITION_SECRET_ACCESS_KEY
            ? {
                accessKeyId: env.AWS_REKOGNITION_ACCESS_KEY_ID,
                secretAccessKey: env.AWS_REKOGNITION_SECRET_ACCESS_KEY,
              }
            : undefined,
      });
    }
    return this.client;
  }

  private async sendWithRetry<TOutput>(
    operation: string,
    execute: (signal: AbortSignal) => Promise<TOutput>,
    maxAttempts = 3
  ): Promise<TOutput> {
    let lastError: unknown;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        return await execute(AbortSignal.timeout(REKOGNITION_TIMEOUT_MS));
      } catch (err: unknown) {
        lastError = err;
        const name = (err as { name?: string })?.name ?? "";
        const isRetryable =
          RETRYABLE_ERROR_NAMES.has(name) ||
          name === "TimeoutError" ||
          name === "AbortError";

        if (!isRetryable || attempt >= maxAttempts) {
          throw err;
        }
        logger.warn("rekognition_retry", { operation, attempt, errorName: name });
        await sleep(150 * attempt);
      }
    }
    throw lastError;
  }

  async ensureCollection(eventId: string): Promise<string> {
    const collectionId = `fmp_event_${eventId}`;
    try {
      await this.sendWithRetry("CreateCollection", (abortSignal) =>
        this.getClient().send(
          new CreateCollectionCommand({ CollectionId: collectionId }),
          { abortSignal }
        )
      );
    } catch (err: unknown) {
      const name = (err as { name?: string })?.name;
      if (name !== "ResourceAlreadyExistsException") {
        throw err;
      }
    }
    return collectionId;
  }

  async indexPhotoFaces(params: {
    collectionId: string;
    photoId: string;
    imageBuffer: Buffer;
  }): Promise<IndexedFace[]> {
    const res = await this.sendWithRetry("IndexFaces", (abortSignal) =>
      this.getClient().send(
        new IndexFacesCommand({
          CollectionId: params.collectionId,
          ExternalImageId: params.photoId,
          Image: { Bytes: params.imageBuffer },
          // "ALL" is required by AWS Rekognition so FaceDetail.AgeRange is populated.
          DetectionAttributes: ["ALL"],
        }),
        { abortSignal }
      )
    );

    return (res.FaceRecords ?? [])
      .filter((r) => Boolean(r.Face?.FaceId))
      .map((r) => {
        const ageHigh = r.FaceDetail?.AgeRange?.High;
        return {
          providerFaceId: r.Face!.FaceId!,
          boundingBox: {
            left: r.Face?.BoundingBox?.Left ?? 0,
            top: r.Face?.BoundingBox?.Top ?? 0,
            width: r.Face?.BoundingBox?.Width ?? 0,
            height: r.Face?.BoundingBox?.Height ?? 0,
          },
          // Age estimation is inherently approximate and documented as such.
          isChildSuspected: typeof ageHigh === "number" && ageHigh < 16,
        };
      });
  }

  async searchBySelfie(options: FaceSearchOptions): Promise<{
    detectedSelfieFaceCount: number;
    matches: FaceSearchMatch[];
  }> {
    const env = getEnv();
    try {
      const res = await this.sendWithRetry("SearchFacesByImage", (abortSignal) =>
        this.getClient().send(
          new SearchFacesByImageCommand({
            CollectionId: options.collectionId,
            Image: { Bytes: options.selfieBuffer },
            FaceMatchThreshold: options.minConfidence ?? env.FACE_MATCH_MIN_CONFIDENCE,
            MaxFaces: options.maxFaces ?? 200,
          }),
          { abortSignal }
        )
      );

      const suppressed = new Set(options.suppressedFaceIds ?? []);
      const matches: FaceSearchMatch[] = (res.FaceMatches ?? [])
        .filter(
          (m) =>
            Boolean(m.Face?.FaceId) &&
            Boolean(m.Face?.ExternalImageId) &&
            !suppressed.has(m.Face!.FaceId!)
        )
        .map((m) => ({
          providerFaceId: m.Face!.FaceId!,
          externalPhotoId: m.Face!.ExternalImageId!,
          similarity: m.Similarity ?? 0,
        }));

      return {
        detectedSelfieFaceCount: res.SearchedFaceBoundingBox ? 1 : 0,
        matches,
      };
    } catch (err: unknown) {
      const name = (err as { name?: string })?.name;
      const msg = (err as { message?: string })?.message ?? "";
      if (name === "InvalidParameterException" && /no faces/i.test(msg)) {
        return { detectedSelfieFaceCount: 0, matches: [] };
      }
      if (name === "ImageTooLargeException") {
        throw new AppError(
          400,
          "SELFIE_TOO_LARGE",
          "Your selfie image is too large. Please retake with the live camera."
        );
      }
      if (name === "InvalidImageFormatException") {
        throw new AppError(
          400,
          "INVALID_SELFIE_FORMAT",
          "Could not read your selfie image. Please retake in JPEG or PNG format."
        );
      }
      throw err;
    }
  }

  async deleteFaces(collectionId: string, providerFaceIds: string[]): Promise<void> {
    if (providerFaceIds.length === 0) return;
    for (let i = 0; i < providerFaceIds.length; i += MAX_DELETE_BATCH_SIZE) {
      const batch = providerFaceIds.slice(i, i + MAX_DELETE_BATCH_SIZE);
      await this.sendWithRetry("DeleteFaces", (abortSignal) =>
        this.getClient().send(
          new DeleteFacesCommand({
            CollectionId: collectionId,
            FaceIds: batch,
          }),
          { abortSignal }
        )
      );
    }
  }

  async deleteCollection(collectionId: string): Promise<void> {
    try {
      await this.sendWithRetry("DeleteCollection", (abortSignal) =>
        this.getClient().send(
          new DeleteCollectionCommand({ CollectionId: collectionId }),
          { abortSignal }
        )
      );
    } catch (err: unknown) {
      const name = (err as { name?: string })?.name;
      if (name !== "ResourceNotFoundException") {
        throw err;
      }
    }
  }
}
