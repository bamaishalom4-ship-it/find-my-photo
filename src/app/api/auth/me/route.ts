import { NextResponse } from "next/server";
import { requirePhotographer } from "@/lib/auth";
import { handleApiError } from "@/lib/errors";

export async function GET(request: Request) {
  try {
    const session = await requirePhotographer(request);
    return NextResponse.json({
      user: {
        id: session.userId,
        email: session.email,
        role: session.role,
        emailVerified: Boolean(session.emailVerifiedAt),
        totpEnabled: session.totpEnabled,
        studioName: session.studioName,
        studioSlug: session.studioSlug,
      },
    });
  } catch (error) {
    return handleApiError(error, "GET /api/auth/me");
  }
}
