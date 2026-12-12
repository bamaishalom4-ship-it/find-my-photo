"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { APP_NAME } from "@/config/app";
import { t } from "@/i18n";

export default function LoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [totpCode, setTotpCode] = useState("");
  const [needsTotp, setNeedsTotp] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);

    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email,
          password,
          ...(needsTotp ? { totpCode } : {}),
        }),
      });
      const data = (await res.json()) as {
        error?: { code?: string; message?: string };
      };

      if (!res.ok) {
        if (data.error?.code === "TOTP_REQUIRED") {
          setNeedsTotp(true);
          setError(data.error.message ?? t("auth.totpRequired"));
          return;
        }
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
        <h1 className="text-2xl">{t("auth.loginTitle")}</h1>
        <p className="mt-1 text-sm text-mute">{t("auth.loginSubtitle")}</p>

        <form onSubmit={onSubmit} className="mt-6 space-y-4">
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
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="field-input"
            />
          </div>

          {needsTotp && (
            <div>
              <label htmlFor="totp" className="mb-1.5 block text-xs font-semibold">
                {t("auth.totpLabel")}
              </label>
              <input
                id="totp"
                type="text"
                inputMode="numeric"
                pattern="[0-9]{6}"
                maxLength={6}
                required
                value={totpCode}
                onChange={(e) => setTotpCode(e.target.value)}
                className="field-input"
                placeholder="123456"
              />
            </div>
          )}

          {error && (
            <div
              role="alert"
              className="rounded-xl bg-danger-soft px-3.5 py-2.5 text-xs font-medium text-danger"
            >
              {error}
            </div>
          )}

          <button type="submit" disabled={loading} className="btn-primary w-full">
            {loading ? t("common.loading") : t("auth.loginButton")}
          </button>
        </form>

        <div className="mt-5 flex items-center justify-between text-xs text-mute">
          <Link href="/reset-password" className="underline hover:text-ink">
            Forgot password?
          </Link>
          <Link href="/signup" className="underline hover:text-ink">
            Create an account
          </Link>
        </div>
      </div>
    </main>
  );
}
