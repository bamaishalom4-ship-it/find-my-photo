"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useState } from "react";
import { APP_NAME } from "@/config/app";
import { t } from "@/i18n";
import { getCsrfHeaders } from "@/lib/client-csrf";

interface PhotographerShellProps {
  studioName: string;
  openRequestsCount: number;
  emailVerified: boolean;
  children: React.ReactNode;
}

export function PhotographerShell({
  studioName,
  openRequestsCount,
  emailVerified,
  children,
}: PhotographerShellProps) {
  const pathname = usePathname();
  const router = useRouter();
  const [signingOut, setSigningOut] = useState(false);

  const navItems = [
    {
      href: "/dashboard",
      label: t("nav.dashboard"),
      active: pathname === "/dashboard",
    },
    {
      href: "/dashboard/events",
      label: t("nav.events"),
      active: pathname.startsWith("/dashboard/events"),
    },
    {
      href: "/dashboard/requests",
      label: t("nav.requests"),
      active: pathname.startsWith("/dashboard/requests"),
      badge: openRequestsCount > 0 ? openRequestsCount : undefined,
    },
    {
      href: "/dashboard/payouts",
      label: t("nav.payouts"),
      active: pathname.startsWith("/dashboard/payouts"),
    },
    {
      href: "/dashboard/privacy",
      label: t("nav.privacy"),
      active: pathname.startsWith("/dashboard/privacy"),
    },
  ];

  async function handleSignOut() {
    setSigningOut(true);
    try {
      await fetch("/api/auth/logout", {
        method: "POST",
        headers: getCsrfHeaders(),
      });
      router.push("/login");
      router.refresh();
    } finally {
      setSigningOut(false);
    }
  }

  return (
    <div className="grid min-h-screen grid-cols-1 md:grid-cols-[220px_1fr]">
      <nav
        aria-label="Photographer navigation"
        className="flex flex-row flex-wrap items-center gap-1 bg-ink px-3 py-3 text-[#efe8dc] md:sticky md:top-0 md:h-screen md:flex-col md:items-stretch md:px-3 md:py-5"
      >
        <div className="w-full px-2.5 pb-2 md:pb-4">
          <Link href="/dashboard" className="font-serif text-[19px] font-semibold text-white">
            {APP_NAME}
          </Link>
          <span className="mt-0.5 block text-[11px] font-medium text-[#a9a094]">
            {studioName} · Photographer
          </span>
        </div>

        <div className="flex flex-wrap gap-1 md:flex-col">
          {navItems.map((item) => (
            <Link
              key={item.href}
              href={item.href}
              aria-current={item.active ? "page" : undefined}
              className={`flex items-center justify-between gap-2 rounded-[10px] px-3 py-2.5 text-sm transition ${
                item.active
                  ? "bg-accent font-medium text-white"
                  : "text-[#d8cfc2] hover:bg-[#2b2723]"
              }`}
            >
              <span>{item.label}</span>
              {item.badge !== undefined && (
                <span className="rounded-full bg-gold px-2 py-0.5 text-[11px] font-semibold text-ink">
                  {item.badge}
                </span>
              )}
            </Link>
          ))}
        </div>

        <div className="ml-auto flex items-center gap-2 pt-1 md:ml-0 md:mt-auto md:flex-col md:items-stretch md:border-t md:border-[#2e2925] md:pt-3">
          <Link
            href="/dashboard/settings"
            className={`rounded-[10px] px-3 py-2 text-xs transition ${
              pathname.startsWith("/dashboard/settings")
                ? "bg-accent text-white"
                : "text-[#a9a094] hover:bg-[#2b2723] hover:text-white"
            }`}
          >
            {t("nav.settings")}
          </Link>
          <button
            type="button"
            disabled={signingOut}
            onClick={() => void handleSignOut()}
            className="rounded-[10px] px-3 py-2 text-left text-xs text-[#a9a094] transition hover:bg-[#2b2723] hover:text-white disabled:opacity-50"
          >
            {t("auth.logoutButton")}
          </button>
        </div>
      </nav>

      <main id="main-content" className="w-full max-w-[1100px] px-4 py-5 pb-16 md:px-8 md:py-7">
        {!emailVerified && (
          <div className="mb-5 rounded-xl bg-warn px-4 py-3 text-xs font-medium text-[#5d4710]">
            {t("auth.unverifiedBanner")}
          </div>
        )}
        {children}
      </main>
    </div>
  );
}
