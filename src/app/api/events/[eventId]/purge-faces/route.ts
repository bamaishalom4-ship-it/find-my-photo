import { NextResponse } from "next/server";
import { z } from "zod";
import { requireOwnedEvent, requirePhotographer } from "@/lib/auth";
import { assertCsrfProtection } from "@/lib/csrf";
import { AppError, handleApiError } from "@/lib/errors";
import { ensureJobHandlersRegistered } from "@/lib/jobs";
import { getJobQueue } from "@/providers";

const purgeSchema = z.object({
  confirmText: z.string(),
});

export async function POST(
  request: Request,
  context: { params: Promise<{ eventId: string }> }
) {
  try {
    assertCsrfProtection(request);
    const session = await requirePhotographer(request);
    const { eventId } = await context.params;
    const event = await requireOwnedEvent(session.userId, eventId);

    const body = purgeSchema.parse(await request.json());
    if (body.confirmText !== "PURGE") {
      throw new AppError(
        400,
        "PURGE_CONFIRMATION_REQUIRED",
        "Type PURGE exactly to confirm permanent face data deletion."
      );
    }

    ensureJobHandlersRegistered();
    const job = await getJobQueue().enqueue("privacy.purge_event_faces", {
      eventId: event.id,
      actor: `user:${session.userId}`,
    });

    return NextResponse.json(
      {
        ok: true,
        queued: true,
        jobId: job.jobId,
        message: "Face data purge job started. Paid guest downloads remain accessible.",
      },
      { status: 202 }
    );
  } catch (error) {
    return handleApiError(error, "POST /api/events/[eventId]/purge-faces");
  }
}
