import { NextResponse } from "next/server";
import { z } from "zod";
import { getAppConfig } from "@/config/app";
import { t } from "@/i18n";
import { requirePhotographer } from "@/lib/auth";
import { generateUnguessableSlug } from "@/lib/crypto";
import { assertCsrfProtection } from "@/lib/csrf";
import { prisma } from "@/lib/db";
import { AppError, handleApiError } from "@/lib/errors";
import { generateEventPin, prepareEventPin } from "@/lib/pin";

const createEventSchema = z.object({
  title: z.string().trim().min(2, "Enter an event title.").max(140),
  date: z.string().min(4),
  galleryDurationDays: z.coerce.number().int().refine((v) => [30, 90, 180].includes(v), {
    message: "Gallery duration must be 30, 90, or 180 days.",
  }),
  accessMode: z.enum(["PUBLIC", "PIN", "APPROVAL"]),
  pin: z
    .string()
    .regex(/^\d{4,6}$/, "PIN must be 4 to 6 digits.")
    .optional(),
  faceSearchEnabled: z.boolean(),
  faceTermsAccepted: z.boolean().optional().default(false),
  childrenSearchable: z.boolean().optional().default(false),
  allowGallerySelfie: z.boolean().optional().default(false),
  pricePerPhotoMinor: z.coerce.number().int().min(0).max(50_000_000),
  galleryCapMinor: z.coerce.number().int().min(0).max(500_000_000),
  sponsoredMode: z.enum(["NONE", "FREE_HIGHLIGHTS", "FULL_SPONSORED"]),
  sponsoredDownloadCapPerGuest: z.coerce.number().int().min(1).max(1000).nullable().optional(),
});

export async function GET(request: Request) {
  try {
    const session = await requirePhotographer(request);
    const { searchParams } = new URL(request.url);
    const search = searchParams.get("search")?.trim() ?? "";
    const statusParam = searchParams.get("status")?.toUpperCase();

    const validStatuses = new Set(["DRAFT", "PROCESSING", "LIVE", "CLOSED", "ARCHIVED"]);
    const statusFilter =
      statusParam && validStatuses.has(statusParam)
        ? (statusParam as "DRAFT" | "PROCESSING" | "LIVE" | "CLOSED" | "ARCHIVED")
        : undefined;

    const events = await prisma.event.findMany({
      where: {
        ownerId: session.userId,
        ...(search
          ? { title: { contains: search, mode: "insensitive" } }
          : {}),
        ...(statusFilter ? { status: statusFilter } : {}),
      },
      orderBy: { createdAt: "desc" },
      include: {
        _count: {
          select: {
            photos: { where: { status: "READY" } },
            guestSessions: true,
            reportedIssues: { where: { status: "OPEN" } },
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
    });

    return NextResponse.json({
      events: events.map((ev) => ({
        id: ev.id,
        title: ev.title,
        date: ev.date,
        slug: ev.slug,
        accessMode: ev.accessMode,
        faceSearchEnabled: ev.faceSearchEnabled,
        status: ev.status,
        currency: ev.currency,
        photoCount: ev._count.photos,
        guestCount: ev._count.guestSessions,
        openRequestCount: ev._count.reportedIssues,
        salesMinor: ev.purchases.reduce((sum, p) => sum + p.amountInt, 0),
        coverPhotoId: ev.photos[0]?.id ?? null,
        galleryExpiresAt: ev.galleryExpiresAt,
      })),
    });
  } catch (error) {
    return handleApiError(error, "GET /api/events");
  }
}

export async function POST(request: Request) {
  try {
    assertCsrfProtection(request);
    const session = await requirePhotographer(request);
    const body = createEventSchema.parse(await request.json());

    if (body.faceSearchEnabled && !body.faceTermsAccepted) {
      throw new AppError(400, "FACE_TERMS_REQUIRED", t("events.faceTermsRequired"));
    }

    const userWithPlan = await prisma.user.findUnique({
      where: { id: session.userId },
      include: {
        plan: true,
        _count: { select: { events: true } },
      },
    });

    if (
      userWithPlan &&
      userWithPlan._count.events >= userWithPlan.plan.maxEvents
    ) {
      throw new AppError(
        403,
        "PLAN_LIMIT_REACHED",
        `Your current plan allows up to ${userWithPlan.plan.maxEvents} events.`
      );
    }

    const eventDate = new Date(body.date);
    if (Number.isNaN(eventDate.getTime())) {
      throw new AppError(400, "INVALID_DATE", "Please provide a valid event date.");
    }

    const appConfig = getAppConfig();
    const now = new Date();
    const expiresAt = new Date(
      now.getTime() + body.galleryDurationDays * 24 * 60 * 60 * 1000
    );

    let pinHash: string | null = null;
    let pinEncrypted: string | null = null;
    let generatedPin: string | null = null;

    if (body.accessMode === "PIN") {
      generatedPin = body.pin ?? generateEventPin();
      const prepared = prepareEventPin(generatedPin);
      pinHash = prepared.pinHash;
      pinEncrypted = prepared.pinEncrypted;
    }

    const event = await prisma.event.create({
      data: {
        ownerId: session.userId,
        title: body.title,
        date: eventDate,
        slug: generateUnguessableSlug(21),
        accessMode: body.accessMode,
        pinHash,
        pinEncrypted,
        faceSearchEnabled: body.faceSearchEnabled,
        faceTermsAcceptedAt: body.faceSearchEnabled ? now : null,
        childrenSearchable: body.faceSearchEnabled ? body.childrenSearchable : false,
        allowGallerySelfie: body.faceSearchEnabled ? body.allowGallerySelfie : false,
        galleryOpensAt: now,
        galleryExpiresAt: expiresAt,
        currency: appConfig.currency,
        pricePerPhoto: body.pricePerPhotoMinor,
        galleryCap: body.galleryCapMinor,
        platformFeePct: appConfig.pricingDefaults.platformFeePct,
        processingFee: appConfig.pricingDefaults.processingFeeMinor,
        sponsoredMode: body.sponsoredMode,
        sponsoredDownloadCapPerGuest:
          body.sponsoredMode === "FULL_SPONSORED"
            ? (body.sponsoredDownloadCapPerGuest ?? 50)
            : null,
        status: "DRAFT",
      },
    });

    await prisma.auditLog.create({
      data: {
        actor: `user:${session.userId}`,
        action: "EVENT_CREATED",
        entity: "Event",
        entityId: event.id,
        metadata: {
          accessMode: event.accessMode,
          faceSearchEnabled: event.faceSearchEnabled,
          childrenSearchable: event.childrenSearchable,
        },
      },
    });

    return NextResponse.json(
      {
        event: {
          id: event.id,
          title: event.title,
          slug: event.slug,
          status: event.status,
          accessMode: event.accessMode,
          pin: generatedPin,
        },
      },
      { status: 201 }
    );
  } catch (error) {
    return handleApiError(error, "POST /api/events");
  }
}
