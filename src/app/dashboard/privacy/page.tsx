import { redirect } from "next/navigation";
import { PrivacyPurgeCard } from "@/components/photographer/PrivacyPurgeCard";
import { getAppConfig } from "@/config/app";
import { getServerSession } from "@/lib/auth";
import { prisma } from "@/lib/db";

export const dynamic = "force-dynamic";

export default async function PrivacyPage() {
  const session = await getServerSession();
  if (!session) redirect("/login");

  const config = getAppConfig();
  const [consentsCount, optOutsCount, guestDeletionsCount, purgedEventsCount, purgeableEvents] =
    await Promise.all([
      prisma.consentRecord.count({ where: { event: { ownerId: session.userId } } }),
      prisma.optOut.count({ where: { event: { ownerId: session.userId } } }),
      prisma.guestSession.count({
        where: { event: { ownerId: session.userId }, deletedAt: { not: null } },
      }),
      prisma.event.count({
        where: { ownerId: session.userId, faceDataPurgedAt: { not: null } },
      }),
      prisma.event.findMany({
        where: {
          ownerId: session.userId,
          faceDataPurgedAt: null,
          OR: [{ faceSearchEnabled: true }, { faceCollectionId: { not: null } }],
        },
        orderBy: { date: "desc" },
        select: { id: true, title: true },
      }),
    ]);

  const deletionsCount = guestDeletionsCount + purgedEventsCount;

  return (
    <div>
      <div className="mb-5">
        <h1 className="text-[28px]">Privacy and compliance</h1>
        <p className="mt-1 text-sm text-mute">
          Keep your guests&apos; data safe and your events compliant.
        </p>
      </div>

      <div className="mb-5 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="surface-card p-4">
          <div className="text-xs text-mute">Consents recorded</div>
          <div className="mt-1 font-serif text-[26px] font-semibold">{consentsCount}</div>
        </div>
        <div className="surface-card p-4">
          <div className="text-xs text-mute">Opt-outs</div>
          <div className="mt-1 font-serif text-[26px] font-semibold">{optOutsCount}</div>
          <div className="text-xs text-accent">Hidden from other searches</div>
        </div>
        <div className="surface-card p-4">
          <div className="text-xs text-mute">Deletion requests</div>
          <div className="mt-1 font-serif text-[26px] font-semibold">{deletionsCount}</div>
          <div className="text-xs text-accent">All completed</div>
        </div>
        <div className="surface-card p-4">
          <div className="text-xs text-mute">Policy version</div>
          <div className="mt-1 font-serif text-[26px] font-semibold">
            {config.privacyPolicyVersion}
          </div>
        </div>
      </div>

      <div className="surface-card divide-y divide-line p-5">
        <h2 className="pb-3 text-base">Data retention</h2>
        <div className="flex items-center justify-between gap-3 py-3">
          <div>
            <div className="text-sm font-semibold">Guest selfies and face data</div>
            <div className="text-xs text-mute">
              Deleted {config.retention.selfieHours} hours after the guest session ends, or{" "}
              {config.retention.eventFaceDays} days after the event.
            </div>
          </div>
          <span className="rounded-full bg-accent-soft px-2.5 py-1 text-xs font-semibold text-accent">
            Automatic
          </span>
        </div>
        <div className="flex items-center justify-between gap-3 pt-3">
          <div>
            <div className="text-sm font-semibold">Event photos</div>
            <div className="text-xs text-mute">
              Kept for the gallery period you set ({config.retention.galleryDays} days
              default), then archived or deleted.
            </div>
          </div>
          <span className="rounded-full bg-accent-soft px-2.5 py-1 text-xs font-semibold text-accent">
            Per event
          </span>
        </div>
      </div>

      <PrivacyPurgeCard events={purgeableEvents} />
    </div>
  );
}
