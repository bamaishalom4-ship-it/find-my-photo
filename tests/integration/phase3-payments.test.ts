import sharp from "sharp";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { POST as signupPost } from "@/app/api/auth/signup/route";
import { POST as refundPost } from "@/app/api/events/[eventId]/purchases/[purchaseId]/refund/route";
import { POST as createEventPost } from "@/app/api/events/route";
import { POST as checkoutPost } from "@/app/api/guest/events/[slug]/checkout/route";
import { POST as consentPost } from "@/app/api/guest/events/[slug]/consent/route";
import { POST as downloadGrantPost } from "@/app/api/guest/events/[slug]/downloads/grant/route";
import { POST as downloadZipPost } from "@/app/api/guest/events/[slug]/downloads/zip/route";
import { POST as enterPost } from "@/app/api/guest/events/[slug]/enter/route";
import { POST as verifyPaymentPost } from "@/app/api/guest/events/[slug]/payments/verify/route";
import { GET as guestImageGet } from "@/app/api/guest/events/[slug]/photos/[photoId]/image/route";
import { POST as recoveryReqPost } from "@/app/api/guest/events/[slug]/recovery/request/route";
import { POST as recoveryVerifyPost } from "@/app/api/guest/events/[slug]/recovery/verify/route";
import { GET as sharedPayGet, POST as sharedPayPost } from "@/app/api/pay/[shareToken]/route";
import { GET as signedStorageGet } from "@/app/api/storage/signed/route";
import { POST as paystackWebhookPost } from "@/app/api/webhooks/paystack/route";
import { CSRF_COOKIE, CSRF_HEADER } from "@/config/app";
import { generateUnguessableSlug, sha256Hex } from "@/lib/crypto";
import { prisma } from "@/lib/db";
import { processUploadedPhoto } from "@/lib/image";
import { reconcilePendingPurchases } from "@/lib/payments";
import { resetRateLimit } from "@/lib/rate-limit";
import {
  getMessageProvider,
  getPaymentProvider,
  getStorageProvider,
  resetProvidersForTesting,
} from "@/providers";
import type { ConsoleMockMessageProvider } from "@/providers/message/mock";
import type { MockPaymentProvider } from "@/providers/payment/mock";

const APP_ORIGIN = "http://localhost:3000";

function extractSetCookies(res: Response): Record<string, string> {
  const map: Record<string, string> = {};
  const headers = res.headers.getSetCookie?.() ?? [];
  for (const h of headers) {
    const first = h.split(";")[0] ?? "";
    const idx = first.indexOf("=");
    if (idx > 0) {
      map[first.slice(0, idx).trim()] = first.slice(idx + 1).trim();
    }
  }
  return map;
}

function buildCookieHeader(cookies: Record<string, string>): string {
  return Object.entries(cookies)
    .map(([k, v]) => `${k}=${v}`)
    .join("; ");
}

