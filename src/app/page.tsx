import Link from "next/link";
import { getAppConfig } from "@/config/app";
import { t } from "@/i18n";
import { prisma } from "@/lib/db";
import { formatMinorCurrency } from "@/lib/money";
import { getProviderSummary } from "@/providers";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  const config = getAppConfig();
  const providers = getProviderSummary();

  let demoEvent: {
    title: string;
    slug: string;
    pricePerPhoto: number;
    galleryCap: number;
    currency: string;
    _count: { photos: number };
  } | null = null;

  try {
    demoEvent = await prisma.event.findFirst({
      where: { status: "LIVE" },
      orderBy: { createdAt: "desc" },
      select: {
        title: true,
        slug: true,
        pricePerPhoto: true,
        galleryCap: true,
        currency: true,
        _count: { select: { photos: true } },
      },
    });
  } catch {
    demoEvent = null;
  }

  return (
    <main className="mx-auto flex min-h-screen max-w-4xl flex-col justify-between px-5 py-10">
      <header className="flex items-center justify-between gap-4">
        <div className="font-serif text-xl font-semibold text-ink">
          {config.appName}
        </div>
        <div className="flex items-center gap-2">
          <Link href="/login" className="btn-ghost px-4 py-2">
            {t("auth.loginButton")}
          </Link>
          <Link href="/signup" className="btn-primary px-4 py-2">
            {t("auth.signupButton")}
          </Link>
        </div>
      </header>

      <section className="my-12 grid gap-8 md:grid-cols-[1.35fr_1fr] md:items-center">
        <div>
          <p className="mb-3 text-xs font-semibold uppercase tracking-[0.1em] text-gold">
            {t("landing.eyebrow")}
          </p>
          <h1 className="text-4xl leading-tight md:text-5xl">
            {t("landing.headline")}
          </h1>
          <p className="mt-4 text-base leading-relaxed text-mute">
            {t("landing.lead")}
          </p>

          <div className="mt-6 flex flex-wrap gap-3">
            <Link href="/signup" className="btn-primary">
              {t("landing.signupCta")}
            </Link>
            <Link href="/login" className="btn-ghost">
              {t("landing.photographerCta")}
            </Link>
          </div>

          <div className="mt-6 rounded-xl bg-[#efe8dc] p-4 text-xs leading-relaxed text-mute">
            {t("landing.privacyNote")}
          </div>
        </div>

        <aside className="surface-card space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-lg">{t("landing.demoStatusHeading")}</h2>
            <span className="rounded-full bg-accent-soft px-2.5 py-1 text-xs font-semibold text-accent">
              Sandbox
            </span>
          </div>

          {demoEvent ? (
            <div className="rounded-xl border border-line bg-[#fbf8f2] p-4 text-sm">
              <div className="font-semibold text-ink">{demoEvent.title}</div>
              <div className="mt-1 text-xs text-mute">
                {demoEvent._count.photos} seeded placeholder photos ·{" "}
                {formatMinorCurrency(demoEvent.pricePerPhoto, demoEvent.currency)} / photo ·{" "}
                {formatMinorCurrency(demoEvent.galleryCap, demoEvent.currency)} cap
              </div>
              <div className="mt-2 flex flex-wrap gap-2">
                <Link
                  href={`/e/${demoEvent.slug}`}
                  className="btn-primary px-3 py-1.5 text-xs"
                >
                  Open demo guest gallery →
                </Link>
                <Link
                  href="/s/lumen-studio"
                  className="btn-ghost px-3 py-1.5 text-xs"
                >
                  Studio profile
                </Link>
              </div>
            </div>
          ) : (
            <div className="rounded-xl border border-line bg-[#fbf8f2] p-4 text-xs text-mute">
              Run <code className="font-mono">npm run db:seed</code> to populate the demo
              event.
            </div>
          )}

          <dl className="grid grid-cols-2 gap-2 text-xs">
            <div className="rounded-lg bg-[#fbf8f2] p-2.5">
              <dt className="text-mute">Face provider</dt>
              <dd className="mt-0.5 font-semibold text-ink">{providers.face}</dd>
            </div>
            <div className="rounded-lg bg-[#fbf8f2] p-2.5">
              <dt className="text-mute">Payments</dt>
              <dd className="mt-0.5 font-semibold text-ink">{providers.payment}</dd>
            </div>
            <div className="rounded-lg bg-[#fbf8f2] p-2.5">
              <dt className="text-mute">Storage</dt>
              <dd className="mt-0.5 font-semibold text-ink">{providers.storage}</dd>
            </div>
            <div className="rounded-lg bg-[#fbf8f2] p-2.5">
              <dt className="text-mute">Queue</dt>
              <dd className="mt-0.5 font-semibold text-ink">{providers.queue}</dd>
            </div>
          </dl>
        </aside>
      </section>

      <footer className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-6 text-xs text-mute">
        <span>
          {config.appName} · Privacy policy {config.privacyPolicyVersion}
        </span>
        <Link href="/api/health" className="underline hover:text-ink">
          System health
        </Link>
      </footer>
    </main>
  );
}
