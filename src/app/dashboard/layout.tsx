import { redirect } from "next/navigation";
import { PhotographerShell } from "@/components/photographer/PhotographerShell";
import { ToastProvider } from "@/components/photographer/ToastProvider";
import { getServerSession } from "@/lib/auth";
import { prisma } from "@/lib/db";

export const dynamic = "force-dynamic";

export default async function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const session = await getServerSession();
  if (!session) {
    redirect("/login");
  }

  const openRequestsCount = await prisma.reportedIssue.count({
    where: {
      event: { ownerId: session.userId },
      status: "OPEN",
    },
  });

  return (
    <ToastProvider>
      <PhotographerShell
        studioName={session.studioName ?? "My Studio"}
        openRequestsCount={openRequestsCount}
        emailVerified={Boolean(session.emailVerifiedAt)}
      >
        {children}
      </PhotographerShell>
    </ToastProvider>
  );
}
