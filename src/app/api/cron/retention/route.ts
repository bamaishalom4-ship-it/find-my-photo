import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { getEnv } from "@/config/env";
import { getSessionFromRequest } from "@/lib/auth";
import { AppError, handleApiError } from "@/lib/errors";
import { reconcilePendingPurchases } from "@/lib/payments";
import { runRetentionSweep } from "@/lib/privacy";

function hasValidCronBearer(request: Request): boolean {
  const auth = request.headers.get("authorization") || "";
  if (!auth.startsWith("Bearer ")) return false;
  const supplied = Buffer.from(auth.slice(7).trim(), "utf8");
  const expected = Buffer.from(getEnv().CRON_SECRET, "utf8");
  if (supplied.length === 0 || supplied.length !== expected.length) return false;
  return crypto.timingSafeEqual(supplied, expected);
}

/**
 * Scheduled maintenance endpoint for retention auto-deletion and pending payment reconciliation.
 * Requires either a valid Bearer CRON_SECRET header or an authenticated ADMIN session.
 */
export async function POST(request: Request) {
  try {
    const isCron = hasValidCronBearer(request);
    if (!isCron) {
      const session = await getSessionFromRequest(request);
      if (!session || session.role !== "ADMIN") {
        throw new AppError(401, "UNAUTHORIZED", "Cron authorization or admin role required.");
      }
    }

    const [retention, reconciliation] = await Promise.all([
      runRetentionSweep(),
      reconcilePendingPurchases(5),
    ]);

    return NextResponse.json({
      ok: true,
      retention,
      reconciliation,
    });
  } catch (error) {
    return handleApiError(error, "POST /api/cron/retention");
  }
}
