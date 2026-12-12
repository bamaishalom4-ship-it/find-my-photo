import { redirect } from "next/navigation";
import { getServerSession } from "@/lib/auth";
import { prisma } from "@/lib/db";

export const dynamic = "force-dynamic";

export default async function RequestsPage() {
  const session = await getServerSession();
  if (!session) redirect("/login");

  const issues = await prisma.reportedIssue.findMany({
    where: { event: { ownerId: session.userId } },
    orderBy: { createdAt: "desc" },
    take: 50,
    include: { event: { select: { title: true } } },
  });

  return (
    <div>
      <div className="mb-5">
        <h1 className="text-[28px]">Requests</h1>
        <p className="mt-1 text-sm text-mute">
          Find-me, approvals, wrong matches and privacy concerns across all events.
        </p>
      </div>

      <div className="surface-card p-5">
        {issues.length === 0 ? (
          <p className="py-8 text-center text-sm text-mute">
            No open guest requests yet. Guest requests and approval actions are connected in
            Phases 2 &amp; 5.
          </p>
        ) : (
          <div className="divide-y divide-line">
            {issues.map((item) => (
              <div key={item.id} className="py-3">
                <div className="text-xs font-semibold text-accent">
                  {item.type.replaceAll("_", " ")} · {item.event.title}
                </div>
                <div className="mt-1 text-sm text-ink">{item.message}</div>
                <div className="mt-0.5 text-xs text-mute">{item.guestLabel}</div>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="mt-4 rounded-xl bg-warn p-3.5 text-xs text-[#5d4710]">
        You can see messages and aggregate counts only. Guest selfies are never shown to
        photographers.
      </div>
    </div>
  );
}
