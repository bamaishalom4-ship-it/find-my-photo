import Link from "next/link";
import { notFound } from "next/navigation";
import { APP_NAME } from "@/config/app";
import { prisma } from "@/lib/db";

export const dynamic = "force-dynamic";

export default async function PublicStudioProfilePage({
  params,
}: {
  params: Promise<{ studioSlug: string }>;
}) {
  const { studioSlug } = await params;

  const studio = await prisma.studioProfile.findUnique({
    where: { slug: studioSlug },
    select: {
      displayName: true,
      slug: true,
      bio: true,
      publicProfileEnabled: true,
      userId: true,
    },
  });

  if (!studio || !studio.publicProfileEnabled) {
    notFound();
  }

  const now = new Date();
  const events = await prisma.event.findMany({
    where: {
      ownerId: studio.userId,
      status: "LIVE",
      accessMode: "PUBLIC",
      galleryOpensAt: { lte: now },
      galleryExpiresAt: { gt: now },
    },
    orderBy: { date: "desc" },
    select: {
      id: true,
      slug: true,
      title: true,
      date: true,
      faceSearchEnabled: true,
      _count: {
        select: { photos: { where: { status: "READY", isHidden: false } } },
      },
    },
  });

  return (
    <main className="mx-auto min-h-screen max-w-xl px-5 py-10">
      <header className="mb-8">
        <p className="text-xs font-semibold uppercase tracking-[0.08em] text-gold">
          {APP_NAME}
        </p>
        <h1 className="mt-1 text-3xl">{studio.displayName}</h1>
        {studio.bio && <p className="mt-2 text-sm text-mute">{studio.bio}</p>}
      </header>

      <section className="space-y-3">
        <h2 className="text-lg">Open event galleries</h2>
        {events.length === 0 ? (
          <div className="surface-card p-6 text-center text-sm text-mute">
            There are no open public galleries right now. If you have a private event link
            or QR code, open it directly.
          </div>
        ) : (
          events.map((ev) => (
            <Link
              key={ev.id}
              href={`/e/${ev.slug}`}
              className="surface-card block p-5 transition hover:border-accent"
            >
              <div className="flex items-center justify-between gap-3">
                <div>
                  <h3 className="text-lg">{ev.title}</h3>
                  <p className="mt-1 text-xs text-mute">
                    {ev.date.toLocaleDateString("en-GB", {
                      weekday: "short",
                      day: "numeric",
                      month: "long",
                      year: "numeric",
                    })}{" "}
                    · {ev._count.photos} photos
                  </p>
                </div>
                <span className="rounded-full bg-accent-soft px-3 py-1 text-xs font-semibold text-accent">
                  Open →
                </span>
              </div>
            </Link>
          ))
        )}
      </section>

      <footer className="mt-10 border-t border-line pt-5 text-xs text-mute">
        <Link href="/privacy" className="underline hover:text-ink">
          Privacy &amp; face data policy
        </Link>
      </footer>
    </main>
  );
}
