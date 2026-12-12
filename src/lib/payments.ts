import { getAppConfig } from "@/config/app";
import { generateSecureToken, generateUnguessableSlug, sha256Hex } from "./crypto";
import { prisma } from "./db";
import { AppError } from "./errors";
import { logger } from "./logger";
import { formatMinorCurrency } from "./money";
import { calculatePurchaseQuote } from "./pricing";
import {
  getMessageProvider,
  getPaymentProvider,
  getStorageProvider,
} from "@/providers";

export function normalizePhoneForHash(raw: string): string {
  return raw.replace(/[^\d+]/g, "").trim();
}

export function maskPhoneLabel(raw: string): string {
  const digits = raw.replace(/\D/g, "");
  if (digits.length < 7) return "Guest";
  return `Guest · ${digits.slice(0, 4)} ••• ${digits.slice(-4)}`;
}

export interface InitiatePurchaseParams {
  eventId: string;
  eventSlug: string;
  guestSessionId: string;
  selectedPhotoIds?: string[];
  isWholeGallery?: boolean;
  mode: "PAY_NOW" | "PAY_LATER" | "THIRD_PARTY";
  payerEmail?: string;
  recoveryPhone?: string;
  channel?: "card" | "bank_transfer" | "ussd";
}

/**
 * Creates a server-calculated integer-kobo Purchase (or immediately grants sponsored/free entitlements).
 * Enforces:
 * - Double-charge protection (already-owned photos excluded)
 * - Cap boundary rules
 * - Host-sponsored quota limits
 * - Pay-later & third-party payer share links
 */
