import { NextResponse } from "next/server";
import { z } from "zod";
import { requirePhotographer } from "@/lib/auth";
import { assertCsrfProtection } from "@/lib/csrf";
import { prisma } from "@/lib/db";
import { AppError, handleApiError } from "@/lib/errors";

const updateStudioSchema = z.object({
  displayName: z.string().trim().min(2).max(100),
  slug: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9-]+$/, "Slug can only contain lowercase letters, numbers, and hyphens.")
    .min(3)
    .max(50),
  bio: z.string().trim().max(300).optional().default(""),
  publicProfileEnabled: z.boolean(),
});

export async function GET(request: Request) {
  try {
    const session = await requirePhotographer(request);
    const profile = await prisma.studioProfile.findUnique({
      where: { userId: session.userId },
      select: {
        id: true,
        displayName: true,
        slug: true,
        bio: true,
        publicProfileEnabled: true,
        payoutBankName: true,
        payoutAccountMasked: true,
        payoutAccountName: true,
        payoutVerified: true,
      },
    });
    return NextResponse.json({ studio: profile });
  } catch (error) {
    return handleApiError(error, "GET /api/studio");
  }
}

export async function PATCH(request: Request) {
  try {
    assertCsrfProtection(request);
    const session = await requirePhotographer(request);
    const body = updateStudioSchema.parse(await request.json());

    const slugTaken = await prisma.studioProfile.findFirst({
      where: { slug: body.slug, userId: { not: session.userId } },
      select: { id: true },
    });
    if (slugTaken) {
      throw new AppError(409, "SLUG_TAKEN", "That studio URL slug is already in use.");
    }

    const updated = await prisma.studioProfile.upsert({
      where: { userId: session.userId },
      update: {
        displayName: body.displayName,
        slug: body.slug,
        bio: body.bio || null,
        publicProfileEnabled: body.publicProfileEnabled,
      },
      create: {
        userId: session.userId,
        displayName: body.displayName,
        slug: body.slug,
        bio: body.bio || null,
        publicProfileEnabled: body.publicProfileEnabled,
      },
      select: {
        id: true,
        displayName: true,
        slug: true,
        bio: true,
        publicProfileEnabled: true,
      },
    });

    await prisma.auditLog.create({
      data: {
        actor: `user:${session.userId}`,
        action: "STUDIO_PROFILE_UPDATED",
        entity: "StudioProfile",
        entityId: updated.id,
      },
    });

    return NextResponse.json({ studio: updated });
  } catch (error) {
    return handleApiError(error, "PATCH /api/studio");
  }
}
