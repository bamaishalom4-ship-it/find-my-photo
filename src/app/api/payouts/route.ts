import { NextResponse } from "next/server";
import { getAppConfig } from "@/config/app";
import { getPhotographerPayoutSummary } from "@/lib/analytics";
import { requirePhotographer } from "@/lib/auth";
import { handleApiError } from "@/lib/errors";

export async function GET(request: Request) {
  try {
    const session = await requirePhotographer(request);
    const summary = await getPhotographerPayoutSummary(session.userId);
    const config = getAppConfig();

    return NextResponse.json({
      summary,
      payoutProviderMode: config.openDecisions.payoutProviderMode,
    });
  } catch (error) {
    return handleApiError(error, "GET /api/payouts");
  }
}
