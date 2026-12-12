"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { APP_NAME } from "@/config/app";
import { t } from "@/i18n";

function VerifyEmailInner() {
  const params = useSearchParams();
  const token = params.get("token");
  const [status, setStatus] = useState<"loading" | "ok" | "err">(
    token ? "loading" : "err"
  );
  const [message, setMessage] = useState<string>(
    token ? "" : t("auth.verifyEmailInvalid")
  );

  useEffect(() => {
    if (!token) return;
    let cancelled = false;
    fetch("/api/auth/verify-email", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token }),
    })
      .then(async (res) => {
        if (cancelled) return;
        const data = (await res.json()) as {
          message?: string;
          error?: { message?: string };
        };
        if (res.ok) {
          setStatus("ok");
          setMessage(data.message ?? t("auth.verifyEmailSuccess"));
        } else {
          setStatus("err");
          setMessage(data.error?.message ?? t("auth.verifyEmailInvalid"));
        }
      })
      .catch(() => {
        if (cancelled) return;
        setStatus("err");
        setMessage(t("common.unexpectedError"));
      });
    return () => {
      cancelled = true;
    };
  }, [token]);

  return (
    <div className="surface-card space-y-4">
      <h1 className="text-2xl">{t("auth.verifyEmailTitle")}</h1>
      {status === "loading" && <p className="text-sm text-mute">{t("common.loading")}</p>}
      {status === "ok" && (
        <div className="rounded-xl bg-accent-soft p-3.5 text-sm text-accent-dark">
          {message}
        </div>
      )}
      {status === "err" && (
        <div className="rounded-xl bg-danger-soft p-3.5 text-sm text-danger">
          {message}
        </div>
      )}
      <Link href="/dashboard" className="btn-primary w-full">
        Continue to dashboard
      </Link>
    </div>
  );
}

export default function VerifyEmailPage() {
  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col justify-center px-5 py-10">
      <Link href="/" className="mb-6 font-serif text-xl font-semibold text-ink">
        {APP_NAME}
      </Link>
      <Suspense fallback={<div className="surface-card text-sm text-mute">Loading…</div>}>
        <VerifyEmailInner />
      </Suspense>
    </main>
  );
}
