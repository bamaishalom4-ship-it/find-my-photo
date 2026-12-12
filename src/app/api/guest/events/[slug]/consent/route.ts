import { NextResponse } from "next/server";
import { z } from "zod";
import { getAppConfig } from "@/config/app";
import { t } from "@/i18n";
import { assertCsrfProtection } from "@/lib/csrf";
import { prisma } from "@/lib/db";
import { AppError, handleApiError } from "@/lib/errors";
import {
  evaluateEventAvailability,
  requireAuthorizedGuestSession,
} from "@/lib/guest-auth";

const consentSchema = z.object({
  accepted: z.literal(true, {
    error: "You must tick the consent box before continuing.",
  }),
  isGuardianConsent: z.boolean().optional().default(false),
  purpose: z.string().trim().max(200).optional(),
});

export async function POST(
  request: Request,
  context: { params: Promise<{ slug: string }> }
) {
  try {
    assertCsrfProtection(request);
    const { slug } = await context.params;
    const event = await prisma.event.findUnique({ where: { slug } });
    if (!event) {
      throw new AppError(404, "EVENT_NOT_FOUND", "Event not found.");
    }
    if (evaluateEventAvailability(event) !== "READY") {
      throw new AppError(403, "EVENT_UNAVAILABLE", "This event gallery is not open.");
    }

    const guestSession = await requireAuthorizedGuestSession(request, event.id);
    const body = consentSchema.parse(await request.json());

    if (body.isGuardianConsent && !event.childrenSearchable) {
      throw new AppError(
        403,
        "CHILDREN_NOT_SEARCHABLE",
        "Searching for children's photos by face is turned off for this event."
      );
    }

    const existingCount = await prisma.consentRecord.count({
      where: { eventId: event.id, guestSessionId: guestSession.id },
    });

    // Primary guest + up to 3 additional family members = max 4 consent records per session
    if (existingCount >= 4) {
      throw new AppError(
        400,
        "MAX_ADDITIONAL_FACES_REACHED",
        "You can search for yourself plus up to 3 family members per session."
      );
    }

    const record = await prisma.consentRecord.create({
      data: {
        eventId: event.id,
        guestSessionId: guestSession.id,
        policyVersion: getAppConfig().privacyPolicyVersion,
        purpose: body.purpose ?? t("privacy.faceSearchPurpose"),
        isGuardianConsent: body.isGuardianConsent,
      },
    });

    await prisma.auditLog.create({
      data: {
        actor: `guest:${guestSession.id}`,
        action: "GUEST_CONSENT_RECORDED",
        entity: "ConsentRecord",
        entityId: record.id,
        metadata: {
          eventId: event.id,
          policyVersion: record.policyVersion,
          isGuardianConsent: record.isGuardianConsent,
        },
      },
    });

    return NextResponse.json(
      {
        ok: true,
        consentId: record.id,
        policyVersion: record.policyVersion,
      },
      { status: 201 }
    );
  } catch (error) {
    return handleApiError(error, "POST /api/guest/events/[slug]/consent");
  }
}
