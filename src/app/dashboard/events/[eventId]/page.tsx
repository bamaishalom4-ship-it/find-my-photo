import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import { EventDetailClient } from "@/components/photographer/EventDetailClient";
import { getServerSession } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { decryptEventPin } from "@/lib/pin";
import {
  buildEventUrl,
  buildEventWhatsAppShareUrl,
  buildWhatsAppEventMessage,
} from "@/lib/share";

export const dynamic = "force-dynamic";

export default async function EventDetailPage({
  params,
}: {
  params: Promise<{ eventId: string }>;
}) {
  const session = await getServerSession();
  if (!session) redirect("/login");

  const { eventId } = await params;

  const event = await prisma.event.findFirst({
    where: { id: eventId, ownerId: session.userId },
  });

  if (!event) {
    notFound();
  }

  const [readyCount, pendingCount, failedCount, facesIndexedCount, openRequestCount] =
    await Promise.all([
      prisma.photo.count({ where: { eventId: event.id, status: "READY" } }),
      prisma.photo.count({
        where: { eventId: event.id, status: { in: ["PENDING", "PROCESSING"] } },
      }),
      prisma.photo.count({ where: { eventId: event.id, status: "FAILED" } }),
      prisma.photo.count({
        where: { eventId: event.id, status: "READY", facesIndexed: true },
      }),
      prisma.reportedIssue.count({
        where: { eventId: event.id, status: "OPEN" },
      }),
    ]);

  const pin = event.accessMode === "PIN" ? decryptEventPin(event.pinEncrypted) : null;
  const eventUrl = buildEventUrl(event.slug);

  return (
    <Suspense fallback={<div className="text-sm text-mute">Loading event…</div>}>
      <EventDetailClient
        event={{
          id: event.id,
          title: event.title,
          dateLabel: event.date.toLocaleDateString("en-GB", {
            day: "numeric",
            month: "short",
            year: "numeric",
          }),
          status: event.status,
          accessMode: event.accessMode,
          faceSearchEnabled: event.faceSearchEnabled,
          pin,
          eventUrl,
          whatsappMessage: buildWhatsAppEventMessage({
            title: event.title,
            url: eventUrl,
            pin,
          }),
          whatsappUrl: buildEventWhatsAppShareUrl({
            title: event.title,
            url: eventUrl,
            pin,
          }),
          openRequestCount,
          stats: {
            uploaded: readyCount + pendingCount,
            processed: readyCount,
            facesIndexed: facesIndexedCount,
            failed: failedCount,
            pending: pendingCount,
          },
        }}
      />
    </Suspense>
  );
}
