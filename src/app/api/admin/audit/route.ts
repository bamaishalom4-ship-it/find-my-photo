import { NextResponse } from "next/server";
import { t } from "@/i18n";
import { requirePhotographer } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { AppError, handleApiError } from "@/lib/errors";

export async function GET(request: Request) {
  try {
    const session = await requirePhotographer(request);
    if (session.role !== "ADMIN") {
      throw new AppError(403, "ADMIN_REQUIRED", t("common.forbidden"));
    }

    const { searchParams } = new URL(request.url);
    const limit = Math.min(200, Math.max(1, Number(searchParams.get("limit") || 50) || 50));

    const logs = await prisma.auditLog.findMany({
      orderBy: { createdAt: "desc" },
      take: limit,
    });

    return NextResponse.json({ logs });
  } catch (error) {
    return handleApiError(error, "GET /api/admin/audit");
  }
}
