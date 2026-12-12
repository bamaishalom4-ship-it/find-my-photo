"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useState, type FormEvent } from "react";
import { APP_NAME } from "@/config/app";
import { t } from "@/i18n";

function ResetPasswordInner() {
  const params = useSearchParams();
  const token = params.get("token");
  const [email, setEmail] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function onRequest(e: FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError(null);
    setMessage(null);
    try {
      const res = await fetch("/api/auth/password-reset/request", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email }),
      });
      const data = (await res.json()) as {
        message?: string;
        error?: { message?: string };
      };
      if (!res.ok) {
        setError(data.error?.message ?? t("common.unexpectedError"));
      } else {
        setMessage(data.message ?? t("auth.resetRequestSent"));
      }
    } catch {
      setError(t("common.unexpectedError"));
    } finally {
      setLoading(false);
    }
  }

  async function onConfirm(e: FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError(null);
    setMessage(null);
    try {
      const res = await fetch("/api/auth/password-reset/confirm", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token, newPassword }),
      });
      const data = (await res.json()) as {
        message?: string;
        error?: { message?: string };
      };
      if (!res.ok) {
        setError(data.error?.message ?? t("common.unexpectedError"));
      } else {
        setMessage(data.message ?? t("auth.resetSuccess"));
      }
    } catch {
      setError(t("common.unexpectedError"));
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="surface-card">
      <h1 className="text-2xl">{t("auth.resetTitle")}</h1>
      {token ? (
        <form onSubmit={onConfirm} className="mt-5 space-y-4">
          <div>
            <label htmlFor="newPassword" className="mb-1.5 block text-xs font-semibold">
              New password
            </label>
            <input
              id="newPassword"
              type="password"
              required
              minLength={10}
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              className="field-input"
              placeholder="At least 10 characters"
            />
          </div>
          {message && (
            <div className="rounded-xl bg-accent-soft p-3 text-xs text-accent-dark">
              {message}
            </div>
          )}
          {error && (
            <div className="rounded-xl bg-danger-soft p-3 text-xs text-danger">
              {error}
            </div>
          )}
          <button type="submit" disabled={loading} className="btn-primary w-full">
            {loading ? t("common.loading") : "Update password"}
          </button>
        </form>
      ) : (
        <form onSubmit={onRequest} className="mt-5 space-y-4">
          <div>
            <label htmlFor="email" className="mb-1.5 block text-xs font-semibold">
              {t("auth.emailLabel")}
            </label>
            <input
              id="email"
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="field-input"
            />
          </div>
          {message && (
            <div className="rounded-xl bg-accent-soft p-3 text-xs text-accent-dark">
              {message}
            </div>
          )}
          {error && (
            <div className="rounded-xl bg-danger-soft p-3 text-xs text-danger">
              {error}
            </div>
          )}
          <button type="submit" disabled={loading} className="btn-primary w-full">
            {loading ? t("common.loading") : "Send reset link"}
          </button>
        </form>
      )}
      <div className="mt-4 text-center text-xs text-mute">
        <Link href="/login" className="underline hover:text-ink">
          Back to sign in
        </Link>
      </div>
    </div>
  );
}

export default function ResetPasswordPage() {
  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col justify-center px-5 py-10">
      <Link href="/" className="mb-6 font-serif text-xl font-semibold text-ink">
        {APP_NAME}
      </Link>
      <Suspense fallback={<div className="surface-card text-sm text-mute">Loading…</div>}>
        <ResetPasswordInner />
      </Suspense>
    </main>
  );
}
