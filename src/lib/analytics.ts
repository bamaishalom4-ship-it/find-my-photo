import { prisma } from "@/lib/db";

export const PRIVACY_OVERDUE_MS = 48 * 60 * 60 * 1000;
export const PAYOUT_CLEARING_MS = 48 * 60 * 60 * 1000;

const DAY_LABELS = ["S", "M", "T", "W", "T", "F", "S"] as const;

export function getNextMonday(from: Date = new Date()): Date {
  const next = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), from.getUTCDate()));
  const day = next.getUTCDay(); // 0=Sun, 1=Mon
  const daysUntilMonday = day === 1 ? 7 : (8 - day) % 7;
  next.setUTCDate(next.getUTCDate() + daysUntilMonday);
  return next;
}

export function escapeCsvCell(value: string | number | boolean | null | undefined): string {
  const raw = value === null || value === undefined ? "" : String(value);
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  if (/[",\r\n]/.test(safe)) {
    return `"${safe.replaceAll('"', '""')}"`;
  }
  return safe;
}

export function toCsvLine(cells: Array<string | number | boolean | null | undefined>): string {
  return cells.map(escapeCsvCell).join(",");
}

export interface RevenueDayBucket {
  date: string; // YYYY-MM-DD (UTC)
  dayLabel: string;
  grossInt: number;
  netInt: number;
  count: number;
}

export interface EventPurchaseRow {
  id: string;
  reference: string;
  guestLabel: string;
  itemsSummary: string;
  itemCount: number;
  isWholeGallery: boolean;
  amountInt: number;
  platformFeeInt: number;
  processingFeeInt: number;
  netInt: number;
  totalChargedInt: number;
  currency: string;
  status: "PENDING" | "PAID" | "FAILED" | "REFUNDED" | "DISPUTED";
  payerType: "SELF" | "THIRD_PARTY" | "HOST_SPONSORED";
  createdAt: string;
  paidAt: string | null;
  refundedAt: string | null;
}

export interface EventSalesAnalytics {
  eventId: string;
  eventTitle: string;
  currency: string;
  views: number;
  selfieSearches: number;
  matchedSessions: number;
  convertingSessions: number;
  matchRatePct: number | null;
  conversionPct: number | null;
  revenueByDay: RevenueDayBucket[];
  totals: {
    paidCount: number;
    pendingCount: number;
    refundedCount: number;
    disputedCount: number;
    failedCount: number;
    grossInt: number;
    platformFeeInt: number;
    processingFeeInt: number;
    netInt: number;
    refundedGrossInt: number;
    refundedNetInt: number;
  };
  purchases: EventPurchaseRow[];
}

export async function getEventSalesAnalytics(
  eventId: string,
  now: Date = new Date()
): Promise<EventSalesAnalytics> {
  const [event, views, selfieSearches, matchedSessionRows, purchases] = await Promise.all([
    prisma.event.findUniqueOrThrow({
      where: { id: eventId },
      select: { id: true, title: true, currency: true },
    }),
    prisma.guestSession.count({
      where: { eventId, deletedAt: null },
    }),
    prisma.guestSession.count({
      where: { eventId, deletedAt: null, lastSearchedAt: { not: null } },
    }),
    prisma.matchResult.findMany({
      where: {
        guestSession: { eventId, deletedAt: null, lastSearchedAt: { not: null } },
        state: { not: "REJECTED" },
      },
      select: { guestSessionId: true },
      distinct: ["guestSessionId"],
    }),
    prisma.purchase.findMany({
      where: { eventId },
      orderBy: { createdAt: "desc" },
      include: {
        items: {
          select: { isWholeGallery: true, photoId: true },
        },
      },
    }),
  ]);

  const paidSessionIds = new Set<string>();
  const totals = {
    paidCount: 0,
    pendingCount: 0,
    refundedCount: 0,
    disputedCount: 0,
    failedCount: 0,
    grossInt: 0,
    platformFeeInt: 0,
    processingFeeInt: 0,
    netInt: 0,
    refundedGrossInt: 0,
    refundedNetInt: 0,
  };

  // Build 7-day UTC bucket window ending today
  const buckets = new Map<string, RevenueDayBucket>();
  const todayUtc = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  for (let offset = 6; offset >= 0; offset--) {
    const d = new Date(todayUtc.getTime() - offset * 24 * 60 * 60 * 1000);
    const key = d.toISOString().slice(0, 10);
    buckets.set(key, {
      date: key,
      dayLabel: DAY_LABELS[d.getUTCDay()] ?? "?",
      grossInt: 0,
      netInt: 0,
      count: 0,
    });
  }

  const purchaseRows: EventPurchaseRow[] = [];

  for (const p of purchases) {
    if (p.status === "PAID") {
      totals.paidCount += 1;
      totals.grossInt += p.amountInt;
      totals.platformFeeInt += p.platformFeeInt;
      totals.processingFeeInt += p.feeInt;
      totals.netInt += p.netInt;
      paidSessionIds.add(p.guestSessionId);

      const paidDateKey = (p.paidAt ?? p.createdAt).toISOString().slice(0, 10);
      const bucket = buckets.get(paidDateKey);
      if (bucket) {
        bucket.grossInt += p.amountInt;
        bucket.netInt += p.netInt;
        bucket.count += 1;
      }
    } else if (p.status === "PENDING") {
      totals.pendingCount += 1;
    } else if (p.status === "REFUNDED") {
      totals.refundedCount += 1;
      totals.refundedGrossInt += p.amountInt;
      totals.refundedNetInt += p.netInt;
    } else if (p.status === "DISPUTED") {
      totals.disputedCount += 1;
    } else if (p.status === "FAILED") {
      totals.failedCount += 1;
    }

    const isWholeGallery = p.items.some((item) => item.isWholeGallery);
    const itemCount = p.items.length;
    const itemsSummary = isWholeGallery
      ? `Full gallery (${itemCount})`
      : `${itemCount} ${itemCount === 1 ? "photo" : "photos"}`;

    const guestLabel =
      p.payerType === "THIRD_PARTY"
        ? p.payerLabel
          ? `Third-party (${p.payerLabel})`
          : "Third-party payer"
        : p.payerType === "HOST_SPONSORED"
          ? "Host sponsored"
          : p.payerLabel
            ? p.payerLabel
            : `Guest · ${p.guestSessionId.slice(0, 6)}`;

    purchaseRows.push({
      id: p.id,
      reference: p.reference,
      guestLabel,
      itemsSummary,
      itemCount,
      isWholeGallery,
      amountInt: p.amountInt,
      platformFeeInt: p.platformFeeInt,
      processingFeeInt: p.feeInt,
      netInt: p.netInt,
      totalChargedInt: p.totalChargedInt,
      currency: p.currency,
      status: p.status,
      payerType: p.payerType,
      createdAt: p.createdAt.toISOString(),
      paidAt: p.paidAt ? p.paidAt.toISOString() : null,
      refundedAt: p.refundedAt ? p.refundedAt.toISOString() : null,
    });
  }

  const matchedSessions = matchedSessionRows.length;
  const convertingSessions = paidSessionIds.size;
  const matchRatePct =
    selfieSearches > 0 ? Math.min(100, Math.round((matchedSessions / selfieSearches) * 100)) : null;
  const conversionPct =
    selfieSearches > 0
      ? Math.min(100, Math.round((convertingSessions / selfieSearches) * 100))
      : null;

  return {
    eventId: event.id,
    eventTitle: event.title,
    currency: event.currency,
    views,
    selfieSearches,
    matchedSessions,
    convertingSessions,
    matchRatePct,
    conversionPct,
    revenueByDay: Array.from(buckets.values()),
    totals,
    purchases: purchaseRows,
  };
}

export function formatEventSalesCsv(analytics: EventSalesAnalytics): string {
  const header = toCsvLine([
    "Reference",
    "Date (UTC)",
    "Paid At (UTC)",
    "Guest",
    "Payer Type",
    "Items",
    "Currency",
    "Gross (minor)",
    "Platform Fee (minor)",
    "Net (minor)",
    "Processing Fee (minor)",
    "Total Charged (minor)",
    "Status",
  ]);

  const rows = analytics.purchases.map((p) =>
    toCsvLine([
      p.reference,
      p.createdAt,
      p.paidAt ?? "",
      p.guestLabel,
      p.payerType,
      p.itemsSummary,
      p.currency,
      p.amountInt,
      p.platformFeeInt,
      p.netInt,
      p.processingFeeInt,
      p.totalChargedInt,
      p.status,
    ])
  );

  const summary = toCsvLine([
    "RECONCILED_PAID_TOTAL",
    "",
    "",
    `${analytics.totals.paidCount} paid (${analytics.totals.refundedCount} refunded excluded)`,
    "",
    "",
    analytics.currency,
    analytics.totals.grossInt,
    analytics.totals.platformFeeInt,
    analytics.totals.netInt,
    analytics.totals.processingFeeInt,
    analytics.totals.grossInt + analytics.totals.processingFeeInt,
    "PAID",
  ]);

  return [header, ...rows, summary].join("\r\n") + "\r\n";
}

export interface PayoutSummary {
  currency: string;
  availableMinor: number;
  pendingClearingMinor: number;
  paidOutAllTimeMinor: number;
  processingMinor: number;
  totalEarnedNetMinor: number;
  nextPayoutDate: string;
  method: {
    bankName: string | null;
    accountMasked: string | null;
    accountName: string | null;
    verified: boolean;
  };
  payouts: Array<{
    id: string;
    reference: string;
    periodStart: string;
    periodEnd: string;
    grossInt: number;
    platformFeeInt: number;
    netInt: number;
    currency: string;
    status: "PENDING" | "PROCESSING" | "PAID" | "FAILED";
    createdAt: string;
    paidAt: string | null;
  }>;
}

export async function getPhotographerPayoutSummary(
  ownerId: string,
  now: Date = new Date()
): Promise<PayoutSummary> {
  const clearingCutoff = new Date(now.getTime() - PAYOUT_CLEARING_MS);

  const [paidPurchases, payouts, studio] = await Promise.all([
    prisma.purchase.findMany({
      where: {
        event: { ownerId },
        status: "PAID",
      },
      select: {
        netInt: true,
        paidAt: true,
        createdAt: true,
        currency: true,
      },
    }),
    prisma.payout.findMany({
      where: { ownerId },
      orderBy: { createdAt: "desc" },
      take: 50,
    }),
    prisma.studioProfile.findUnique({
      where: { userId: ownerId },
      select: {
        payoutBankName: true,
        payoutAccountMasked: true,
        payoutAccountName: true,
        payoutVerified: true,
      },
    }),
  ]);

  let clearedNetMinor = 0;
  let pendingClearingMinor = 0;
  for (const p of paidPurchases) {
    const settledAt = p.paidAt ?? p.createdAt;
    if (settledAt <= clearingCutoff) {
      clearedNetMinor += p.netInt;
    } else {
      pendingClearingMinor += p.netInt;
    }
  }

  let paidOutAllTimeMinor = 0;
  let processingMinor = 0;
  for (const payout of payouts) {
    if (payout.status === "PAID") {
      paidOutAllTimeMinor += payout.netInt;
    } else if (payout.status === "PROCESSING") {
      processingMinor += payout.netInt;
    }
  }

  const availableMinor = Math.max(
    0,
    clearedNetMinor - paidOutAllTimeMinor - processingMinor
  );
  const currency = paidPurchases[0]?.currency ?? payouts[0]?.currency ?? "NGN";

  return {
    currency,
    availableMinor,
    pendingClearingMinor,
    paidOutAllTimeMinor,
    processingMinor,
    totalEarnedNetMinor: clearedNetMinor + pendingClearingMinor,
    nextPayoutDate: getNextMonday(now).toISOString(),
    method: {
      bankName: studio?.payoutBankName ?? null,
      accountMasked: studio?.payoutAccountMasked ?? null,
      accountName: studio?.payoutAccountName ?? null,
      verified: studio?.payoutVerified ?? false,
    },
    payouts: payouts.map((p) => ({
      id: p.id,
      reference: p.reference,
      periodStart: p.periodStart.toISOString(),
      periodEnd: p.periodEnd.toISOString(),
      grossInt: p.grossInt,
      platformFeeInt: p.platformFeeInt,
      netInt: p.netInt,
      currency: p.currency,
      status: p.status,
      createdAt: p.createdAt.toISOString(),
      paidAt: p.paidAt ? p.paidAt.toISOString() : null,
    })),
  };
}

export interface DashboardActivityItem {
  id: string;
  kind: "purchases_24h" | "privacy_request" | "expiring_soon" | "audit";
  title: string;
  subtitle: string;
  eventId?: string;
  actionHref?: string;
  actionLabel?: string;
  extendableEventId?: string;
}

export interface PhotographerDashboardMetrics {
  salesThisWeekMinor: number;
  salesLastWeekMinor: number;
  weekDeltaLabel: string;
  liveEventsCount: number;
  draftEventsCount: number;
  totalEventsCount: number;
  pendingPayoutMinor: number;
  nextPayoutDateLabel: string;
  openRequestsCount: number;
  overduePrivacyCount: number;
  hasEvent: boolean;
  hasUploadedPhotos: boolean;
  hasLiveEvent: boolean;
  events: Array<{
    id: string;
    title: string;
    dateLabel: string;
    status: "DRAFT" | "PROCESSING" | "LIVE" | "CLOSED" | "ARCHIVED";
    photoCount: number;
    guestCount: number;
    salesMinor: number;
    currency: string;
    coverPhotoId: string | null;
  }>;
  recentActivity: DashboardActivityItem[];
}

export async function getPhotographerDashboardMetrics(
  ownerId: string,
  now: Date = new Date()
): Promise<PhotographerDashboardMetrics> {
  const sevenDaysAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
  const fourteenDaysAgo = new Date(now.getTime() - 14 * 24 * 60 * 60 * 1000);
  const twentyFourHoursAgo = new Date(now.getTime() - 24 * 60 * 60 * 1000);
  const fourteenDaysAhead = new Date(now.getTime() + 14 * 24 * 60 * 60 * 1000);
  const overdueCutoff = new Date(now.getTime() - PRIVACY_OVERDUE_MS);

  const [
    allEvents,
    purchasesThisWeek,
    purchasesLastWeek,
    payoutSummary,
    openRequestsCount,
    overduePrivacyCount,
    recentPaidPurchases,
    openPrivacyIssues,
    recentAudits,
  ] = await Promise.all([
    prisma.event.findMany({
      where: { ownerId },
      orderBy: { createdAt: "desc" },
      include: {
        _count: {
          select: {
            photos: { where: { status: "READY" } },
            guestSessions: { where: { deletedAt: null } },
          },
        },
        photos: {
          where: { status: "READY", isHidden: false },
          orderBy: [{ isHighlight: "desc" }, { createdAt: "asc" }],
          take: 1,
          select: { id: true },
        },
        purchases: {
          where: { status: "PAID" },
          select: { amountInt: true },
        },
      },
    }),
    prisma.purchase.aggregate({
      where: {
        event: { ownerId },
        status: "PAID",
        paidAt: { gte: sevenDaysAgo },
      },
      _sum: { amountInt: true },
    }),
    prisma.purchase.aggregate({
      where: {
        event: { ownerId },
        status: "PAID",
        paidAt: { gte: fourteenDaysAgo, lt: sevenDaysAgo },
      },
      _sum: { amountInt: true },
    }),
    getPhotographerPayoutSummary(ownerId, now),
    prisma.reportedIssue.count({
      where: { event: { ownerId }, status: "OPEN" },
    }),
    prisma.reportedIssue.count({
      where: {
        event: { ownerId },
        type: "PRIVACY",
        status: "OPEN",
        createdAt: { lt: overdueCutoff },
      },
    }),
    prisma.purchase.findMany({
      where: {
        event: { ownerId },
        status: "PAID",
        paidAt: { gte: twentyFourHoursAgo },
      },
      select: {
        eventId: true,
        event: { select: { title: true } },
      },
    }),
    prisma.reportedIssue.findMany({
      where: {
        event: { ownerId },
        type: "PRIVACY",
        status: "OPEN",
      },
      orderBy: { createdAt: "asc" },
      take: 2,
      include: { event: { select: { title: true } } },
    }),
    prisma.auditLog.findMany({
      where: { actor: `user:${ownerId}` },
      orderBy: { createdAt: "desc" },
      take: 4,
    }),
  ]);

  const salesThisWeekMinor = purchasesThisWeek._sum.amountInt ?? 0;
  const salesLastWeekMinor = purchasesLastWeek._sum.amountInt ?? 0;
  const weekDeltaLabel =
    salesLastWeekMinor > 0
      ? `${salesThisWeekMinor >= salesLastWeekMinor ? "+" : ""}${Math.round(
          ((salesThisWeekMinor - salesLastWeekMinor) / salesLastWeekMinor) * 100
        )}% vs last week`
      : salesThisWeekMinor > 0
        ? "First sales this week"
        : "No sales yet this week";

  const liveEventsCount = allEvents.filter((e) => e.status === "LIVE").length;
  const draftEventsCount = allEvents.filter((e) => e.status === "DRAFT").length;

  const recentActivity: DashboardActivityItem[] = [];

  // 1. 24h purchase counts grouped by event
  const purchaseByEvent = new Map<string, { title: string; count: number }>();
  for (const p of recentPaidPurchases) {
    const existing = purchaseByEvent.get(p.eventId);
    if (existing) {
      existing.count += 1;
    } else {
      purchaseByEvent.set(p.eventId, { title: p.event.title, count: 1 });
    }
  }
  for (const [eventId, info] of purchaseByEvent) {
    recentActivity.push({
      id: `purchases-24h-${eventId}`,
      kind: "purchases_24h",
      title: `${info.count} new ${info.count === 1 ? "purchase" : "purchases"}`,
      subtitle: `${info.title} · last 24 hours`,
      eventId,
      actionHref: `/dashboard/events/${eventId}?tab=sales`,
      actionLabel: "View",
    });
  }

  // 2. Open privacy requests
  for (const issue of openPrivacyIssues) {
    const isOverdue = issue.createdAt < overdueCutoff;
    recentActivity.push({
      id: `privacy-${issue.id}`,
      kind: "privacy_request",
      title: isOverdue ? "Privacy request (overdue >48h)" : "Privacy request",
      subtitle: `${issue.event.title} · ${issue.message.slice(0, 60)}`,
      eventId: issue.eventId,
      actionHref: "/dashboard/requests",
      actionLabel: "Review",
    });
  }

  // 3. Galleries expiring within 14 days
  for (const ev of allEvents) {
    if (
      ev.status === "LIVE" &&
      ev.galleryExpiresAt <= fourteenDaysAhead &&
      ev.galleryExpiresAt >= now
    ) {
      const daysLeft = Math.max(
        1,
        Math.ceil((ev.galleryExpiresAt.getTime() - now.getTime()) / (24 * 60 * 60 * 1000))
      );
      recentActivity.push({
        id: `expiring-${ev.id}`,
        kind: "expiring_soon",
        title: "Gallery expiring soon",
        subtitle: `${ev.title} · ${daysLeft} ${daysLeft === 1 ? "day" : "days"} left`,
        eventId: ev.id,
        extendableEventId: ev.id,
      });
    }
  }

  // 4. Fill remaining slots with recent audit events
  for (const a of recentAudits) {
    if (recentActivity.length >= 6) break;
    recentActivity.push({
      id: `audit-${a.id}`,
      kind: "audit",
      title: a.action
        .replaceAll("_", " ")
        .toLowerCase()
        .replace(/^\w/, (c) => c.toUpperCase()),
      subtitle: `${a.entity} · ${a.createdAt.toLocaleDateString("en-GB", {
        day: "numeric",
        month: "short",
        hour: "2-digit",
        minute: "2-digit",
      })}`,
    });
  }

  const nextMonday = new Date(payoutSummary.nextPayoutDate);
  const nextPayoutDateLabel = `Next payout Mon ${nextMonday.toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  })}`;

  return {
    salesThisWeekMinor,
    salesLastWeekMinor,
    weekDeltaLabel,
    liveEventsCount,
    draftEventsCount,
    totalEventsCount: allEvents.length,
    pendingPayoutMinor: payoutSummary.availableMinor + payoutSummary.pendingClearingMinor,
    nextPayoutDateLabel,
    openRequestsCount,
    overduePrivacyCount,
    hasEvent: allEvents.length > 0,
    hasUploadedPhotos: allEvents.some((e) => e._count.photos > 0),
    hasLiveEvent: liveEventsCount > 0,
    events: allEvents.slice(0, 8).map((ev) => ({
      id: ev.id,
      title: ev.title,
      dateLabel: ev.date.toLocaleDateString("en-GB", {
        day: "numeric",
        month: "short",
        year: "numeric",
      }),
      status: ev.status,
      photoCount: ev._count.photos,
      guestCount: ev._count.guestSessions,
      salesMinor: ev.purchases.reduce((sum, p) => sum + p.amountInt, 0),
      currency: ev.currency,
      coverPhotoId: ev.photos[0]?.id ?? null,
    })),
    recentActivity: recentActivity.slice(0, 6),
  };
}
