import { sha256Hex } from "@/lib/crypto";
import type {
  FaceProvider,
  FaceSearchMatch,
  FaceSearchOptions,
  IndexedFace,
} from "./types";

interface StoredMockFace {
  providerFaceId: string;
  externalPhotoId: string;
  signature: string;
  boundingBox: IndexedFace["boundingBox"];
  isChildSuspected: boolean;
}

/**
 * Deterministic mock FaceProvider for local development, demos, and automated tests.
 * Enforces strict per-event collection isolation so faces never cross events.
 */
export class MockFaceProvider implements FaceProvider {
  readonly name = "mock";
  private readonly collections = new Map<string, Map<string, StoredMockFace>>();

  async ensureCollection(eventId: string): Promise<string> {
    const collectionId = `mock_event_${eventId}`;
    if (!this.collections.has(collectionId)) {
      this.collections.set(collectionId, new Map());
    }
    return collectionId;
  }

  async indexPhotoFaces(params: {
    collectionId: string;
    photoId: string;
    imageBuffer: Buffer;
  }): Promise<IndexedFace[]> {
    let col = this.collections.get(params.collectionId);
    if (!col) {
      col = new Map();
      this.collections.set(params.collectionId, col);
    }

    const hash = sha256Hex(params.imageBuffer);
    const faceCount = (parseInt(hash.slice(0, 2), 16) % 3) + 1;
    const indexed: IndexedFace[] = [];

    for (let i = 0; i < faceCount; i++) {
      const providerFaceId = `mface_${params.photoId}_${i}_${hash.slice(0, 8)}`;
      const boundingBox = {
        left: Number((0.15 + i * 0.22).toFixed(3)),
        top: Number((0.18 + (i % 2) * 0.08).toFixed(3)),
        width: 0.18,
        height: 0.24,
      };
      // Deterministic mock signature bucket (0..3) so demo selfies match a realistic subset
      const bucket = String((parseInt(hash.slice(2 + i * 2, 4 + i * 2), 16) + i) % 4);
      const isChildSuspected = false;

      col.set(providerFaceId, {
        providerFaceId,
        externalPhotoId: params.photoId,
        signature: bucket,
        boundingBox,
        isChildSuspected,
      });

      indexed.push({
        providerFaceId,
        boundingBox,
        isChildSuspected,
      });
    }

    return indexed;
  }

  async searchBySelfie(options: FaceSearchOptions): Promise<{
    detectedSelfieFaceCount: number;
    matches: FaceSearchMatch[];
  }> {
    const col = this.collections.get(options.collectionId);
    if (!col || col.size === 0) {
      return { detectedSelfieFaceCount: 1, matches: [] };
    }

    const selfieHash = sha256Hex(options.selfieBuffer);
    const selfieBucket = String(parseInt(selfieHash.slice(0, 2), 16) % 4);
    const minConfidence = options.minConfidence ?? 88;
    const suppressed = new Set(options.suppressedFaceIds ?? []);

    const matches: FaceSearchMatch[] = [];
    for (const face of col.values()) {
      if (suppressed.has(face.providerFaceId)) continue;
      if (!options.allowChildren && face.isChildSuspected) continue;

      if (face.signature === selfieBucket) {
        const similarity = 92 + (parseInt(face.providerFaceId.slice(-2), 16) % 8);
        if (similarity >= minConfidence) {
          matches.push({
            providerFaceId: face.providerFaceId,
            externalPhotoId: face.externalPhotoId,
            similarity,
          });
        }
      }
    }

    matches.sort((a, b) => b.similarity - a.similarity);
    return {
      detectedSelfieFaceCount: 1,
      matches: options.maxFaces ? matches.slice(0, options.maxFaces) : matches,
    };
  }

  async deleteFaces(collectionId: string, providerFaceIds: string[]): Promise<void> {
    const col = this.collections.get(collectionId);
    if (!col) return;
    for (const id of providerFaceIds) {
      col.delete(id);
    }
  }

  async deleteCollection(collectionId: string): Promise<void> {
    this.collections.delete(collectionId);
  }

  // Test/diagnostic helper (not exposed via any HTTP route)
  getCollectionSize(collectionId: string): number {
    return this.collections.get(collectionId)?.size ?? 0;
  }

  reset(): void {
    this.collections.clear();
  }
}
