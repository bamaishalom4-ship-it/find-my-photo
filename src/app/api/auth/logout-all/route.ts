import { NextResponse } from "next/server";
import {
  clearSessionCookies,
  requirePhotographer,
  revokeAllUserSessions,
} from "@/lib/auth";
import { assertCsrfProtection } from "@/lib/csrf";
import { prisma } from "@/lib/db";
import { handleApiError } from "@/lib/errors";

export async function POST(request: Request) {
  try {
    assertCsrfProtection(request);
    const session = await requirePhotographer(request);
    const revokedCount = await revokeAllUserSessions(session.userId);

    await prisma.auditLog.create({
      data: {
        actor: `user:${session.userId}`,
        action: "PHOTOGRAPHER_LOGGED_OUT_ALL_DEVICES",
        entity: "User",
        entityId: session.userId,
        metadata: { revokedCount },
      },
    });

    const response = NextResponse.json({ ok: true, revokedCount });
    clearSessionCookies(response);
    return response;
  } catch (error) {
    return handleApiError(error, "POST /api/auth/logout-all");
  }
}
