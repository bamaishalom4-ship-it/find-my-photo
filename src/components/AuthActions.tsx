"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { CSRF_COOKIE, CSRF_HEADER } from "@/config/app";
import { t } from "@/i18n";

function readCookie(name: string): string | null {
  if (typeof document === "undefined") return null;
  for (const part of document.cookie.split(";")) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    if (part.slice(0, idx).trim() === name) {
      return decodeURIComponent(part.slice(idx + 1).trim());
    }
  }
  return null;
}

export function AuthActions() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);

  async function postAuth(path: string) {
    setBusy(true);
    try {
      const csrf = readCookie(CSRF_COOKIE);
      await fetch(path, {
        method: "POST",
        headers: csrf ? { [CSRF_HEADER]: csrf } : {},
      });
      router.push("/login");
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-wrap gap-2">
      <button
        type="button"
        disabled={busy}
        onClick={() => void postAuth("/api/auth/logout")}
        className="btn-ghost px-4 py-2 text-xs"
      >
        {t("auth.logoutButton")}
      </button>
      <button
        type="button"
        disabled={busy}
        onClick={() => void postAuth("/api/auth/logout-all")}
        className="btn-ghost px-4 py-2 text-xs"
      >
        {t("auth.logoutAllButton")}
      </button>
    </div>
  );
}
