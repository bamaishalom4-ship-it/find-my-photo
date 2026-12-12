export type BoundingBox = {
  left: number;
  top: number;
  width: number;
  height: number;
};

export interface IndexedFace {
  providerFaceId: string;
  boundingBox: BoundingBox;
  isChildSuspected: boolean;
}

export interface FaceSearchMatch {
  providerFaceId: string;
  externalPhotoId: string;
  similarity: number; // 0..100
}

export interface FaceSearchOptions {
  collectionId: string;
  selfieBuffer: Buffer;
  minConfidence?: number;
  maxFaces?: number;
  suppressedFaceIds?: string[];
  allowChildren?: boolean;
}

export interface FaceProvider {
  readonly name: string;
  ensureCollection(eventId: string): Promise<string>;
  indexPhotoFaces(params: {
    collectionId: string;
    photoId: string;
    imageBuffer: Buffer;
  }): Promise<IndexedFace[]>;
  searchBySelfie(options: FaceSearchOptions): Promise<{
    detectedSelfieFaceCount: number;
    matches: FaceSearchMatch[];
  }>;
  deleteFaces(collectionId: string, providerFaceIds: string[]): Promise<void>;
  deleteCollection(collectionId: string): Promise<void>;
}