export async function initiateGuestPurchase(params: InitiatePurchaseParams) {
  const event = await prisma.event.findUnique({
    where: { id: params.eventId },
  });
  if (!event) {
    throw new AppError(404, "EVENT_NOT_FOUND", "Event not found.");
  }

  // Gather candidate photos strictly from this guest's non-rejected matches (or enabled free highlights)
  const matches = await prisma.matchResult.findMany({
    where: {
      guestSessionId: params.guestSessionId,
      state: { not: "REJECTED" },
      photo: { eventId: event.id, status: "READY", isHidden: false },
    },
    include: {
      photo: { select: { id: true, isHighlight: true } },
    },
  });

  const matchedPhotoMap = new Map(matches.map((m) => [m.photo.id, m.photo]));

  let targetPhotoIds: string[];
  if (params.isWholeGallery || !params.selectedPhotoIds || params.selectedPhotoIds.length === 0) {
    targetPhotoIds = Array.from(matchedPhotoMap.keys());
  } else {
    targetPhotoIds = params.selectedPhotoIds.filter((id) => matchedPhotoMap.has(id));
  }

  if (targetPhotoIds.length === 0) {
    throw new AppError(
      400,
      "NO_PHOTOS_SELECTED",
      "No eligible matched photos were found for checkout."
    );
  }

  // Check already-owned entitlements (double-charge protection)
  const existingEntitlements = await prisma.entitlement.findMany({
    where: {
      eventId: event.id,
      guestSessionId: params.guestSessionId,
      revokedAt: null,
    },
    select: { photoId: true, source: true },
  });
  const ownedIds = existingEntitlements.map((e) => e.photoId);
  const ownedSet = new Set(ownedIds);

  const recoveryPhoneHash = params.recoveryPhone
    ? sha256Hex(normalizePhoneForHash(params.recoveryPhone))
    : null;

  if (recoveryPhoneHash) {
    await prisma.guestSession.update({
      where: { id: params.guestSessionId },
      data: { phoneHash: recoveryPhoneHash },
    });
  }

  // Host-sponsored gallery quota check
  if (event.sponsoredMode === "FULL_SPONSORED") {
    const cap = event.sponsoredDownloadCapPerGuest ?? 50;
    const alreadySponsoredCount = existingEntitlements.filter(
      (e) => e.source === "SPONSORED"
    ).length;
    const newNeeded = targetPhotoIds.filter((id) => !ownedSet.has(id));
    const remaining = Math.max(0, cap - alreadySponsoredCount);

    if (newNeeded.length > 0 && remaining === 0) {
      throw new AppError(
        403,
        "SPONSORED_QUOTA_EXHAUSTED",
        `You have reached the host-sponsored download limit (${cap} photos) for this event.`
      );
    }

    const toGrant = newNeeded.slice(0, remaining);
    if (toGrant.length > 0) {
      await prisma.entitlement.createMany({
        data: toGrant.map((photoId) => ({
          eventId: event.id,
          guestSessionId: params.guestSessionId,
          recoveryIdentityHash: recoveryPhoneHash,
          photoId,
          source: "SPONSORED",
          expiresAt: event.galleryExpiresAt,
        })),
      });
      await prisma.auditLog.create({
        data: {
          actor: `guest:${params.guestSessionId}`,
          action: "SPONSORED_ENTITLEMENTS_GRANTED",
          entity: "Event",
          entityId: event.id,
          metadata: { grantedCount: toGrant.length, remainingAfter: remaining - toGrant.length },
        },
      });
    }

    return {
      status: "UNLOCKED_FREE" as const,
      grantedCount: toGrant.length,
      remainingQuota: Math.max(0, remaining - toGrant.length),
      totalChargedInt: 0,
    };
  }

  const freeHighlightPhotoIds = targetPhotoIds.filter(
    (id) => matchedPhotoMap.get(id)?.isHighlight
  );

  const quote = calculatePurchaseQuote({
    selectedPhotoIds: targetPhotoIds,
    alreadyOwnedPhotoIds: ownedIds,
    isWholeGallery: Boolean(params.isWholeGallery),
    pricePerPhotoMinor: event.pricePerPhoto,
    galleryCapMinor: event.galleryCap,
    platformFeePct: event.platformFeePct,
    processingFeeMinor: event.processingFee,
    sponsoredMode: event.sponsoredMode,
    freeHighlightPhotoIds,
  });

  // Grant any free highlights immediately
  if (quote.freeHighlightPhotoIds.length > 0) {
    await prisma.entitlement.createMany({
      data: quote.freeHighlightPhotoIds.map((photoId) => ({
        eventId: event.id,
        guestSessionId: params.guestSessionId,
        recoveryIdentityHash: recoveryPhoneHash,
        photoId,
        source: "HIGHLIGHT_FREE",
        expiresAt: event.galleryExpiresAt,
      })),
    });
  }

  // If nothing billable remains (all already owned or all free highlights), do not charge!
  if (quote.billablePhotoIds.length === 0 || quote.totalChargedInt === 0) {
    return {
      status: "ALREADY_OWNED_OR_FREE" as const,
      skippedOwnedCount: quote.skippedOwnedPhotoIds.length,
      grantedCount: quote.freeHighlightPhotoIds.length,
      totalChargedInt: 0,
    };
  }

  const reference = `fmp_${generateUnguessableSlug(21)}`;
  const shareToken =
    params.mode === "PAY_LATER" || params.mode === "THIRD_PARTY"
      ? generateUnguessableSlug(21)
      : null;

  const payLaterExpiresAt =
    params.mode === "PAY_LATER"
      ? new Date(Date.now() + 48 * 60 * 60 * 1000)
      : params.mode === "THIRD_PARTY"
        ? new Date(Date.now() + 72 * 60 * 60 * 1000)
        : null;

  const payerLabel =
    params.mode === "THIRD_PARTY"
      ? "Third-party payer"
      : params.recoveryPhone
        ? maskPhoneLabel(params.recoveryPhone)
        : "Guest";

  const isWhole =
    Boolean(params.isWholeGallery) &&
    quote.billablePhotoIds.length ===
      Array.from(matchedPhotoMap.keys()).filter((id) => !ownedSet.has(id)).length;

  const purchase = await prisma.purchase.create({
    data: {
      eventId: event.id,
      guestSessionId: params.guestSessionId,
      reference,
      shareToken,
      amountInt: quote.amountInt,
      currency: event.currency,
      feeInt: quote.feeInt,
      platformFeeInt: quote.platformFeeInt,
      netInt: quote.netInt,
      totalChargedInt: quote.totalChargedInt,
      status: "PENDING",
      payerType: params.mode === "THIRD_PARTY" ? "THIRD_PARTY" : "SELF",
      payerLabel,
      recoveryPhoneHash,
      payLaterExpiresAt,
      items: {
        create: quote.billablePhotoIds.map((photoId) => ({
          photoId,
          isWholeGallery: isWhole,
          unitPriceInt: event.pricePerPhoto,
        })),
      },
    },
  });

  const appUrl = getAppConfig().appUrl.replace(/\/+$/, "");

  if (params.mode === "PAY_LATER" || params.mode === "THIRD_PARTY") {
    const payUrl = `${appUrl}/pay/${shareToken}`;
    const totalFormatted = formatMinorCurrency(purchase.totalChargedInt, purchase.currency);
    const shareMsg =
      params.mode === "THIRD_PARTY"
        ? `Hello! Please help unlock my photos from ${event.title} (${quote.billablePhotoIds.length} photos · ${totalFormatted}):\n${payUrl}`
        : `Reminder: unlock your ${quote.billablePhotoIds.length} photos from ${event.title} (${totalFormatted}):\n${payUrl}`;

    if (params.recoveryPhone) {
      await getMessageProvider().send({
        channel: "whatsapp",
        recipient: params.recoveryPhone,
        body: shareMsg,
        purpose: "PAY_LATER_LINK",
      });
    }

    return {
      status: params.mode,
      purchaseId: purchase.id,
      reference: purchase.reference,
      shareToken,
      payUrl,
      whatsappShareUrl: getMessageProvider().buildWhatsAppShareUrl(shareMsg),
      shareMessage: shareMsg,
      expiresAt: payLaterExpiresAt,
      quote,
    };
  }

  // PAY_NOW -> initialize Paystack / MockPaymentProvider checkout
  const callbackUrl = `${appUrl}/e/${params.eventSlug}?paymentRef=${encodeURIComponent(reference)}`;
  const channels: Array<"card" | "bank" | "ussd" | "bank_transfer"> =
    params.channel === "ussd"
      ? ["ussd"]
      : params.channel === "bank_transfer"
        ? ["bank_transfer", "bank"]
        : ["card", "bank_transfer", "ussd", "bank"];

  const initialized = await getPaymentProvider().initializeTransaction({
    reference: purchase.reference,
    amountMinor: purchase.totalChargedInt,
    currency: purchase.currency,
    email: params.payerEmail || `guest-${purchase.id.slice(0, 8)}@payments.findmyphotos.local`,
    callbackUrl,
    channels,
    metadata: {
      purchaseId: purchase.id,
      eventId: event.id,
    },
  });

  return {
    status: "PENDING" as const,
    purchaseId: purchase.id,
    reference: purchase.reference,
    authorizationUrl: initialized.authorizationUrl,
    accessCode: initialized.accessCode,
    quote,
  };
}

