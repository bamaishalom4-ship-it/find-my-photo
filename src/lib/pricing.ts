export interface PricingInput {
  selectedPhotoIds: string[];
  alreadyOwnedPhotoIds?: string[];
  isWholeGallery?: boolean;
  pricePerPhotoMinor: number;
  galleryCapMinor: number;
  platformFeePct: number;
  processingFeeMinor: number;
  sponsoredMode?: "NONE" | "FREE_HIGHLIGHTS" | "FULL_SPONSORED";
  freeHighlightPhotoIds?: string[];
}

export interface PricingQuote {
  billablePhotoIds: string[];
  skippedOwnedPhotoIds: string[];
  freeHighlightPhotoIds: string[];
  isCapApplied: boolean;
  amountInt: number; // photo subtotal after cap (smallest unit, e.g. kobo)
  feeInt: number; // processing fee paid by guest
  platformFeeInt: number; // platform fee deducted from photographer
  netInt: number; // photographer net = amountInt - platformFeeInt
  totalChargedInt: number; // guest pays = amountInt + feeInt
}

function assertNonNegativeInteger(value: number, name: string): void {
  if (!Number.isInteger(value) || value < 0) {
    throw new Error(`${name} must be a non-negative integer`);
  }
}

/**
 * Pure integer pricing calculator (kobo/minor currency units).
 * Enforces:
 * - No floating-point currency math
 * - Double-charge protection (already-owned photos are excluded)
 * - Full-gallery cap boundary logic
 * - Host-sponsored & free-highlight rules
 */
export function calculatePurchaseQuote(input: PricingInput): PricingQuote {
  assertNonNegativeInteger(input.pricePerPhotoMinor, "pricePerPhotoMinor");
  assertNonNegativeInteger(input.galleryCapMinor, "galleryCapMinor");
  assertNonNegativeInteger(input.platformFeePct, "platformFeePct");
  assertNonNegativeInteger(input.processingFeeMinor, "processingFeeMinor");

  if (input.platformFeePct > 100) {
    throw new Error("platformFeePct must be <= 100");
  }

  const ownedSet = new Set(input.alreadyOwnedPhotoIds ?? []);
  const highlightSet = new Set(input.freeHighlightPhotoIds ?? []);
  const uniqueSelected = Array.from(new Set(input.selectedPhotoIds));

  const skippedOwnedPhotoIds: string[] = [];
  const freeHighlightPhotoIds: string[] = [];
  const billablePhotoIds: string[] = [];

  for (const id of uniqueSelected) {
    if (ownedSet.has(id)) {
      skippedOwnedPhotoIds.push(id);
      continue;
    }
    if (input.sponsoredMode === "FULL_SPONSORED") {
      freeHighlightPhotoIds.push(id);
      continue;
    }
    if (input.sponsoredMode === "FREE_HIGHLIGHTS" && highlightSet.has(id)) {
      freeHighlightPhotoIds.push(id);
      continue;
    }
    billablePhotoIds.push(id);
  }

  if (billablePhotoIds.length === 0) {
    return {
      billablePhotoIds,
      skippedOwnedPhotoIds,
      freeHighlightPhotoIds,
      isCapApplied: false,
      amountInt: 0,
      feeInt: 0,
      platformFeeInt: 0,
      netInt: 0,
      totalChargedInt: 0,
    };
  }

  const uncappedSubtotal = billablePhotoIds.length * input.pricePerPhotoMinor;
  const shouldCap =
    Boolean(input.isWholeGallery) || uncappedSubtotal >= input.galleryCapMinor;
  const amountInt = shouldCap
    ? Math.min(uncappedSubtotal, input.galleryCapMinor)
    : uncappedSubtotal;

  const feeInt = amountInt > 0 ? input.processingFeeMinor : 0;
  // Integer rounding to nearest minor unit: (amount * pct + 50) / 100
  const platformFeeInt = Math.floor((amountInt * input.platformFeePct + 50) / 100);
  const netInt = amountInt - platformFeeInt;
  const totalChargedInt = amountInt + feeInt;

  return {
    billablePhotoIds,
    skippedOwnedPhotoIds,
    freeHighlightPhotoIds,
    isCapApplied: shouldCap && uncappedSubtotal > input.galleryCapMinor,
    amountInt,
    feeInt,
    platformFeeInt,
    netInt,
    totalChargedInt,
  };
}
