import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { POST as signupPost } from "@/app/api/auth/signup/route";
import { POST as totpDisablePost } from "@/app/api/auth/totp/disable/route";
import { POST as totpSetupPost } from "@/app/api/auth/totp/setup/route";
import { POST as totpVerifyPost } from "@/app/api/auth/totp/verify/route";
import { POST as refundPurchasePost } from "@/app/api/events/[eventId]/purchases/[purchaseId]/refund/route";
import { GET as eventSalesGet } from "@/app/api/events/[eventId]/sales/route";
import { POST as createEventPost } from "@/app/api/events/route";
import { POST as guestRequestPost } from "@/app/api/guest/events/[slug]/requests/route";
import { GET as payoutStatementGet } from "@/app/api/payouts/[payoutId]/statement/route";
import { POST as requestPayoutOtpPost } from "@/app/api/payouts/method/request-otp/route";
import { POST as updatePayoutMethodPost } from "@/app/api/payouts/method/update/route";
import { GET as payoutsGet } from "@/app/api/payouts/route";
import { POST as requestActionPost } from "@/app/api/requests/[issueId]/action/route";
import { GET as requestsGet } from "@/app/api/requests/route";
import { CSRF_COOKIE, CSRF_HEADER } from "@/config/app";
import { getPhotographerDashboardMetrics } from "@/lib/analytics";
import {
  decryptField,
  generateSecureToken,
  generateTotpCode,
  sha256Hex,
} from "@/lib/crypto";
import { createCsrfTokenPair } from "@/lib/csrf";
import { prisma } from "@/lib/db";
import { resetRateLimit } from "@/lib/rate-limit";
import { getMessageProvider, resetProvidersForTesting } from "@/providers";
import type { ConsoleMockMessageProvider } from "@/providers/message/mock";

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

async function createPhotographer(email: string, studioName = "Lumen Studio") {
  const res = await signupPost(
    req("/api/auth/signup", "POST", {
      email,
      password: "PhotographerPass123!",
      studioName,
    })
  );
  expect(res.status).toBe(201);
  const cookies = extractSetCookies(res);
  const data = (await res.json()) as { user: { id: string } };
  await prisma.user.update({
    where: { id: data.user.id },
    data: { emailVerifiedAt: new Date() },
  });
  return { userId: data.user.id, cookies };
}

async function createLiveEvent(cookies: Record<string, string>, title: string) {
  const res = await createEventPost(
    req(
      "/api/events",
      "POST",
      {
        title,
        date: "2026-12-20",
        galleryDurationDays: 30,
        accessMode: "PUBLIC",
        faceSearchEnabled: true,
        faceTermsAccepted: true,
        pricePerPhotoMinor: 50000,
        galleryCapMinor: 300000,
        sponsoredMode: "NONE",
      },
      { cookies }
    )
  );
  expect(res.status).toBe(201);
  const data = (await res.json()) as { event: { id: string; slug: string } };
  await prisma.event.update({
    where: { id: data.event.id },
    data: {
      status: "LIVE",
      galleryExpiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
    },
  });
  return data.event;
}

