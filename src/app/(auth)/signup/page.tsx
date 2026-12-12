"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { APP_NAME } from "@/config/app";
import { t } from "@/i18n";

export default function SignupPage() {
  const router = useRouter();
  const [studioName, setStudioName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);

    try {
      const res = await fetch("/api/auth/signup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ studioName, email, password }),
      });
      const data = (await res.json()) as { error?: { message?: string } };
      if (!res.ok) {
        setError(data.error?.message ?? t("common.unexpectedError"));
        return;
      }
      router.push("/dashboard");
      router.refresh();
    } catch {
      setError(t("common.unexpectedError"));
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col justify-center px-5 py-10">
      <Link href="/" className="mb-6 font-serif text-xl font-semibold text-ink">
        {APP_NAME}
      </Link>
      <div className="surface-card">
        <h1 className="text-2xl">{t("auth.signupTitle")}</h1>
        <p className="mt-1 text-sm text-mute">{t("auth.signupSubtitle")}</p>

        <form onSubmit={onSubmit} className="mt-6 space-y-4">
          <div>
            <label htmlFor="studioName" className="mb-1.5 block text-xs font-semibold">
              {t("auth.studioNameLabel")}
            </label>
            <input
              id="studioName"
              type="text"
              required
              minLength={2}
              value={studioName}
              onChange={(e) => setStudioName(e.target.value)}
              className="field-input"
              placeholder="Lumen Studio"
            />
          </div>

          <div>
            <label htmlFor="email" className="mb-1.5 block text-xs font-semibold">
              {t("auth.emailLabel")}
            </label>
            <input
              id="email"
              type="email"
              required
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="field-input"
              placeholder="studio@example.com"
            />
          </div>

          <div>
            <label htmlFor="password" className="mb-1.5 block text-xs font-semibold">
              {t("auth.passwordLabel")}
            </label>
            <input
              id="password"
              type="password"
              required
              minLength={10}
              autoComplete="new-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="field-input"
              placeholder="At least 10 characters"
            />
          </div>

          {error && (
            <div
              role="alert"
              className="rounded-xl bg-danger-soft px-3.5 py-2.5 text-xs font-medium text-danger"
            >
              {error}
            </div>
          )}

          <button type="submit" disabled={loading} className="btn-primary w-full">
            {loading ? t("common.loading") : t("auth.signupButton")}
          </button>
        </form>

        <div className="mt-5 text-center text-xs text-mute">
          Already have an account?{" "}
          <Link href="/login" className="underline hover:text-ink">
            {t("auth.loginButton")}
          </Link>
        </div>
      </div>
    </main>
  );
}
