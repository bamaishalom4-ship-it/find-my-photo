import { redirect } from "next/navigation";
import { AdminDashboardClient } from "@/components/admin/AdminDashboardClient";
import { getServerSession } from "@/lib/auth";
import { prisma } from "@/lib/db";

export const dynamic = "force-dynamic";

function getOverdueCutoffMs() {
  return Date.now() - 48 * 60 * 60 * 1000;
}

export default async function AdminPage() {
  const session = await getServerSession();
  if (!session) redirect("/login");
  if (session.role !== "ADMIN") redirect("/dashboard");

  const [issues, logs] = await Promise.all([
    prisma.reportedIssue.findMany({
      orderBy: [{ status: "asc" }, { createdAt: "asc" }],
      take: 100,
      include: {
        event: {
          select: {
            title: true,
            owner: { select: { studioProfile: { select: { displayName: true } } } },
          },
        },
        photo: { select: { id: true, isHidden: true } },
      },
    }),
    prisma.auditLog.findMany({
      orderBy: { createdAt: "desc" },
      take: 80,
    }),
  ]);

  const overdueCutoffMs = getOverdueCutoffMs();

  return (
    <AdminDashboardClient
      initialIssues={issues.map((i) => ({
        id: i.id,
        type: i.type,
        status: i.status,
        guestLabel: i.guestLabel,
        message: i.message,
        resolution: i.resolution,
        eventTitle: i.event.title,
        studioName: i.event.owner.studioProfile?.displayName ?? "Studio",
        photoId: i.photo?.id ?? null,
        photoHidden: i.photo?.isHidden ?? false,
        isOverduePrivacy:
          i.type === "PRIVACY" &&
          i.status === "OPEN" &&
          i.createdAt.getTime() <= overdueCutoffMs,
        createdAtIso: i.createdAt.toISOString(),
      }))}
      initialAuditLogs={logs.map((l) => ({
        id: l.id,
        actor: l.actor,
        action: l.action,
        entity: l.entity,
        entityId: l.entityId,
        createdAtIso: l.createdAt.toISOString(),
      }))}
    />
  );
}
