import Link from "next/link";
import { redirect } from "next/navigation";
import { t } from "@/i18n";
import { getServerSession } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { formatMinorCurrency } from "@/lib/money";

export const dynamic = "force-dynamic";

function StatusPill({ status }: { status: string }) {
  const label = status.charAt(0) + status.slice(1).toLowerCase();
  const styles =
    status === "LIVE"
      ? "bg-accent-soft text-accent"
      : status === "CLOSED" || status === "ARCHIVED"
        ? "bg-warn text-[#7a5a10]"
        : "bg-[#ece5d8] text-mute";
  return (
    <span className={`inline-block rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${styles}`}>
      {label}
    </span>
  );
}

export default async function DashboardPage() {
  const session = await getServerSession();
  if (!session) {
    redirect("/login");
  }

  const now = new Date();
  const sevenDaysAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
  const fourteenDaysAgo = new Date(now.getTime() - 14 * 24 * 60 * 60 * 1000);

  const [events, purchasesThisWeek, purchasesLastWeek, pendingPayouts, openRequests, recentAudits] =
    await Promise.all([
      prisma.event.findMany({
        where: { ownerId: session.userId },
        orderBy: { createdAt: "desc" },
        take: 8,
        include: {
          _count: {
            select: {
              photos: { where: { status: "READY" } },
              guestSessions: true,
            },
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
      }),
      prisma.purchase.aggregate({
        where: {
          event: { ownerId: session.userId },
          status: "PAID",
          paidAt: { gte: sevenDaysAgo },
        },
        _sum: { amountInt: true },
      }),
      prisma.purchase.aggregate({
        where: {
          event: { ownerId: session.userId },
          status: "PAID",
          paidAt: { gte: fourteenDaysAgo, lt: sevenDaysAgo },
        },
        _sum: { amountInt: true },
      }),
      prisma.purchase.aggregate({
        where: {
          event: { ownerId: session.userId },
          status: "PAID",
        },
        _sum: { netInt: true },
      }),
      prisma.reportedIssue.count({
        where: {
          event: { ownerId: session.userId },
          status: "OPEN",
        },
      }),
      prisma.auditLog.findMany({
        where: {
          actor: `user:${session.userId}`,
        },
        orderBy: { createdAt: "desc" },
        take: 6,
      }),
    ]);

  const paidOutTotal = await prisma.payout.aggregate({
    where: { ownerId: session.userId, status: "PAID" },
    _sum: { netInt: true },
  });

  const salesThisWeek = purchasesThisWeek._sum.amountInt ?? 0;
  const salesLastWeek = purchasesLastWeek._sum.amountInt ?? 0;
  const pendingPayoutMinor = Math.max(
    0,
    (pendingPayouts._sum.netInt ?? 0) - (paidOutTotal._sum.netInt ?? 0)
  );
  const liveCount = events.filter((e) => e.status === "LIVE").length;
  const draftCount = events.filter((e) => e.status === "DRAFT").length;

  const hasEvent = events.length > 0;
  const hasUploadedPhotos = events.some((e) => e._count.photos > 0);
  const hasLiveEvent = liveCount > 0;
  const showChecklist = !hasEvent || !hasUploadedPhotos || !hasLiveEvent;

  const weekDeltaLabel =
    salesLastWeek > 0
      ? `${salesThisWeek >= salesLastWeek ? "+" : ""}${Math.round(((salesThisWeek - salesLastWeek) / salesLastWeek) * 100)}% vs last week`
      : salesThisWeek > 0
        ? "First sales this week"
        : "No sales yet this week";

  return (
    <div>
      <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-[28px] leading-tight">{t("dashboard.greeting")}</h1>
          <p className="mt-1 text-sm text-mute">
            {t("dashboard.subtitle", { studioName: session.studioName ?? "your studio" })}
          </p>
        </div>
        <Link href="/dashboard/events/new" className="btn-primary">
          {t("dashboard.newEventButton")}
        </Link>
      </div>

      {showChecklist && (
        <section className="surface-card mb-5 p-4">
          <h2 className="text-base">{t("dashboard.onboardingTitle")}</h2>
          <div className="mt-3 grid gap-2 sm:grid-cols-3">
            <Link
              href="/dashboard/events/new"
              className="flex items-center gap-2.5 rounded-xl border border-line bg-[#fbf8f2] px-3 py-2.5 text-xs hover:border-accent"
            >
              <span
                className={`flex h-5 w-5 items-center justify-center rounded-full text-[11px] font-bold ${
                  hasEvent ? "bg-accent text-white" : "border border-line bg-white text-mute"
                }`}
              >
                {hasEvent ? "✓" : "1"}
              </span>
              <span className={hasEvent ? "text-mute line-through" : "font-semibold text-ink"}>
                {t("dashboard.onboardingCreate")}
              </span>
            </Link>

            <Link
              href={events[0] ? `/dashboard/events/${events[0].id}?tab=upload` : "/dashboard/events/new"}
              className="flex items-center gap-2.5 rounded-xl border border-line bg-[#fbf8f2] px-3 py-2.5 text-xs hover:border-accent"
            >
              <span
                className={`flex h-5 w-5 items-center justify-center rounded-full text-[11px] font-bold ${
                  hasUploadedPhotos
                    ? "bg-accent text-white"
                    : "border border-line bg-white text-mute"
                }`}
              >
                {hasUploadedPhotos ? "✓" : "2"}
              </span>
              <span
                className={
                  hasUploadedPhotos ? "text-mute line-through" : "font-semibold text-ink"
                }
              >
                {t("dashboard.onboardingUpload")}
              </span>
            </Link>

            <Link
              href={events[0] ? `/dashboard/events/${events[0].id}?tab=share` : "/dashboard/events/new"}
              className="flex items-center gap-2.5 rounded-xl border border-line bg-[#fbf8f2] px-3 py-2.5 text-xs hover:border-accent"
            >
              <span
                className={`flex h-5 w-5 items-center justify-center rounded-full text-[11px] font-bold ${
                  hasLiveEvent
                    ? "bg-accent text-white"
                    : "border border-line bg-white text-mute"
                }`}
              >
                {hasLiveEvent ? "✓" : "3"}
              </span>
              <span
                className={hasLiveEvent ? "text-mute line-through" : "font-semibold text-ink"}
              >
                {t("dashboard.onboardingShare")}
              </span>
            </Link>
          </div>
        </section>
      )}

      <div className="mb-5 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="surface-card p-4">
          <div className="text-xs text-mute">Sales this week</div>
          <div className="mt-1 font-serif text-[26px] font-semibold">
            {formatMinorCurrency(salesThisWeek)}
          </div>
          <div className="mt-0.5 text-xs text-accent">{weekDeltaLabel}</div>
        </div>

        <div className="surface-card p-4">
          <div className="text-xs text-mute">Live events</div>
          <div className="mt-1 font-serif text-[26px] font-semibold">{liveCount}</div>
          <div className="mt-0.5 text-xs text-accent">
            {draftCount} {draftCount === 1 ? "draft" : "drafts"}
          </div>
        </div>

        <div className="surface-card p-4">
          <div className="text-xs text-mute">Pending payout</div>
          <div className="mt-1 font-serif text-[26px] font-semibold">
            {formatMinorCurrency(pendingPayoutMinor)}
          </div>
          <div className="mt-0.5 text-xs text-accent">Weekly payout schedule</div>
        </div>

        <div className="surface-card p-4">
          <div className="text-xs text-mute">Needs attention</div>
          <div className="mt-1 font-serif text-[26px] font-semibold">{openRequests}</div>
          <div className={`mt-0.5 text-xs ${openRequests > 0 ? "text-danger" : "text-mute"}`}>
            {openRequests > 0 ? "Requests waiting" : "All caught up"}
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-3.5 lg:grid-cols-[1.5fr_1fr]">
        <section className="surface-card p-5">
          <div className="mb-2 flex items-center justify-between">
            <h2 className="text-base">Events</h2>
            <Link href="/dashboard/events" className="text-xs text-mute underline hover:text-ink">
              View all
            </Link>
          </div>

          {events.length === 0 ? (
            <div className="py-8 text-center text-sm text-mute">
              No events yet.{" "}
              <Link href="/dashboard/events/new" className="font-semibold text-accent underline">
                Create your first event
              </Link>
              .
            </div>
          ) : (
            <div className="divide-y divide-line">
              {events.map((ev) => {
                const salesMinor = ev.purchases.reduce((sum, p) => sum + p.amountInt, 0);
                const coverId = ev.photos[0]?.id;
                return (
                  <Link
                    key={ev.id}
                    href={`/dashboard/events/${ev.id}`}
                    className="flex items-center gap-3 py-3 transition hover:opacity-85"
                  >
                    <div className="h-12 w-12 flex-none overflow-hidden rounded-[10px] border border-line bg-[#efe8dc]">
                      {coverId ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={`/api/events/${ev.id}/photos/${coverId}/image?variant=thumb`}
                          alt=""
                          className="h-full w-full object-cover"
                        />
                      ) : (
                        <div className="flex h-full w-full items-center justify-center font-serif text-xs text-mute">
                          {ev.title.slice(0, 2).toUpperCase()}
                        </div>
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-sm font-semibold text-ink">{ev.title}</div>
                      <div className="text-xs text-mute">
                        {ev.date.toLocaleDateString("en-GB", {
                          day: "numeric",
                          month: "short",
                          year: "numeric",
                        })}{" "}
                        · {ev._count.photos} photos · {ev._count.guestSessions} guests
                      </div>
                    </div>
                    <div className="text-right">
                      <StatusPill status={ev.status} />
                      <div className="mt-1 text-xs text-mute">
                        {formatMinorCurrency(salesMinor, ev.currency)}
                      </div>
                    </div>
                  </Link>
                );
              })}
            </div>
          )}
        </section>

        <section className="surface-card p-5">
          <h2 className="mb-2 text-base">Recent activity</h2>
          {recentAudits.length === 0 ? (
            <p className="py-6 text-xs text-mute">
              Activity such as new events, uploads, and privacy actions will appear here.
            </p>
          ) : (
            <div className="divide-y divide-line">
              {recentAudits.map((a) => (
                <div key={a.id} className="py-3">
                  <div className="text-sm font-medium text-ink">
                    {a.action.replaceAll("_", " ").toLowerCase().replace(/^\w/, (c) => c.toUpperCase())}
                  </div>
                  <div className="text-xs text-mute">
                    {a.entity} ·{" "}
                    {a.createdAt.toLocaleDateString("en-GB", {
                      day: "numeric",
                      month: "short",
                      hour: "2-digit",
                      minute: "2-digit",
                    })}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
