import { redirect } from "next/navigation";
import { AuthActions } from "@/components/AuthActions";
import { APP_NAME } from "@/config/app";
import { t } from "@/i18n";
import { getServerSession } from "@/lib/auth";
import { prisma } from "@/lib/db";

export const dynamic = "force-dynamic";

export default async function DashboardPage() {
  const session = await getServerSession();
  if (!session) {
    redirect("/login");
  }

  const events = await prisma.event.findMany({
    where: { ownerId: session.userId },
    orderBy: { createdAt: "desc" },
    select: {
      id: true,
      title: true,
      date: true,
      status: true,
      accessMode: true,
      _count: { select: { photos: true } },
    },
  });

  return (
    <main className="mx-auto max-w-4xl px-5 py-10">
      <header className="mb-8 flex flex-wrap items-center justify-between gap-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.08em] text-gold">
            {APP_NAME} · {session.studioName ?? "Studio"}
          </p>
          <h1 className="mt-1 text-3xl">{t("dashboard.greeting")}</h1>
          <p className="mt-1 text-sm text-mute">{t("dashboard.subtitle")}</p>
        </div>
        <AuthActions />
      </header>

      {!session.emailVerifiedAt && (
        <div className="mb-6 rounded-xl bg-warn p-4 text-sm text-[#5d4710]">
          {t("auth.unverifiedBanner")}
        </div>
      )}

      <div className="mb-6 grid gap-4 sm:grid-cols-3">
        <div className="surface-card">
          <div className="text-xs text-mute">Account status</div>
          <div className="mt-1 font-serif text-xl font-semibold">
            {session.emailVerifiedAt ? "Verified" : "Unverified"}
          </div>
        </div>
        <div className="surface-card">
          <div className="text-xs text-mute">Two-factor auth</div>
          <div className="mt-1 font-serif text-xl font-semibold">
            {session.totpEnabled ? "Enabled" : "Optional (off)"}
          </div>
        </div>
        <div className="surface-card">
          <div className="text-xs text-mute">Your events</div>
          <div className="mt-1 font-serif text-xl font-semibold">{events.length}</div>
        </div>
      </div>

      <section className="surface-card">
        <h2 className="text-lg">Events</h2>
        {events.length === 0 ? (
          <p className="mt-3 text-sm text-mute">
            No events yet. Event creation and resumable uploads arrive in Phase 1.
          </p>
        ) : (
          <ul className="mt-4 divide-y divide-line">
            {events.map((ev) => (
              <li key={ev.id} className="flex items-center justify-between py-3 text-sm">
                <div>
                  <div className="font-semibold text-ink">{ev.title}</div>
                  <div className="text-xs text-mute">
                    {ev.date.toDateString()} · Access: {ev.accessMode} · {ev._count.photos}{" "}
                    photos
                  </div>
                </div>
                <span className="rounded-full bg-accent-soft px-2.5 py-1 text-xs font-semibold text-accent">
                  {ev.status}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <div className="mt-6 rounded-xl bg-[#efe8dc] p-4 text-xs text-mute">
        {t("dashboard.phaseNotice")}
      </div>
    </main>
  );
}
