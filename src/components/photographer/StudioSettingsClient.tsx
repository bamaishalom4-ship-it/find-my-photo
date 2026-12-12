"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { AuthActions } from "@/components/AuthActions";
import { useToast } from "@/components/photographer/ToastProvider";
import { getCsrfHeaders } from "@/lib/client-csrf";

interface StudioSettingsClientProps {
  initialStudio: {
    displayName: string;
    slug: string;
    bio: string;
    publicProfileEnabled: boolean;
  };
  email: string;
  emailVerified: boolean;
  totpEnabled: boolean;
  messageProviderName: string;
  plan: {
    name: string;
    maxEvents: number;
    eventsUsed: number;
  };
}

export function StudioSettingsClient({
  initialStudio,
  email,
  emailVerified,
  totpEnabled: initialTotpEnabled,
  messageProviderName,
  plan,
}: StudioSettingsClientProps) {
  const router = useRouter();
  const { showToast } = useToast();

  // Studio profile state
  const [displayName, setDisplayName] = useState(initialStudio.displayName);
  const [slug, setSlug] = useState(initialStudio.slug);
  const [bio, setBio] = useState(initialStudio.bio);
  const [publicProfileEnabled, setPublicProfileEnabled] = useState(
    initialStudio.publicProfileEnabled
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // TOTP 2FA state
  const [totpEnabled, setTotpEnabled] = useState(initialTotpEnabled);
  const [totpSetup, setTotpSetup] = useState<{
    secret: string;
    qrDataUrl: string;
  } | null>(null);
  const [totpCode, setTotpCode] = useState("");
  const [totpBusy, setTotpBusy] = useState(false);
  const [totpError, setTotpError] = useState<string | null>(null);

  // Disable 2FA state
  const [disableOpen, setDisableOpen] = useState(false);
  const [disablePassword, setDisablePassword] = useState("");
  const [disableCode, setDisableCode] = useState("");

  async function saveProfile(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const res = await fetch("/api/studio", {
        method: "PATCH",
        headers: getCsrfHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({
          displayName,
          slug,
          bio,
          publicProfileEnabled,
        }),
      });
      const data = (await res.json()) as { error?: { message?: string } };
      if (!res.ok) {
        setError(data.error?.message ?? "Could not save studio settings.");
        return;
      }
      showToast("Studio settings saved");
      router.refresh();
    } catch {
      setError("Network error while saving settings.");
    } finally {
      setSaving(false);
    }
  }

  async function startTotpSetup() {
    setTotpBusy(true);
    setTotpError(null);
    try {
      const res = await fetch("/api/auth/totp/setup", {
        method: "POST",
        headers: getCsrfHeaders(),
      });
      const data = (await res.json()) as {
        secret?: string;
        qrDataUrl?: string;
        error?: { message?: string };
      };
      if (!res.ok || !data.secret || !data.qrDataUrl) {
        setTotpError(data.error?.message ?? "Could not start 2FA setup.");
        return;
      }
      setTotpSetup({ secret: data.secret, qrDataUrl: data.qrDataUrl });
      setTotpCode("");
    } catch {
      setTotpError("Network error while starting 2FA setup.");
    } finally {
      setTotpBusy(false);
    }
  }

  async function confirmTotpEnable(e: FormEvent) {
    e.preventDefault();
    setTotpBusy(true);
    setTotpError(null);
    try {
      const res = await fetch("/api/auth/totp/verify", {
        method: "POST",
        headers: getCsrfHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({ code: totpCode.trim() }),
      });
      const data = (await res.json()) as { error?: { message?: string } };
      if (!res.ok) {
        setTotpError(data.error?.message ?? "Invalid authenticator code.");
        return;
      }
      setTotpEnabled(true);
      setTotpSetup(null);
      setTotpCode("");
      showToast("Two-factor authentication enabled");
      router.refresh();
    } catch {
      setTotpError("Network error while verifying 2FA code.");
    } finally {
      setTotpBusy(false);
    }
  }

  async function confirmTotpDisable(e: FormEvent) {
    e.preventDefault();
    setTotpBusy(true);
    setTotpError(null);
    try {
      const res = await fetch("/api/auth/totp/disable", {
        method: "POST",
        headers: getCsrfHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({
          password: disablePassword,
          code: disableCode.trim(),
        }),
      });
      const data = (await res.json()) as { error?: { message?: string } };
      if (!res.ok) {
        setTotpError(data.error?.message ?? "Could not disable 2FA.");
        return;
      }
      setTotpEnabled(false);
      setDisableOpen(false);
      setDisablePassword("");
      setDisableCode("");
      showToast("Two-factor authentication disabled");
      router.refresh();
    } catch {
      setTotpError("Network error while disabling 2FA.");
    } finally {
      setTotpBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-[28px]">Settings</h1>
        <p className="mt-1 text-sm text-mute">
          Studio profile, account security, notifications, and plan limits.
        </p>
      </div>

      <form onSubmit={saveProfile} className="surface-card space-y-4 p-5">
        <h2 className="text-lg">Studio profile</h2>
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label htmlFor="studio-name" className="mb-1.5 block text-xs font-semibold">
              Studio display name
            </label>
            <input
              id="studio-name"
              type="text"
              required
              minLength={2}
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              className="field-input"
            />
          </div>
          <div>
            <label htmlFor="studio-slug" className="mb-1.5 block text-xs font-semibold">
              Public profile slug
            </label>
            <input
              id="studio-slug"
              type="text"
              required
              minLength={3}
              value={slug}
              onChange={(e) => setSlug(e.target.value.toLowerCase())}
              className="field-input"
            />
          </div>
        </div>

        <div>
          <label htmlFor="studio-bio" className="mb-1.5 block text-xs font-semibold">
            Bio
          </label>
          <textarea
            id="studio-bio"
            rows={2}
            value={bio}
            onChange={(e) => setBio(e.target.value)}
            className="field-input"
            placeholder="Wedding and event photography studio."
          />
        </div>

        <label className="flex cursor-pointer items-start gap-3">
          <input
            type="checkbox"
            checked={publicProfileEnabled}
            onChange={(e) => setPublicProfileEnabled(e.target.checked)}
            className="mt-0.5 h-4 w-4 accent-accent"
          />
          <div>
            <div className="text-sm font-semibold">Enable public studio profile</div>
            <div className="text-xs text-mute">
              Lists your public live events so guests can find their gallery from your
              studio page.
            </div>
          </div>
        </label>

        {error && (
          <div className="rounded-xl bg-danger-soft px-3.5 py-2.5 text-xs text-danger">
            {error}
          </div>
        )}

        <button type="submit" disabled={saving} className="btn-primary">
          {saving ? "Saving…" : "Save profile"}
        </button>
      </form>

      <section className="surface-card space-y-4 p-5">
        <h2 className="text-lg">Security &amp; sessions</h2>
        <div className="grid gap-3 text-sm sm:grid-cols-3">
          <div className="rounded-xl bg-[#fbf8f2] p-3">
            <div className="text-xs text-mute">Email</div>
            <div className="mt-0.5 font-semibold">{email}</div>
            <div className="text-xs text-accent">
              {emailVerified ? "Verified" : "Pending verification"}
            </div>
          </div>
          <div className="rounded-xl bg-[#fbf8f2] p-3">
            <div className="text-xs text-mute">Two-factor authentication</div>
            <div className="mt-0.5 font-semibold">
              {totpEnabled ? "Enabled (TOTP)" : "Not enabled"}
            </div>
            <div className="mt-1">
              {!totpEnabled ? (
                <button
                  type="button"
                  disabled={totpBusy}
                  onClick={() => void startTotpSetup()}
                  className="text-xs font-semibold text-accent underline"
                >
                  {totpBusy ? "Preparing…" : "Enable 2FA"}
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    setDisableOpen((v) => !v);
                    setTotpError(null);
                  }}
                  className="text-xs font-semibold text-danger underline"
                >
                  {disableOpen ? "Cancel" : "Disable 2FA"}
                </button>
              )}
            </div>
          </div>
          <div className="rounded-xl bg-[#fbf8f2] p-3">
            <div className="text-xs text-mute">Plan</div>
            <div className="mt-0.5 font-semibold">{plan.name}</div>
            <div className="text-xs text-mute">
              {plan.eventsUsed} / {plan.maxEvents} events used
            </div>
          </div>
        </div>

        {totpSetup && !totpEnabled && (
          <form
            onSubmit={confirmTotpEnable}
            className="rounded-xl border border-line bg-[#fbf8f2] p-4"
          >
            <h3 className="text-sm font-semibold text-ink">
              Set up authenticator app (2FA)
            </h3>
            <p className="mt-1 text-xs text-mute">
              Scan this QR code with Google Authenticator, Authy, or 1Password, then enter
              the 6-digit code to activate 2FA.
            </p>
            <div className="mt-3 flex flex-col items-start gap-4 sm:flex-row sm:items-center">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={totpSetup.qrDataUrl}
                alt="Two-factor authentication QR code"
                className="h-36 w-36 rounded-xl border border-line bg-white p-1.5"
              />
              <div className="flex-1 space-y-2.5">
                <div>
                  <div className="text-[11px] font-semibold uppercase tracking-wide text-mute">
                    Manual setup key
                  </div>
                  <div className="mt-0.5 break-all rounded-lg border border-line bg-white px-2.5 py-1.5 font-mono text-xs">
                    {totpSetup.secret}
                  </div>
                </div>
                <div>
                  <label htmlFor="totp-verify-code" className="mb-1 block text-xs font-semibold">
                    6-digit code
                  </label>
                  <div className="flex gap-2">
                    <input
                      id="totp-verify-code"
                      type="text"
                      inputMode="numeric"
                      pattern="\d{6}"
                      maxLength={6}
                      required
                      value={totpCode}
                      onChange={(e) => setTotpCode(e.target.value.replace(/\D/g, ""))}
                      placeholder="123456"
                      className="field-input max-w-[160px] tracking-widest"
                    />
                    <button
                      type="submit"
                      disabled={totpBusy}
                      className="btn-primary px-4 py-2 text-xs"
                    >
                      {totpBusy ? "Verifying…" : "Confirm 2FA"}
                    </button>
                    <button
                      type="button"
                      onClick={() => setTotpSetup(null)}
                      className="btn-ghost px-3 py-2 text-xs"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </form>
        )}

        {disableOpen && totpEnabled && (
          <form
            onSubmit={confirmTotpDisable}
            className="rounded-xl border border-line bg-[#fbf8f2] p-4 space-y-3"
          >
            <h3 className="text-sm font-semibold text-ink">
              Disable two-factor authentication
            </h3>
            <p className="text-xs text-mute">
              Confirm your password and a current 6-digit authenticator code to turn off
              2FA.
            </p>
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label htmlFor="disable-2fa-pw" className="mb-1 block text-xs font-semibold">
                  Current password
                </label>
                <input
                  id="disable-2fa-pw"
                  type="password"
                  required
                  value={disablePassword}
                  onChange={(e) => setDisablePassword(e.target.value)}
                  className="field-input"
                />
              </div>
              <div>
                <label htmlFor="disable-2fa-code" className="mb-1 block text-xs font-semibold">
                  6-digit code
                </label>
                <input
                  id="disable-2fa-code"
                  type="text"
                  inputMode="numeric"
                  pattern="\d{6}"
                  maxLength={6}
                  required
                  value={disableCode}
                  onChange={(e) => setDisableCode(e.target.value.replace(/\D/g, ""))}
                  placeholder="123456"
                  className="field-input tracking-widest"
                />
              </div>
            </div>
            <div className="flex gap-2">
              <button
                type="submit"
                disabled={totpBusy}
                className="btn-danger px-4 py-2 text-xs"
              >
                {totpBusy ? "Disabling…" : "Disable 2FA"}
              </button>
              <button
                type="button"
                onClick={() => setDisableOpen(false)}
                className="btn-ghost px-3 py-2 text-xs"
              >
                Cancel
              </button>
            </div>
          </form>
        )}

        {totpError && (
          <div className="rounded-xl bg-danger-soft px-3.5 py-2.5 text-xs text-danger">
            {totpError}
          </div>
        )}

        <div className="pt-1">
          <AuthActions />
        </div>
      </section>

      <section className="surface-card divide-y divide-line p-5">
        <div className="pb-3">
          <h2 className="text-lg">Notifications</h2>
          <p className="mt-0.5 text-xs text-mute">
            Alerts sent to <strong>{email}</strong> (delivery provider:{" "}
            <span className="font-semibold text-ink">{messageProviderName}</span>).
          </p>
        </div>
        <div className="flex items-center justify-between gap-3 py-3 text-xs">
          <div>
            <div className="font-semibold text-ink">Guest requests &amp; privacy alerts</div>
            <div className="text-mute">
              Find-me requests, approval requests, and privacy concerns (&gt;48h escalated).
            </div>
          </div>
          <span className="rounded-full bg-accent-soft px-2.5 py-0.5 font-semibold text-accent">
            Active
          </span>
        </div>
        <div className="flex items-center justify-between gap-3 py-3 text-xs">
          <div>
            <div className="font-semibold text-ink">Payout security codes</div>
            <div className="text-mute">
              One-time email codes and confirmation alerts whenever bank details change.
            </div>
          </div>
          <span className="rounded-full bg-accent-soft px-2.5 py-0.5 font-semibold text-accent">
            Required
          </span>
        </div>
        <div className="flex items-center justify-between gap-3 pt-3 text-xs">
          <div>
            <div className="font-semibold text-ink">Gallery expiry reminders</div>
            <div className="text-mute">
              Surfaced on your Dashboard 14 days before a live gallery expires.
            </div>
          </div>
          <span className="rounded-full bg-accent-soft px-2.5 py-0.5 font-semibold text-accent">
            Active
          </span>
        </div>
      </section>
    </div>
  );
}
