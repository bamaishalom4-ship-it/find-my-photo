import Link from "next/link";
import { redirect } from "next/navigation";
import { DashboardActivityClient } from "@/components/photographer/DashboardActivityClient";
import { t } from "@/i18n";
import { getPhotographerDashboardMetrics } from "@/lib/analytics";
import { getServerSession } from "@/lib/auth";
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

  const metrics = await getPhotographerDashboardMetrics(session.userId);
  const showChecklist = !metrics.hasEvent || !metrics.hasUploadedPhotos || !metrics.hasLiveEvent;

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
                  metrics.hasEvent
                    ? "bg-accent text-white"
                    : "border border-line bg-white text-mute"
                }`}
              >
                {metrics.hasEvent ? "✓" : "1"}
              </span>
              <span className={metrics.hasEvent ? "text-mute line-through" : "font-semibold text-ink"}>
                {t("dashboard.onboardingCreate")}
              </span>
            </Link>

            <Link
              href={
                metrics.events[0]
                  ? `/dashboard/events/${metrics.events[0].id}?tab=upload`
                  : "/dashboard/events/new"
              }
              className="flex items-center gap-2.5 rounded-xl border border-line bg-[#fbf8f2] px-3 py-2.5 text-xs hover:border-accent"
            >
              <span
                className={`flex h-5 w-5 items-center justify-center rounded-full text-[11px] font-bold ${
                  metrics.hasUploadedPhotos
                    ? "bg-accent text-white"
                    : "border border-line bg-white text-mute"
                }`}
              >
                {metrics.hasUploadedPhotos ? "✓" : "2"}
              </span>
              <span
                className={
                  metrics.hasUploadedPhotos ? "text-mute line-through" : "font-semibold text-ink"
                }
              >
                {t("dashboard.onboardingUpload")}
              </span>
            </Link>

            <Link
              href={
                metrics.events[0]
                  ? `/dashboard/events/${metrics.events[0].id}?tab=share`
                  : "/dashboard/events/new"
              }
              className="flex items-center gap-2.5 rounded-xl border border-line bg-[#fbf8f2] px-3 py-2.5 text-xs hover:border-accent"
            >
              <span
                className={`flex h-5 w-5 items-center justify-center rounded-full text-[11px] font-bold ${
                  metrics.hasLiveEvent
                    ? "bg-accent text-white"
                    : "border border-line bg-white text-mute"
                }`}
              >
                {metrics.hasLiveEvent ? "✓" : "3"}
              </span>
              <span
                className={
                  metrics.hasLiveEvent ? "text-mute line-through" : "font-semibold text-ink"
                }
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
            {formatMinorCurrency(metrics.salesThisWeekMinor)}
          </div>
          <div className="mt-0.5 text-xs text-accent">{metrics.weekDeltaLabel}</div>
        </div>

        <div className="surface-card p-4">
          <div className="text-xs text-mute">Live events</div>
          <div className="mt-1 font-serif text-[26px] font-semibold">
            {metrics.liveEventsCount}
          </div>
          <div className="mt-0.5 text-xs text-accent">
            {metrics.draftEventsCount}{" "}
            {metrics.draftEventsCount === 1 ? "draft" : "drafts"}
          </div>
        </div>

        <Link href="/dashboard/payouts" className="surface-card block p-4 transition hover:border-accent">
          <div className="text-xs text-mute">Pending payout</div>
          <div className="mt-1 font-serif text-[26px] font-semibold">
            {formatMinorCurrency(metrics.pendingPayoutMinor)}
          </div>
          <div className="mt-0.5 text-xs text-accent">{metrics.nextPayoutDateLabel}</div>
        </Link>

        <Link href="/dashboard/requests" className="surface-card block p-4 transition hover:border-accent">
          <div className="text-xs text-mute">Needs attention</div>
          <div className="mt-1 font-serif text-[26px] font-semibold">
            {metrics.openRequestsCount}
          </div>
          <div
            className={`mt-0.5 text-xs ${
              metrics.openRequestsCount > 0 ? "text-danger" : "text-mute"
            }`}
          >
            {metrics.overduePrivacyCount > 0
              ? `${metrics.overduePrivacyCount} privacy overdue (>48h)`
              : metrics.openRequestsCount > 0
                ? "Requests waiting"
                : "All caught up"}
          </div>
        </Link>
      </div>

      <div className="grid grid-cols-1 gap-3.5 lg:grid-cols-[1.5fr_1fr]">
        <section className="surface-card p-5">
          <div className="mb-2 flex items-center justify-between">
            <h2 className="text-base">Events</h2>
            <Link href="/dashboard/events" className="text-xs text-mute underline hover:text-ink">
              View all
            </Link>
          </div>

          {metrics.events.length === 0 ? (
            <div className="py-8 text-center text-sm text-mute">
              No events yet.{" "}
              <Link href="/dashboard/events/new" className="font-semibold text-accent underline">
                Create your first event
              </Link>
              .
            </div>
          ) : (
            <div className="divide-y divide-line">
              {metrics.events.map((ev) => (
                <Link
                  key={ev.id}
                  href={`/dashboard/events/${ev.id}`}
                  className="flex items-center gap-3 py-3 transition hover:opacity-85"
                >
                  <div className="h-12 w-12 flex-none overflow-hidden rounded-[10px] border border-line bg-[#efe8dc]">
                    {ev.coverPhotoId ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={`/api/events/${ev.id}/photos/${ev.coverPhotoId}/image?variant=thumb`}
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
                      {ev.dateLabel} · {ev.photoCount} photos · {ev.guestCount} guests
                    </div>
                  </div>
                  <div className="text-right">
                    <StatusPill status={ev.status} />
                    <div className="mt-1 text-xs text-mute">
                      {formatMinorCurrency(ev.salesMinor, ev.currency)}
                    </div>
                  </div>
                </Link>
              ))}
            </div>
          )}
        </section>

        <section className="surface-card p-5">
          <h2 className="mb-2 text-base">Recent activity</h2>
          <DashboardActivityClient items={metrics.recentActivity} />
        </section>
      </div>
    </div>
  );
}