/**
 * Verifies a transaction directly with the PaymentProvider API (checking status, amount, and currency)
 * and idempotently fulfills entitlements.
 * Safe against duplicate webhooks, out-of-order webhooks, and concurrent redirect + webhook calls.
 */
export async function verifyAndFulfillPurchase(
  reference: string,
  source: "WEBHOOK" | "VERIFY" | "RECONCILE"
) {
  const purchase = await prisma.purchase.findUnique({
    where: { reference },
    include: {
      event: { select: { id: true, galleryExpiresAt: true } },
      items: { select: { photoId: true, isWholeGallery: true } },
    },
  });

  if (!purchase) {
    throw new AppError(404, "PURCHASE_NOT_FOUND", "Purchase reference not found.");
  }

  if (purchase.status === "PAID") {
    return { status: "PAID" as const, alreadyProcessed: true, purchaseId: purchase.id };
  }

  if (purchase.status === "REFUNDED" || purchase.status === "DISPUTED") {
    return { status: purchase.status, alreadyProcessed: true, purchaseId: purchase.id };
  }

  const verified = await getPaymentProvider().verifyTransaction(reference);

  if (verified.status === "PENDING") {
    return { status: "PENDING" as const, alreadyProcessed: false, purchaseId: purchase.id };
  }

  if (verified.status !== "PAID") {
    await prisma.purchase.updateMany({
      where: { id: purchase.id, status: "PENDING" },
      data: { status: "FAILED", providerRef: verified.providerRef || null },
    });
    return { status: "FAILED" as const, alreadyProcessed: false, purchaseId: purchase.id };
  }

  // Strictly verify exact integer amount and currency match before fulfilling!
  if (
    verified.amountMinor !== purchase.totalChargedInt ||
    verified.currency.toUpperCase() !== purchase.currency.toUpperCase()
  ) {
    logger.error("payment_amount_mismatch", {
      purchaseId: purchase.id,
      expectedAmount: purchase.totalChargedInt,
      actualAmount: verified.amountMinor,
      expectedCurrency: purchase.currency,
      actualCurrency: verified.currency,
    });
    throw new AppError(
      400,
      "PAYMENT_AMOUNT_MISMATCH",
      "Payment verification amount did not match order total."
    );
  }

  const paidAt = verified.paidAt ?? new Date();

  // Atomic idempotent transition PENDING -> PAID + entitlement creation in one DB transaction
  const result = await prisma.$transaction(async (tx) => {
    const transitioned = await tx.purchase.updateMany({
      where: { id: purchase.id, status: "PENDING" },
      data: {
        status: "PAID",
        providerRef: verified.providerRef || null,
        paidAt,
      },
    });

    if (transitioned.count === 0) {
      return { alreadyProcessed: true, entitlementsCreated: 0 };
    }

    const photoIds = Array.from(
      new Set(
        purchase.items
          .map((i) => i.photoId)
          .filter((id): id is string => Boolean(id))
      )
    );

    const existing = await tx.entitlement.findMany({
      where: {
        eventId: purchase.eventId,
        guestSessionId: purchase.guestSessionId,
        photoId: { in: photoIds },
        revokedAt: null,
      },
      select: { photoId: true },
    });
    const existingSet = new Set(existing.map((e) => e.photoId));
    const toCreate = photoIds.filter((id) => !existingSet.has(id));

    if (toCreate.length > 0) {
      await tx.entitlement.createMany({
        data: toCreate.map((photoId) => ({
          eventId: purchase.eventId,
          guestSessionId: purchase.guestSessionId,
          recoveryIdentityHash: purchase.recoveryPhoneHash,
          photoId,
          purchaseId: purchase.id,
          source: "PURCHASE",
          expiresAt: purchase.event.galleryExpiresAt,
        })),
      });
    }

    await tx.auditLog.create({
      data: {
        actor: `system:${source.toLowerCase()}`,
        action: "PURCHASE_FULFILLED",
        entity: "Purchase",
        entityId: purchase.id,
        metadata: {
          eventId: purchase.eventId,
          amountInt: purchase.amountInt,
          entitlementsCreated: toCreate.length,
        },
      },
    });

    return { alreadyProcessed: false, entitlementsCreated: toCreate.length };
  });

  logger.info("purchase_verified", {
    purchaseId: purchase.id,
    source,
    alreadyProcessed: result.alreadyProcessed,
    entitlementsCreated: result.entitlementsCreated,
  });

  return {
    status: "PAID" as const,
    alreadyProcessed: result.alreadyProcessed,
    purchaseId: purchase.id,
    entitlementsCreated: result.entitlementsCreated,
  };
}

