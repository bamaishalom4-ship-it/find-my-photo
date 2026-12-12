import { redirect } from "next/navigation";
import { StudioSettingsClient } from "@/components/photographer/StudioSettingsClient";
import { getServerSession } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { getMessageProvider } from "@/providers";

export const dynamic = "force-dynamic";

export default async function SettingsPage() {
  const session = await getServerSession();
  if (!session) redirect("/login");

  const user = await prisma.user.findUnique({
    where: { id: session.userId },
    include: {
      studioProfile: true,
      plan: true,
      _count: { select: { events: true } },
    },
  });

  if (!user) redirect("/login");

  return (
    <StudioSettingsClient
      initialStudio={{
        displayName: user.studioProfile?.displayName ?? "My Studio",
        slug: user.studioProfile?.slug ?? "",
        bio: user.studioProfile?.bio ?? "",
        publicProfileEnabled: user.studioProfile?.publicProfileEnabled ?? false,
      }}
      email={user.email}
      emailVerified={Boolean(user.emailVerifiedAt)}
      totpEnabled={user.totpEnabled}
      messageProviderName={getMessageProvider().name}
      plan={{
        name: user.plan.name,
        maxEvents: user.plan.maxEvents,
        eventsUsed: user._count.events,
      }}
    />
  );
}