function req(
  path: string,
  method: string,
  body?: unknown,
  opts?: { cookies?: Record<string, string>; headers?: Record<string, string> }
) {
  const headers = new Headers(opts?.headers);
  headers.set("origin", APP_ORIGIN);
  if (opts?.cookies) {
    headers.set("cookie", buildCookieHeader(opts.cookies));
    const csrf = opts.cookies[CSRF_COOKIE];
    if (csrf) headers.set(CSRF_HEADER, csrf);
  }
  if (body !== undefined) {
    headers.set("content-type", "application/json");
  }
  return new Request(`${APP_ORIGIN}${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
}

async function setupEventAndGuest(opts: {
  email: string;
  photoCount?: number;
  sponsoredMode?: "NONE" | "FREE_HIGHLIGHTS" | "FULL_SPONSORED";
  sponsoredCap?: number | null;
}) {
  const signup = await signupPost(
    req("/api/auth/signup", "POST", {
      email: opts.email,
      password: "PhotographerPass123!",
      studioName: "Lumen Studio",
    })
  );
  const photographerCookies = extractSetCookies(signup);

  const evRes = await createEventPost(
    req(
      "/api/events",
      "POST",
      {
        title: "Phase 3 Wedding",
        date: "2026-12-20",
        galleryDurationDays: 90,
        accessMode: "PUBLIC",
        faceSearchEnabled: true,
        faceTermsAccepted: true,
        pricePerPhotoMinor: 50000, // ₦500
        galleryCapMinor: 300000, // ₦3,000
        sponsoredMode: opts.sponsoredMode ?? "NONE",
        sponsoredDownloadCapPerGuest: opts.sponsoredCap ?? null,
      },
      { cookies: photographerCookies }
    )
  );
  const created = (await evRes.json()) as { event: { id: string; slug: string } };
  await prisma.event.update({
    where: { id: created.event.id },
    data: { status: "LIVE" },
  });

  const storage = getStorageProvider();
  const count = opts.photoCount ?? 7;
  const photoIds: string[] = [];
  const originalKeys: string[] = [];

  for (let i = 0; i < count; i++) {
    const raw = await sharp({
      create: {
        width: 100,
        height: 120,
        channels: 3,
        background: { r: 150 + i * 10, g: 130, b: 100 },
      },
    })
      .jpeg({ quality: 85 })
      .toBuffer();
    const processed = await processUploadedPhoto(raw, "Lumen Studio");
    const token = generateUnguessableSlug(21);
    const originalKey = `originals/${created.event.id}/${token}.jpg`;
    const previewKey = `previews/${created.event.id}/${token}.jpg`;
    const thumbKey = `thumbs/${created.event.id}/${token}.jpg`;
    await storage.putObject({ key: originalKey, body: processed.originalBuffer, contentType: "image/jpeg" });
    await storage.putObject({ key: previewKey, body: processed.previewBuffer, contentType: "image/jpeg" });
    await storage.putObject({ key: thumbKey, body: processed.thumbBuffer, contentType: "image/jpeg" });

    const photo = await prisma.photo.create({
      data: {
        eventId: created.event.id,
        originalKey,
        previewKey,
        thumbKey,
        originalFilename: `WED_${String(i + 1).padStart(3, "0")}.jpg`,
        width: processed.width,
        height: processed.height,
        status: "READY",
        checksum: sha256Hex(Buffer.concat([raw, Buffer.from(`_${i}`)])),
      },
    });
    photoIds.push(photo.id);
    originalKeys.push(originalKey);
  }

  // Enter as guest and link MatchResults for all seeded photos
  const enterRes = await enterPost(
    req(`/api/guest/events/${created.event.slug}/enter`, "POST", {}),
    { params: Promise.resolve({ slug: created.event.slug }) }
  );
  const guestCookies = extractSetCookies(enterRes);
  await consentPost(
    req(`/api/guest/events/${created.event.slug}/consent`, "POST", { accepted: true }, {
      cookies: guestCookies,
    }),
    { params: Promise.resolve({ slug: created.event.slug }) }
  );

  const guestSession = await prisma.guestSession.findFirstOrThrow({
    where: { eventId: created.event.id },
  });
  await prisma.matchResult.createMany({
    data: photoIds.map((photoId) => ({
      guestSessionId: guestSession.id,
      photoId,
      similarity: 96.2,
    })),
  });

  return {
    photographerCookies,
    guestCookies,
    guestSessionId: guestSession.id,
    eventId: created.event.id,
    slug: created.event.slug,
    photoIds,
    originalKeys,
  };
}

describe("Phase 3: Payments, webhooks, idempotency, reconciliation, signed downloads, ZIP, third-party, sponsored, OTP recovery, refunds", () => {
  beforeEach(async () => {
    resetRateLimit();
    resetProvidersForTesting();
    await prisma.auditLog.deleteMany();
    await prisma.event.deleteMany();
    await prisma.user.deleteMany();
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it("blocks unpaid users from fetching originals by any route, enforces cap boundary, handles duplicate & out-of-order webhooks idempotently, streams Range downloads & ZIP, and revokes on refund", async () => {
    const ctx = await setupEventAndGuest({ email: "pay1@studio.example", photoCount: 7 });
    const mockPay = getPaymentProvider() as MockPaymentProvider;

    // 1. UNPAID USER CANNOT FETCH ANY ORIGINAL BY ANY ROUTE
    const unpaidGrant = await downloadGrantPost(
      req(
        `/api/guest/events/${ctx.slug}/downloads/grant`,
        "POST",
        { photoId: ctx.photoIds[0] },
        { cookies: ctx.guestCookies }
      ),
      { params: Promise.resolve({ slug: ctx.slug }) }
    );
    expect(unpaidGrant.status).toBe(403);

    const unpaidZip = await downloadZipPost(
      req(`/api/guest/events/${ctx.slug}/downloads/zip`, "POST", {}, {
        cookies: ctx.guestCookies,
      }),
      { params: Promise.resolve({ slug: ctx.slug }) }
    );
    expect(unpaidZip.status).toBe(403);

    const unpaidOrigImg = await guestImageGet(
      req(
        `/api/guest/events/${ctx.slug}/photos/${ctx.photoIds[0]}/image?variant=original`,
        "GET",
        undefined,
        { cookies: ctx.guestCookies }
      ),
      { params: Promise.resolve({ slug: ctx.slug, photoId: ctx.photoIds[0]! }) }
    );
    expect(unpaidOrigImg.status).toBe(403);

    const forgedSigned = await signedStorageGet(
      new Request(
        `${APP_ORIGIN}/api/storage/signed?key=${encodeURIComponent(ctx.originalKeys[0]!)}&exp=9999999999&sig=deadbeef`
      )
    );
    expect(forgedSigned.status).toBe(403);

    // 2. Initiate checkout for all 7 photos -> gallery cap applies (₦3,000 + ₦50 fee = ₦3,050)
    const initRes = await checkoutPost(
      req(
        `/api/guest/events/${ctx.slug}/checkout`,
        "POST",
        {
          photoIds: ctx.photoIds,
          isWholeGallery: true,
          mode: "PAY_NOW",
          recoveryPhone: "+2348031234412",
        },
        { cookies: ctx.guestCookies }
      ),
      { params: Promise.resolve({ slug: ctx.slug }) }
    );
    expect(initRes.status).toBe(201);
    const initJson = (await initRes.json()) as {
      purchaseId: string;
      reference: string;
      quote: { amountInt: number; feeInt: number; totalChargedInt: number; isCapApplied: boolean };
    };
    expect(initJson.quote.isCapApplied).toBe(true);
    expect(initJson.quote.amountInt).toBe(300000);
    expect(initJson.quote.feeInt).toBe(5000);
    expect(initJson.quote.totalChargedInt).toBe(305000);

    // 3. Invalid webhook signature MUST be rejected with 401
    const webhookBody = JSON.stringify({
      event: "charge.success",
      data: { reference: initJson.reference },
    });
    const badWebhook = await paystackWebhookPost(
      new Request(`${APP_ORIGIN}/api/webhooks/paystack`, {
        method: "POST",
        headers: { "x-paystack-signature": "00112233" },
        body: webhookBody,
      })
    );
    expect(badWebhook.status).toBe(401);

    // 4. Mark provider transaction PAID, send valid webhook BEFORE redirect -> fulfills 7 entitlements
    mockPay.setMockStatus(initJson.reference, "PAID");
    const validSig = mockPay.signWebhookPayload(webhookBody);

    const wh1 = await paystackWebhookPost(
      new Request(`${APP_ORIGIN}/api/webhooks/paystack`, {
        method: "POST",
        headers: { "x-paystack-signature": validSig },
        body: webhookBody,
      })
    );
    expect(wh1.status).toBe(200);
    expect(((await wh1.json()) as { entitlementsCreated: number }).entitlementsCreated).toBe(7);

    // 5. DUPLICATE webhook arrives a second time -> idempotent, ZERO extra entitlements
    const wh2 = await paystackWebhookPost(
      new Request(`${APP_ORIGIN}/api/webhooks/paystack`, {
        method: "POST",
        headers: { "x-paystack-signature": validSig },
        body: webhookBody,
      })
    );
    expect(wh2.status).toBe(200);
    expect(((await wh2.json()) as { alreadyProcessed: boolean }).alreadyProcessed).toBe(true);

    // 6. Out-of-order redirect verify arrives AFTER webhook -> still idempotent, total entitlements == 7
    const redirectVerify = await verifyPaymentPost(
      req(
        `/api/guest/events/${ctx.slug}/payments/verify`,
        "POST",
        { reference: initJson.reference },
        { cookies: ctx.guestCookies }
      ),
      { params: Promise.resolve({ slug: ctx.slug }) }
    );
    expect(redirectVerify.status).toBe(200);
    expect(
      await prisma.entitlement.count({ where: { guestSessionId: ctx.guestSessionId } })
    ).toBe(7);

    // 7. Double-charge protection: trying to buy already-owned photos charges ₦0
    const repeatCheckout = await checkoutPost(
      req(
        `/api/guest/events/${ctx.slug}/checkout`,
        "POST",
        { photoIds: [ctx.photoIds[0]!, ctx.photoIds[1]!], mode: "PAY_NOW" },
        { cookies: ctx.guestCookies }
      ),
      { params: Promise.resolve({ slug: ctx.slug }) }
    );
    const repeatJson = (await repeatCheckout.json()) as {
      status: string;
      totalChargedInt: number;
    };
    expect(repeatJson.status).toBe("ALREADY_OWNED_OR_FREE");
    expect(repeatJson.totalChargedInt).toBe(0);

    // 8. Paid guest downloads original via short-lived signed URL (full + HTTP Range resume) + ZIP
    const grantRes = await downloadGrantPost(
      req(
        `/api/guest/events/${ctx.slug}/downloads/grant`,
        "POST",
        { photoId: ctx.photoIds[0] },
        { cookies: ctx.guestCookies }
      ),
      { params: Promise.resolve({ slug: ctx.slug }) }
    );
    expect(grantRes.status).toBe(200);
    const grantJson = (await grantRes.json()) as {
      downloadUrl: string;
      whatsappUrl: string;
    };
    expect(grantJson.whatsappUrl).toContain("https://wa.me/");

    const fullDownload = await signedStorageGet(new Request(grantJson.downloadUrl));
    expect(fullDownload.status).toBe(200);
    const fullBytes = Buffer.from(await fullDownload.arrayBuffer());
    expect(fullBytes[0]).toBe(0xff);
    expect(fullBytes[1]).toBe(0xd8);

    const rangeDownload = await signedStorageGet(
      new Request(grantJson.downloadUrl, { headers: { range: "bytes=0-99" } })
    );
    expect(rangeDownload.status).toBe(206);
    expect((await rangeDownload.arrayBuffer()).byteLength).toBe(100);

    const zipRes = await downloadZipPost(
      req(`/api/guest/events/${ctx.slug}/downloads/zip`, "POST", {}, {
        cookies: ctx.guestCookies,
      }),
      { params: Promise.resolve({ slug: ctx.slug }) }
    );
    expect(zipRes.status).toBe(200);
    const zipJson = (await zipRes.json()) as { downloadUrl: string; fileCount: number };
    expect(zipJson.fileCount).toBe(7);

    const zipDownload = await signedStorageGet(new Request(zipJson.downloadUrl));
    expect(zipDownload.status).toBe(200);
    const zipBytes = Buffer.from(await zipDownload.arrayBuffer());
    // PKZIP local header magic: 50 4B 03 04
    expect(zipBytes[0]).toBe(0x50);
    expect(zipBytes[1]).toBe(0x4b);
    expect(zipBytes[2]).toBe(0x03);
    expect(zipBytes[3]).toBe(0x04);

    // 9. OTP recovery on a brand-new device (zero cookies) restores ONLY this phone's entitlements
    const otpReqRes = await recoveryReqPost(
      req(`/api/guest/events/${ctx.slug}/recovery/request`, "POST", {
        phone: "+2348031234412",
      }),
      { params: Promise.resolve({ slug: ctx.slug }) }
    );
    expect(otpReqRes.status).toBe(200);
    const msgProvider = getMessageProvider() as ConsoleMockMessageProvider;
    const otpMsg = msgProvider.getOutbox().find((m) => m.purpose === "OTP");
    expect(otpMsg).toBeDefined();
    const otpCode = otpMsg!.body.match(/\b(\d{6})\b/)![1]!;

    const otpVerifyRes = await recoveryVerifyPost(
      req(`/api/guest/events/${ctx.slug}/recovery/verify`, "POST", {
        phone: "+2348031234412",
        code: otpCode,
      }),
      { params: Promise.resolve({ slug: ctx.slug }) }
    );
    expect(otpVerifyRes.status).toBe(200);
    const recoveredCookies = extractSetCookies(otpVerifyRes);
    const recoveredJson = (await otpVerifyRes.json()) as { restoredCount: number };
    expect(recoveredJson.restoredCount).toBe(7);

    // Recovered session can generate a fresh signed download URL
    const recoveredGrant = await downloadGrantPost(
      req(
        `/api/guest/events/${ctx.slug}/downloads/grant`,
        "POST",
        { photoId: ctx.photoIds[0] },
        { cookies: recoveredCookies }
      ),
      { params: Promise.resolve({ slug: ctx.slug }) }
    );
    expect(recoveredGrant.status).toBe(200);

    // 10. REFUND revokes download access immediately
    const refundRes = await refundPost(
      req(
        `/api/events/${ctx.eventId}/purchases/${initJson.purchaseId}/refund`,
        "POST",
        { status: "REFUNDED" },
        { cookies: ctx.photographerCookies }
      ),
      { params: Promise.resolve({ eventId: ctx.eventId, purchaseId: initJson.purchaseId }) }
    );
    expect(refundRes.status).toBe(200);

    const postRefundGrant = await downloadGrantPost(
      req(
        `/api/guest/events/${ctx.slug}/downloads/grant`,
        "POST",
        { photoId: ctx.photoIds[0] },
        { cookies: ctx.guestCookies }
      ),
      { params: Promise.resolve({ slug: ctx.slug }) }
    );
    expect(postRefundGrant.status).toBe(403);
  });

  it("supports third-party payer, reconciliation for missed webhooks, expired pay-later links, and host-sponsored quota caps", async () => {
    const ctx = await setupEventAndGuest({ email: "tp@studio.example", photoCount: 4 });
    const mockPay = getPaymentProvider() as MockPaymentProvider;

    // 1. Third-party payer flow (no guest cookies required for payer!)
    const tpInit = await checkoutPost(
      req(
        `/api/guest/events/${ctx.slug}/checkout`,
        "POST",
        { photoIds: [ctx.photoIds[0]!, ctx.photoIds[1]!], mode: "THIRD_PARTY" },
        { cookies: ctx.guestCookies }
      ),
      { params: Promise.resolve({ slug: ctx.slug }) }
    );
    expect(tpInit.status).toBe(201);
    const tpJson = (await tpInit.json()) as { shareToken: string; reference: string };

    const tpInfo = await sharedPayGet(req(`/api/pay/${tpJson.shareToken}`, "GET"), {
      params: Promise.resolve({ shareToken: tpJson.shareToken }),
    });
    expect(tpInfo.status).toBe(200);

    const tpStart = await sharedPayPost(
      req(`/api/pay/${tpJson.shareToken}`, "POST", { action: "initiate" }),
      { params: Promise.resolve({ shareToken: tpJson.shareToken }) }
    );
    expect(tpStart.status).toBe(200);

    // Simulate missed webhook (provider is PAID, webhook never arrived) -> reconciliation fulfills!
    mockPay.setMockStatus(tpJson.reference, "PAID");
    const recSummary = await reconcilePendingPurchases(0);
    expect(recSummary.fulfilled).toBe(1);

    // Guest can now download photo[0]!
    const unlockedGrant = await downloadGrantPost(
      req(
        `/api/guest/events/${ctx.slug}/downloads/grant`,
        "POST",
        { photoId: ctx.photoIds[0] },
        { cookies: ctx.guestCookies }
      ),
      { params: Promise.resolve({ slug: ctx.slug }) }
    );
    expect(unlockedGrant.status).toBe(200);

    // 2. Expired pay-later link returns 410
    const plInit = await checkoutPost(
      req(
        `/api/guest/events/${ctx.slug}/checkout`,
        "POST",
        { photoIds: [ctx.photoIds[2]!], mode: "PAY_LATER" },
        { cookies: ctx.guestCookies }
      ),
      { params: Promise.resolve({ slug: ctx.slug }) }
    );
    const plJson = (await plInit.json()) as { shareToken: string; purchaseId: string };
    await prisma.purchase.update({
      where: { id: plJson.purchaseId },
      data: { payLaterExpiresAt: new Date(Date.now() - 60_000) },
    });
    const expiredPay = await sharedPayPost(
      req(`/api/pay/${plJson.shareToken}`, "POST", { action: "initiate" }),
      { params: Promise.resolve({ shareToken: plJson.shareToken }) }
    );
    expect(expiredPay.status).toBe(410);

    // 3. Host-sponsored gallery with download cap = 2 grants 2, then blocks 3rd (403)
    const sponsored = await setupEventAndGuest({
      email: "host@studio.example",
      photoCount: 3,
      sponsoredMode: "FULL_SPONSORED",
      sponsoredCap: 2,
    });

    const sp1 = await checkoutPost(
      req(
        `/api/guest/events/${sponsored.slug}/checkout`,
        "POST",
        { photoIds: [sponsored.photoIds[0]!, sponsored.photoIds[1]!], mode: "PAY_NOW" },
        { cookies: sponsored.guestCookies }
      ),
      { params: Promise.resolve({ slug: sponsored.slug }) }
    );
    expect(sp1.status).toBe(201);
    const sp1Json = (await sp1.json()) as { grantedCount: number; remainingQuota: number };
    expect(sp1Json.grantedCount).toBe(2);
    expect(sp1Json.remainingQuota).toBe(0);

    const spExhausted = await checkoutPost(
      req(
        `/api/guest/events/${sponsored.slug}/checkout`,
        "POST",
        { photoIds: [sponsored.photoIds[2]!], mode: "PAY_NOW" },
        { cookies: sponsored.guestCookies }
      ),
      { params: Promise.resolve({ slug: sponsored.slug }) }
    );
    expect(spExhausted.status).toBe(403);
  });
});
