import { describe, expect, it } from "vitest";
import { formatMinorCurrency } from "@/lib/money";
import { calculatePurchaseQuote } from "@/lib/pricing";

describe("money and pricing calculations (integer kobo)", () => {
  const baseEventPricing = {
    pricePerPhotoMinor: 50000, // ₦500
    galleryCapMinor: 300000, // ₦3,000
    platformFeePct: 10,
    processingFeeMinor: 5000, // ₦50
  };

  it("charges exact per-photo total below the gallery cap", () => {
    const quote = calculatePurchaseQuote({
      ...baseEventPricing,
      selectedPhotoIds: ["p1", "p2", "p3"],
    });

    expect(quote.isCapApplied).toBe(false);
    expect(quote.amountInt).toBe(150000); // ₦1,500
    expect(quote.feeInt).toBe(5000); // ₦50
    expect(quote.platformFeeInt).toBe(15000); // 10% = ₦150
    expect(quote.netInt).toBe(135000); // ₦1,350
    expect(quote.totalChargedInt).toBe(155000); // ₦1,550
  });

  it("handles the cap boundary accurately (6 photos vs 7 photos)", () => {
    const sixPhotos = calculatePurchaseQuote({
      ...baseEventPricing,
      selectedPhotoIds: ["p1", "p2", "p3", "p4", "p5", "p6"],
    });
    expect(sixPhotos.amountInt).toBe(300000); // ₦3,000 exactly
    expect(sixPhotos.isCapApplied).toBe(false);
    expect(sixPhotos.totalChargedInt).toBe(305000); // ₦3,050

    const sevenPhotos = calculatePurchaseQuote({
      ...baseEventPricing,
      selectedPhotoIds: ["p1", "p2", "p3", "p4", "p5", "p6", "p7"],
    });
    expect(sevenPhotos.amountInt).toBe(300000); // capped at ₦3,000
    expect(sevenPhotos.isCapApplied).toBe(true);
    expect(sevenPhotos.platformFeeInt).toBe(30000); // ₦300
    expect(sevenPhotos.netInt).toBe(270000); // ₦2,700
    expect(sevenPhotos.totalChargedInt).toBe(305000); // ₦3,050
  });

  it("prevents double-charging already owned photos and deduplicates IDs", () => {
    const quote = calculatePurchaseQuote({
      ...baseEventPricing,
      selectedPhotoIds: ["p1", "p2", "p2", "p3"],
      alreadyOwnedPhotoIds: ["p1", "p3"],
    });

    expect(quote.billablePhotoIds).toEqual(["p2"]);
    expect(quote.skippedOwnedPhotoIds).toEqual(["p1", "p3"]);
    expect(quote.amountInt).toBe(50000);
    expect(quote.totalChargedInt).toBe(55000);
  });

  it("charges 0 when all selected photos are already owned or host-sponsored", () => {
    const owned = calculatePurchaseQuote({
      ...baseEventPricing,
      selectedPhotoIds: ["p1"],
      alreadyOwnedPhotoIds: ["p1"],
    });
    expect(owned.totalChargedInt).toBe(0);
    expect(owned.feeInt).toBe(0);

    const sponsored = calculatePurchaseQuote({
      ...baseEventPricing,
      selectedPhotoIds: ["p1", "p2"],
      sponsoredMode: "FULL_SPONSORED",
    });
    expect(sponsored.totalChargedInt).toBe(0);
    expect(sponsored.freeHighlightPhotoIds).toEqual(["p1", "p2"]);
  });

  it("rejects non-integer floating-point currency inputs", () => {
    expect(() =>
      calculatePurchaseQuote({
        ...baseEventPricing,
        pricePerPhotoMinor: 500.5,
        selectedPhotoIds: ["p1"],
      })
    ).toThrow();
    expect(() => formatMinorCurrency(123.45, "NGN")).toThrow();
  });

  it("formats currency with symbol and thousands separators", () => {
    expect(formatMinorCurrency(305000, "NGN")).toBe("₦3,050");
    expect(formatMinorCurrency(50050, "NGN")).toBe("₦500.50");
  });
});