/**
 * Reconciles pending purchases older than olderThanMinutes directly against PaymentProvider.
 */
export async function reconcilePendingPurchases(olderThanMinutes = 5) {
  const cutoff = new Date(Date.now() - olderThanMinutes * 60 * 1000);
  const pending = await prisma.purchase.findMany({
    where: {
      status: "PENDING",
      createdAt: { lte: cutoff },
    },
    select: { id: true, reference: true, payLaterExpiresAt: true },
    take: 100,
  });

  let fulfilled = 0;
  let failed = 0;
  let stillPending = 0;

  for (const p of pending) {
    try {
      const res = await verifyAndFulfillPurchase(p.reference, "RECONCILE");
      if (res.status === "PAID") fulfilled += 1;
      else if (res.status === "FAILED") failed += 1;
      else if (p.payLaterExpiresAt && p.payLaterExpiresAt <= new Date()) {
        await prisma.purchase.updateMany({
          where: { id: p.id, status: "PENDING" },
          data: { status: "FAILED" },
        });
        failed += 1;
      } else {
        stillPending += 1;
      }
    } catch {
      stillPending += 1;
    }
  }

  return { checked: pending.length, fulfilled, failed, stillPending };
}

/**
 * Marks a purchase as REFUNDED or DISPUTED and revokes its download entitlements
 * (default security rule: refunded purchases lose download access).
 */