describe("Phase 5 — Photographer business screens & reconciliation", () => {
  const createdUserIds: string[] = [];

  beforeEach(() => {
    resetRateLimit();
    resetProvidersForTesting();
  });

  afterAll(async () => {
    if (createdUserIds.length > 0) {
      await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
    }
  });

  it("reconciles Dashboard, Event Sales, CSV export, Refunds, and Payouts to the exact kobo", async () => {
    const email = `p5-reconcile-${generateSecureToken(4)}@example.com`;
    const studio = await createPhotographer(email, "Kobo Studio");
    createdUserIds.push(studio.userId);

    const other = await createPhotographer(
      `p5-other-${generateSecureToken(4)}@example.com`,
      "Other Studio"
    );
    createdUserIds.push(other.userId);

    const ev = await createLiveEvent(studio.cookies, "Ada & Tunde Wedding");

    const photo = await prisma.photo.create({
      data: {
        eventId: ev.id,
        originalKey: `events/${ev.id}/orig/1.jpg`,
        previewKey: `events/${ev.id}/prev/1.jpg`,
        thumbKey: `events/${ev.id}/thumb/1.jpg`,
        originalFilename: "IMG_0841.jpg",
        width: 1200,
        height: 800,
        status: "READY",
        checksum: `chk-${generateSecureToken(6)}`,
      },
    });

    const now = new Date();
    const threeDaysAgo = new Date(now.getTime() - 3 * 24 * 60 * 60 * 1000);
    const twoHoursAgo = new Date(now.getTime() - 2 * 60 * 60 * 1000);
    const futureExpiry = new Date(now.getTime() + 24 * 60 * 60 * 1000);

    // 3 guest sessions: 2 searched, 1 with non-rejected match
    const gs1 = await prisma.guestSession.create({
      data: {
        eventId: ev.id,
        sessionTokenHash: sha256Hex(generateSecureToken(16)),
        expiresAt: futureExpiry,
        lastSearchedAt: threeDaysAgo,
      },
    });
    const gs2 = await prisma.guestSession.create({
      data: {
        eventId: ev.id,
        sessionTokenHash: sha256Hex(generateSecureToken(16)),
        expiresAt: futureExpiry,
        lastSearchedAt: twoHoursAgo,
      },
    });
    await prisma.guestSession.create({
      data: {
        eventId: ev.id,
        sessionTokenHash: sha256Hex(generateSecureToken(16)),
        expiresAt: futureExpiry,
        lastSearchedAt: null,
      },
    });

    await prisma.matchResult.create({
      data: {
        guestSessionId: gs1.id,
        photoId: photo.id,
        similarity: 96.5,
        state: "CONFIRMED",
      },
    });

    // Purchase 1: PAID 3 days ago (cleared >48h) — ₦3,000 gross, ₦300 platform fee, ₦2,700 net
    const p1 = await prisma.purchase.create({
      data: {
        eventId: ev.id,
        guestSessionId: gs1.id,
        reference: `FMP-P1-${generateSecureToken(4)}`,
        amountInt: 300_000,
        feeInt: 5_000,
        platformFeeInt: 30_000,
        netInt: 270_000,
        totalChargedInt: 305_000,
        status: "PAID",
        payerType: "SELF",
        payerLabel: "=HYPERLINK(\"http://evil.example\")", // tests CSV injection defense
        paidAt: threeDaysAgo,
        items: {
          create: [{ photoId: photo.id, isWholeGallery: true, unitPriceInt: 300_000 }],
        },
      },
    });

    // Purchase 2: PAID 2 hours ago (clearing <48h) — ₦1,500 gross, ₦150 fee, ₦1,350 net
    await prisma.purchase.create({
      data: {
        eventId: ev.id,
        guestSessionId: gs2.id,
        reference: `FMP-P2-${generateSecureToken(4)}`,
        amountInt: 150_000,
        feeInt: 5_000,
        platformFeeInt: 15_000,
        netInt: 135_000,
        totalChargedInt: 155_000,
        status: "PAID",
        payerType: "THIRD_PARTY",
        payerLabel: "UK Uncle",
        paidAt: twoHoursAgo,
        items: {
          create: [{ photoId: photo.id, isWholeGallery: false, unitPriceInt: 150_000 }],
        },
      },
    });

    // Purchase 3: PAID 2 hours ago — ₦1,000 gross, ₦100 fee, ₦900 net — WILL BE REFUNDED!
    const pRefund = await prisma.purchase.create({
      data: {
        eventId: ev.id,
        guestSessionId: gs2.id,
        reference: `FMP-REF-${generateSecureToken(4)}`,
        amountInt: 100_000,
        feeInt: 5_000,
        platformFeeInt: 10_000,
        netInt: 90_000,
        totalChargedInt: 105_000,
        status: "PAID",
        payerType: "SELF",
        paidAt: twoHoursAgo,
        items: {
          create: [{ photoId: photo.id, isWholeGallery: false, unitPriceInt: 100_000 }],
        },
      },
    });

    // Purchase 4: PENDING — must NOT be counted in paid revenue
    await prisma.purchase.create({
      data: {
        eventId: ev.id,
        guestSessionId: gs1.id,
        reference: `FMP-PEND-${generateSecureToken(4)}`,
        amountInt: 50_000,
        feeInt: 5_000,
        platformFeeInt: 5_000,
        netInt: 45_000,
        totalChargedInt: 55_000,
        status: "PENDING",
        payerType: "SELF",
        items: {
          create: [{ photoId: photo.id, isWholeGallery: false, unitPriceInt: 50_000 }],
        },
      },
    });

    // Historical PAID payout of ₦1,000 net (100_000 kobo)
    const payout = await prisma.payout.create({
      data: {
        ownerId: studio.userId,
        periodStart: new Date(now.getTime() - 10 * 24 * 60 * 60 * 1000),
        periodEnd: now,
        grossInt: 111_111,
        platformFeeInt: 11_111,
        netInt: 100_000,
        currency: "NGN",
        status: "PAID",
        reference: `PAYOUT-${generateSecureToken(4)}`,
        paidAt: new Date(now.getTime() - 2 * 24 * 60 * 60 * 1000),
      },
    });

    // Refund pRefund via API
    const refundRes = await refundPurchasePost(
      req(
        `/api/events/${ev.id}/purchases/${pRefund.id}/refund`,
        "POST",
        { status: "REFUNDED" },
        { cookies: studio.cookies }
      ),
      { params: Promise.resolve({ eventId: ev.id, purchaseId: pRefund.id }) }
    );
    expect(refundRes.status).toBe(200);

    // 1. Check Event Sales JSON reconciliation
    const salesRes = await eventSalesGet(
      req(`/api/events/${ev.id}/sales`, "GET", undefined, { cookies: studio.cookies }),
      { params: Promise.resolve({ eventId: ev.id }) }
    );
    expect(salesRes.status).toBe(200);
    const salesBody = (await salesRes.json()) as {
      analytics: {
        views: number;
        selfieSearches: number;
        matchRatePct: number;
        conversionPct: number;
        totals: {
          paidCount: number;
          pendingCount: number;
          refundedCount: number;
          grossInt: number;
          platformFeeInt: number;
          netInt: number;
          refundedGrossInt: number;
        };
        revenueByDay: Array<{ grossInt: number; netInt: number }>;
      };
    };

    expect(salesBody.analytics.views).toBe(3);
    expect(salesBody.analytics.selfieSearches).toBe(2);
    expect(salesBody.analytics.matchRatePct).toBe(50);
    expect(salesBody.analytics.conversionPct).toBe(100);
    // Exact totals: p1 (300_000) + p2 (150_000) = 450_000 gross; 45_000 fee; 405_000 net. Refunded excluded!
    expect(salesBody.analytics.totals.paidCount).toBe(2);
    expect(salesBody.analytics.totals.pendingCount).toBe(1);
    expect(salesBody.analytics.totals.refundedCount).toBe(1);
    expect(salesBody.analytics.totals.grossInt).toBe(450_000);
    expect(salesBody.analytics.totals.platformFeeInt).toBe(45_000);
    expect(salesBody.analytics.totals.netInt).toBe(405_000);
    expect(salesBody.analytics.totals.refundedGrossInt).toBe(100_000);

    const chartGrossSum = salesBody.analytics.revenueByDay.reduce(
      (sum, d) => sum + d.grossInt,
      0
    );
    expect(chartGrossSum).toBe(450_000);

    // 2. Check CSV Export reconciliation & formula-injection escaping
    const csvRes = await eventSalesGet(
      req(`/api/events/${ev.id}/sales?format=csv`, "GET", undefined, {
        cookies: studio.cookies,
      }),
      { params: Promise.resolve({ eventId: ev.id }) }
    );
    expect(csvRes.status).toBe(200);
    expect(csvRes.headers.get("content-type")).toContain("text/csv");
    const csvText = await csvRes.text();
    expect(csvText).toContain(p1.reference);
    expect(csvText).toContain("RECONCILED_PAID_TOTAL");
    expect(csvText).toContain(",450000,45000,405000,");
    // Formula cell must be prefixed with apostrophe
    expect(csvText).toContain("'=HYPERLINK");

    // 3. Check Payouts API exact split:
    // Cleared net (p1 = 270_000) - paid payout (100_000) = 170_000 available
    // Pending clearing (p2 = 135_000; pRefund excluded!) = 135_000
    // Paid out all time = 100_000
    const payoutsRes = await payoutsGet(
      req("/api/payouts", "GET", undefined, { cookies: studio.cookies })
    );
    expect(payoutsRes.status).toBe(200);
    const payoutsBody = (await payoutsRes.json()) as {
      summary: {
        availableMinor: number;
        pendingClearingMinor: number;
        paidOutAllTimeMinor: number;
        totalEarnedNetMinor: number;
      };
    };
    expect(payoutsBody.summary.availableMinor).toBe(170_000);
    expect(payoutsBody.summary.pendingClearingMinor).toBe(135_000);
    expect(payoutsBody.summary.paidOutAllTimeMinor).toBe(100_000);
    expect(payoutsBody.summary.totalEarnedNetMinor).toBe(405_000);

    // 4. Check Dashboard metrics reconciliation
    const dash = await getPhotographerDashboardMetrics(studio.userId);
    expect(dash.salesThisWeekMinor).toBe(450_000);
    expect(dash.pendingPayoutMinor).toBe(170_000 + 135_000);
    expect(dash.liveEventsCount).toBe(1);
    expect(dash.events[0]?.salesMinor).toBe(450_000);
    expect(dash.recentActivity.some((a) => a.kind === "expiring_soon")).toBe(true);
    expect(dash.recentActivity.some((a) => a.kind === "purchases_24h")).toBe(true);

    // 5. Check Payout statement CSV
    const stmtRes = await payoutStatementGet(
      req(`/api/payouts/${payout.id}/statement`, "GET", undefined, {
        cookies: studio.cookies,
      }),
      { params: Promise.resolve({ payoutId: payout.id }) }
    );
    expect(stmtRes.status).toBe(200);
    const stmtText = await stmtRes.text();
    expect(stmtText).toContain(payout.reference);
    expect(stmtText).toContain("Net Payout (minor),100000");

    // 6. Access control: another photographer gets 404 on sales & payout statement
    const otherSales = await eventSalesGet(
      req(`/api/events/${ev.id}/sales`, "GET", undefined, { cookies: other.cookies }),
      { params: Promise.resolve({ eventId: ev.id }) }
    );
    expect(otherSales.status).toBe(404);

    const otherStmt = await payoutStatementGet(
      req(`/api/payouts/${payout.id}/statement`, "GET", undefined, {
        cookies: other.cookies,
      }),
      { params: Promise.resolve({ payoutId: payout.id }) }
    );
    expect(otherStmt.status).toBe(404);
  });

  it("handles Requests inbox actions (Approve, Hide photo, Reply), overdue >48h privacy flags, and notifications", async () => {
    const studio = await createPhotographer(
      `p5-req-${generateSecureToken(4)}@example.com`,
      "Inbox Studio"
    );
    createdUserIds.push(studio.userId);

    const other = await createPhotographer(
      `p5-req-other-${generateSecureToken(4)}@example.com`,
      "Other Inbox"
    );
    createdUserIds.push(other.userId);

    const ev = await createLiveEvent(studio.cookies, "Chidi 40th Birthday");
    const photo = await prisma.photo.create({
      data: {
        eventId: ev.id,
        originalKey: `events/${ev.id}/orig/child.jpg`,
        previewKey: `events/${ev.id}/prev/child.jpg`,
        thumbKey: `events/${ev.id}/thumb/child.jpg`,
        originalFilename: "IMG_0999.jpg",
        width: 1000,
        height: 1000,
        status: "READY",
        isHidden: false,
        checksum: `chk-${generateSecureToken(6)}`,
      },
    });

    const gsApproval = await prisma.guestSession.create({
      data: {
        eventId: ev.id,
        sessionTokenHash: sha256Hex(generateSecureToken(16)),
        status: "PENDING_APPROVAL",
        expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
      },
    });
    const approval = await prisma.approvalRequest.create({
      data: {
        eventId: ev.id,
        guestSessionId: gsApproval.id,
        guestLabel: "Guest · Ngozi O.",
        status: "PENDING",
      },
    });

    const approvalIssue = await prisma.reportedIssue.create({
      data: {
        eventId: ev.id,
        guestSessionId: gsApproval.id,
        type: "ACCESS_APPROVAL",
        guestLabel: "Guest · Ngozi O.",
        message: "Requesting access to Chidi 40th Birthday.",
        status: "OPEN",
      },
    });

    // Overdue (>48h) privacy issue linked to photo
    const privacyIssue = await prisma.reportedIssue.create({
      data: {
        eventId: ev.id,
        photoId: photo.id,
        type: "PRIVACY",
        guestLabel: "Guest · anonymous",
        message: "Please hide photo IMG_0999. It shows my child.",
        status: "OPEN",
        createdAt: new Date(Date.now() - 60 * 60 * 60 * 1000),
      },
    });

    // Guest submits a FIND_ME request -> notifies photographer via MessageProvider
    const mockMsg = getMessageProvider() as ConsoleMockMessageProvider;
    mockMsg.clearOutbox();

    const guestCsrf = createCsrfTokenPair().token;
    const findMeRes = await guestRequestPost(
      req(
        `/api/guest/events/${ev.slug}/requests`,
        "POST",
        {
          type: "FIND_ME",
          guestLabel: "0803 ••• 4412",
          message: "I wore a red gele and sat at table 7.",
        },
        {
          cookies: { [CSRF_COOKIE]: guestCsrf },
        }
      ),
      { params: Promise.resolve({ slug: ev.slug }) }
    );
    expect(findMeRes.status).toBe(201);
    const { issueId: findMeId } = (await findMeRes.json()) as { issueId: string };
    expect(
      mockMsg.getOutbox().some((m) => m.channel === "email" && m.purpose === "REQUEST_UPDATE")
    ).toBe(true);

    // Fetch inbox -> verify overdue flag and no selfie fields
    const listRes = await requestsGet(
      req(`/api/requests?eventId=${ev.id}`, "GET", undefined, { cookies: studio.cookies })
    );
    expect(listRes.status).toBe(200);
    const listBody = (await listRes.json()) as {
      requests: Array<Record<string, unknown>>;
    };
    expect(listBody.requests.length).toBe(3);
    const listedPrivacy = listBody.requests.find((r) => r.id === privacyIssue.id);
    expect(listedPrivacy?.isOverduePrivacy).toBe(true);
    expect(JSON.stringify(listBody)).not.toContain("selfie");

    // Cross-photographer ownership check -> 404
    const otherAction = await requestActionPost(
      req(
        `/api/requests/${privacyIssue.id}/action`,
        "POST",
        { action: "HIDE_PHOTO" },
        { cookies: other.cookies }
      ),
      { params: Promise.resolve({ issueId: privacyIssue.id }) }
    );
    expect(otherAction.status).toBe(404);

    // 1. Approve access request
    const approveRes = await requestActionPost(
      req(
        `/api/requests/${approvalIssue.id}/action`,
        "POST",
        { action: "APPROVE" },
        { cookies: studio.cookies }
      ),
      { params: Promise.resolve({ issueId: approvalIssue.id }) }
    );
    expect(approveRes.status).toBe(200);

    const updatedApproval = await prisma.approvalRequest.findUniqueOrThrow({
      where: { id: approval.id },
    });
    const updatedGs = await prisma.guestSession.findUniqueOrThrow({
      where: { id: gsApproval.id },
    });
    expect(updatedApproval.status).toBe("APPROVED");
    expect(updatedGs.status).toBe("APPROVED");

    // 2. Hide photo on privacy issue -> immediately hides Photo
    const hideRes = await requestActionPost(
      req(
        `/api/requests/${privacyIssue.id}/action`,
        "POST",
        { action: "HIDE_PHOTO" },
        { cookies: studio.cookies }
      ),
      { params: Promise.resolve({ issueId: privacyIssue.id }) }
    );
    expect(hideRes.status).toBe(200);

    const hiddenPhoto = await prisma.photo.findUniqueOrThrow({ where: { id: photo.id } });
    expect(hiddenPhoto.isHidden).toBe(true);

    // 3. Reply to Find-me request -> notifies guest via MessageProvider
    const replyRes = await requestActionPost(
      req(
        `/api/requests/${findMeId}/action`,
        "POST",
        { action: "REPLY", replyMessage: "We added 4 photos from table 7 to Highlights!" },
        { cookies: studio.cookies }
      ),
      { params: Promise.resolve({ issueId: findMeId }) }
    );
    expect(replyRes.status).toBe(200);
    expect(
      mockMsg
        .getOutbox()
        .some((m) => m.body.includes("We added 4 photos from table 7 to Highlights!"))
    ).toBe(true);
  });

  it("enforces email-OTP verification and AES-GCM encryption when updating payout bank details", async () => {
    const email = `p5-payout-otp-${generateSecureToken(4)}@example.com`;
    const studio = await createPhotographer(email, "OTP Studio");
    createdUserIds.push(studio.userId);

    const mockMsg = getMessageProvider() as ConsoleMockMessageProvider;
    mockMsg.clearOutbox();

    // Attempt update without OTP -> 400
    const noOtpRes = await updatePayoutMethodPost(
      req(
        "/api/payouts/method/update",
        "POST",
        {
          code: "123456",
          bankName: "GTBank",
          accountNumber: "0123456789",
          accountName: "OTP Studio Ltd",
        },
        { cookies: studio.cookies }
      )
    );
    expect(noOtpRes.status).toBe(400);

    // Request OTP via email
    const reqOtpRes = await requestPayoutOtpPost(
      req("/api/payouts/method/request-otp", "POST", undefined, {
        cookies: studio.cookies,
      })
    );
    expect(reqOtpRes.status).toBe(200);

    const otpMsg = mockMsg
      .getOutbox()
      .find((m) => m.channel === "email" && m.purpose === "OTP" && m.recipient === email);
    expect(otpMsg).toBeDefined();
    const match = otpMsg?.body.match(/\b(\d{6})\b/);
    expect(match?.[1]).toBeDefined();
    const otpCode = match![1]!;

    // Wrong OTP -> 400
    const wrongOtpRes = await updatePayoutMethodPost(
      req(
        "/api/payouts/method/update",
        "POST",
        {
          code: otpCode === "000000" ? "111111" : "000000",
          bankName: "GTBank",
          accountNumber: "0123456789",
          accountName: "OTP Studio Ltd",
        },
        { cookies: studio.cookies }
      )
    );
    expect(wrongOtpRes.status).toBe(400);

    // Correct OTP -> 200 & encrypted storage
    const updateRes = await updatePayoutMethodPost(
      req(
        "/api/payouts/method/update",
        "POST",
        {
          code: otpCode,
          bankName: "GTBank",
          accountNumber: "0123456789",
          accountName: "OTP Studio Ltd",
        },
        { cookies: studio.cookies }
      )
    );
    expect(updateRes.status).toBe(200);
    const updateBody = (await updateRes.json()) as {
      method: { bankName: string; accountMasked: string; verified: boolean };
    };
    expect(updateBody.method.bankName).toBe("GTBank");
    expect(updateBody.method.accountMasked).toBe("••••6789");
    expect(updateBody.method.verified).toBe(false);

    const dbStudio = await prisma.studioProfile.findUniqueOrThrow({
      where: { userId: studio.userId },
    });
    expect(dbStudio.payoutDetailsEncrypted).toBeTruthy();
    expect(dbStudio.payoutDetailsEncrypted).not.toContain("0123456789");
    const decrypted = JSON.parse(decryptField(dbStudio.payoutDetailsEncrypted!)) as {
      accountNumber: string;
    };
    expect(decrypted.accountNumber).toBe("0123456789");

    // Replaying the same OTP fails
    const replayRes = await updatePayoutMethodPost(
      req(
        "/api/payouts/method/update",
        "POST",
        {
          code: otpCode,
          bankName: "Access Bank",
          accountNumber: "9999999999",
          accountName: "Attacker",
        },
        { cookies: studio.cookies }
      )
    );
    expect(replayRes.status).toBe(400);
  });

  it("supports TOTP 2FA setup (with QR data URL), verify, and disable roundtrip", async () => {
    const studio = await createPhotographer(
      `p5-totp-${generateSecureToken(4)}@example.com`,
      "TOTP Studio"
    );
    createdUserIds.push(studio.userId);

    const setupRes = await totpSetupPost(
      req("/api/auth/totp/setup", "POST", undefined, { cookies: studio.cookies })
    );
    expect(setupRes.status).toBe(200);
    const setupBody = (await setupRes.json()) as {
      secret: string;
      otpauthUri: string;
      qrDataUrl: string;
    };
    expect(setupBody.qrDataUrl).toMatch(/^data:image\/png;base64,/);

    const code = generateTotpCode(setupBody.secret);
    const verifyRes = await totpVerifyPost(
      req("/api/auth/totp/verify", "POST", { code }, { cookies: studio.cookies })
    );
    expect(verifyRes.status).toBe(200);

    const disableRes = await totpDisablePost(
      req(
        "/api/auth/totp/disable",
        "POST",
        { password: "PhotographerPass123!", code: generateTotpCode(setupBody.secret) },
        { cookies: studio.cookies }
      )
    );
    expect(disableRes.status).toBe(200);
    const user = await prisma.user.findUniqueOrThrow({ where: { id: studio.userId } });
    expect(user.totpEnabled).toBe(false);
  });
});
