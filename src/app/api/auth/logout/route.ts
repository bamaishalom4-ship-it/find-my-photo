import { NextResponse } from "next/server";
import { clearSessionCookies, getSessionFromRequest } from "@/lib/auth";
import { assertCsrfProtection } from "@/lib/csrf";
import { prisma } from "@/lib/db";
import { handleApiError } from "@/lib/errors";

export async function POST(request: Request) {
  try {
    assertCsrfProtection(request);
    const session = await getSessionFromRequest(request);
    if (session) {
      await prisma.photographerSession.update({
        where: { id: session.sessionId },
        data: { revokedAt: new Date() },
      });
    }
    const response = NextResponse.json({ ok: true });
    clearSessionCookies(response);
    return response;
  } catch (error) {
    return handleApiError(error, "POST /api/auth/logout");
  }
}
