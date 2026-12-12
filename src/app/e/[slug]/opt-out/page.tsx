import { notFound } from "next/navigation";
import { GuestOptOutClient } from "@/components/guest/GuestOptOutClient";
import { getAppConfig } from "@/config/app";
import { prisma } from "@/lib/db";
import { getFaceProvider } from "@/providers";

export const dynamic = "force-dynamic";

export default async function EventOptOutPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const event = await prisma.event.findUnique({
    where: { slug },
    include: {
      owner: { select: { studioProfile: { select: { displayName: true } } } },
    },
  });

  if (!event) notFound();

  const config = getAppConfig();
  return (
    <GuestOptOutClient
      slug={event.slug}
      eventTitle={event.title}
      studioName={event.owner.studioProfile?.displayName ?? config.appName}
      retentionDays={config.retention.eventFaceDays}
      isMockFaceProvider={getFaceProvider().name === "mock"}
    />
  );
}
