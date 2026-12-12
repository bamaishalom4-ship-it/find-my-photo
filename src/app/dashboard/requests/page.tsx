import { redirect } from "next/navigation";
import {
  RequestsInboxClient,
  type PhotographerRequestItem,
} from "@/components/photographer/RequestsInboxClient";
import { PRIVACY_OVERDUE_MS } from "@/lib/analytics";
import { getServerSession } from "@/lib/auth";
import { prisma } from "@/lib/db";

export const dynamic = "force-dynamic";

function isPrivacyOverdue(createdAt: Date): boolean {
  return Date.now() - createdAt.getTime() > PRIVACY_OVERDUE_MS;
}

export default async function RequestsPage() {
  const session = await getServerSession();
  if (!session) redirect("/login");

  const issues = await prisma.reportedIssue.findMany({
    where: { event: { ownerId: session.userId } },
    orderBy: [{ status: "asc" }, { createdAt: "desc" }],
    take: 100,
    include: {
      event: { select: { id: true, title: true } },
      photo: { select: { id: true, originalFilename: true, isHidden: true } },
    },
  });

  const initialRequests: PhotographerRequestItem[] = issues.map((issue) => ({
    id: issue.id,
    eventId: issue.eventId,
    eventTitle: issue.event.title,
    type: issue.type,
    guestLabel: issue.guestLabel,
    message: issue.message,
    status: issue.status,
    resolution: issue.resolution,
    photoId: issue.photoId,
    photoFilename: issue.photo?.originalFilename ?? null,
    photoIsHidden: issue.photo?.isHidden ?? false,
    approvalId: null,
    approvalStatus: null,
    isOverduePrivacy:
      issue.type === "PRIVACY" &&
      issue.status === "OPEN" &&
      isPrivacyOverdue(issue.createdAt),
    createdAt: issue.createdAt.toISOString(),
    resolvedAt: issue.resolvedAt ? issue.resolvedAt.toISOString() : null,
  }));

  return (
    <div>
      <div className="mb-5">
        <h1 className="text-[28px]">Requests</h1>
        <p className="mt-1 text-sm text-mute">
          Find-me, approvals, wrong matches and privacy concerns across all events.
        </p>
      </div>

      <RequestsInboxClient initialRequests={initialRequests} />
    </div>
  );
}
