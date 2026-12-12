import { redirect } from "next/navigation";
import { EventsListClient } from "@/components/photographer/EventsListClient";
import { getServerSession } from "@/lib/auth";
import { prisma } from "@/lib/db";

export const dynamic = "force-dynamic";

export default async function EventsListPage() {
  const session = await getServerSession();
  if (!session) {
    redirect("/login");
  }

  const events = await prisma.event.findMany({
    where: { ownerId: session.userId },
    orderBy: { createdAt: "desc" },
    include: {
      _count: {
        select: { photos: { where: { status: "READY" } } },
      },
      photos: {
        where: { status: "READY", isHidden: false },
        orderBy: [{ isHighlight: "desc" }, { createdAt: "asc" }],
        take: 1,
        select: { id: true },
      },
      purchases: {
        where: { status: "PAID" },
        select: { amountInt: true },
      },
    },
  });

  return (
    <EventsListClient
      events={events.map((ev) => ({
        id: ev.id,
        title: ev.title,
        dateIso: ev.date.toISOString(),
        accessMode: ev.accessMode,
        faceSearchEnabled: ev.faceSearchEnabled,
        photoCount: ev._count.photos,
        status: ev.status,
        currency: ev.currency,
        salesMinor: ev.purchases.reduce((sum, p) => sum + p.amountInt, 0),
        coverPhotoId: ev.photos[0]?.id ?? null,
      }))}
    />
  );
}
