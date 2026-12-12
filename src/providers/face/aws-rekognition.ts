import {
  CreateCollectionCommand,
  DeleteCollectionCommand,
  DeleteFacesCommand,
  IndexFacesCommand,
  RekognitionClient,
  SearchFacesByImageCommand,
} from "@aws-sdk/client-rekognition";
import { getEnv } from "@/config/env";
import type {
  FaceProvider,
  FaceSearchMatch,
  FaceSearchOptions,
  IndexedFace,
} from "./types";

/**
 * AWS Rekognition FaceProvider.
 * Guarded by ALLOW_LIVE_FACE_MATCHING=true so live biometric calls cannot fire accidentally.
 * Uses strictly one Rekognition collection per event: fmp_event_<eventId>.
 */
export class AwsRekognitionProvider implements FaceProvider {
  readonly name = "aws_rekognition";
  private client: RekognitionClient | null = null;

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

  async ensureCollection(eventId: string): Promise<string> {
    const collectionId = `fmp_event_${eventId}`;
    try {
      await this.getClient().send(
        new CreateCollectionCommand({ CollectionId: collectionId })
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
    const res = await this.getClient().send(
      new IndexFacesCommand({
        CollectionId: params.collectionId,
        ExternalImageId: params.photoId,
        Image: { Bytes: params.imageBuffer },
        DetectionAttributes: ["DEFAULT"],
      })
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
    const res = await this.getClient().send(
      new SearchFacesByImageCommand({
        CollectionId: options.collectionId,
        Image: { Bytes: options.selfieBuffer },
        FaceMatchThreshold: options.minConfidence ?? env.FACE_MATCH_MIN_CONFIDENCE,
        MaxFaces: options.maxFaces ?? 200,
      })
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
  }

  async deleteFaces(collectionId: string, providerFaceIds: string[]): Promise<void> {
    if (providerFaceIds.length === 0) return;
    await this.getClient().send(
      new DeleteFacesCommand({
        CollectionId: collectionId,
        FaceIds: providerFaceIds,
      })
    );
  }

  async deleteCollection(collectionId: string): Promise<void> {
    try {
      await this.getClient().send(
        new DeleteCollectionCommand({ CollectionId: collectionId })
      );
    } catch (err: unknown) {
      const name = (err as { name?: string })?.name;
      if (name !== "ResourceNotFoundException") {
        throw err;
      }
    }
  }
}