export async function refundOrDisputePurchase(params: {
  reference: string;
  targetStatus: "REFUNDED" | "DISPUTED";
  actor: string;
  invokeProviderRefund?: boolean;
}) {
  const purchase = await prisma.purchase.findUnique({
    where: { reference: params.reference },
  });
  if (!purchase) {
    throw new AppError(404, "PURCHASE_NOT_FOUND", "Purchase not found.");
  }

  if (params.invokeProviderRefund && params.targetStatus === "REFUNDED") {
    await getPaymentProvider().refundTransaction(purchase.reference);
  }

  const now = new Date();
  const [, revoked] = await prisma.$transaction([
    prisma.purchase.update({
      where: { id: purchase.id },
      data: {
        status: params.targetStatus,
        refundedAt: params.targetStatus === "REFUNDED" ? now : purchase.refundedAt,
      },
    }),
    prisma.entitlement.updateMany({
      where: { purchaseId: purchase.id, revokedAt: null },
      data: { revokedAt: now },
    }),
  ]);

  await prisma.auditLog.create({
    data: {
      actor: params.actor,
      action:
        params.targetStatus === "REFUNDED"
          ? "PURCHASE_REFUNDED"
          : "PURCHASE_DISPUTED",
      entity: "Purchase",
      entityId: purchase.id,
      metadata: {
        eventId: purchase.eventId,
        revokedEntitlements: revoked.count,
      },
    },
  });

  logger.info("purchase_reversed", {
    purchaseId: purchase.id,
    status: params.targetStatus,
    revokedEntitlements: revoked.count,
  });

  return {
    purchaseId: purchase.id,
    status: params.targetStatus,
    revokedEntitlements: revoked.count,
  };
}

/**
 * Verifies an active, unrevoked, unexpired Entitlement for a guest session (or its recovery phoneHash)
 * and issues a fresh short-lived (<= 10 min) signed download URL for the PRIVATE original file.
 */
export async function issueSignedOriginalDownload(params: {
  eventId: string;
  guestSessionId: string;
  photoId: string;
}) {
  const guestSession = await prisma.guestSession.findUnique({
    where: { id: params.guestSessionId },
    select: { id: true, phoneHash: true },
  });
  if (!guestSession) {
    throw new AppError(401, "GUEST_SESSION_REQUIRED", "Guest session not found.");
  }

  const now = new Date();
  const entitlement = await prisma.entitlement.findFirst({
    where: {
      eventId: params.eventId,
      photoId: params.photoId,
      revokedAt: null,
      OR: [
        { guestSessionId: guestSession.id },
        ...(guestSession.phoneHash
          ? [{ recoveryIdentityHash: guestSession.phoneHash }]
          : []),
      ],
      AND: [
        {
          OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
        },
      ],
    },
    include: {
      photo: {
        select: {
          id: true,
          originalKey: true,
          originalFilename: true,
          status: true,
        },
      },
    },
  });

  if (!entitlement || entitlement.photo.status !== "READY") {
    throw new AppError(
      403,
      "ENTITLEMENT_REQUIRED",
      "You need to unlock this photo before downloading the full-resolution original."
    );
  }

  const filename =
    entitlement.photo.originalFilename || `photo-${entitlement.photo.id.slice(0, 8)}.jpg`;

  const signed = await getStorageProvider().getSignedDownloadUrl({
    key: entitlement.photo.originalKey,
    downloadFilename: filename,
  });

  const grant = await prisma.downloadGrant.create({
    data: {
      entitlementId: entitlement.id,
      tokenHash: sha256Hex(`${signed.url}:${generateSecureToken(12)}`),
      expiresAt: signed.expiresAt,
    },
  });

  const waUrl = getMessageProvider().buildWhatsAppShareUrl(
    `Here is your full-resolution photo download link (valid for 10 minutes):\n${signed.url}`
  );

  return {
    grantId: grant.id,
    downloadUrl: signed.url,
    expiresAt: signed.expiresAt,
    filename,
    whatsappUrl: waUrl,
  };
}
