"use client";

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
  totpEnabled,
  plan,
}: StudioSettingsClientProps) {
  const { showToast } = useToast();
  const [displayName, setDisplayName] = useState(initialStudio.displayName);
  const [slug, setSlug] = useState(initialStudio.slug);
  const [bio, setBio] = useState(initialStudio.bio);
  const [publicProfileEnabled, setPublicProfileEnabled] = useState(
    initialStudio.publicProfileEnabled
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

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
    } catch {
      setError("Network error while saving settings.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-[28px]">Settings</h1>
        <p className="mt-1 text-sm text-mute">
          Studio profile, account security, and plan limits.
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

      <section className="surface-card space-y-3 p-5">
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
          </div>
          <div className="rounded-xl bg-[#fbf8f2] p-3">
            <div className="text-xs text-mute">Plan</div>
            <div className="mt-0.5 font-semibold">{plan.name}</div>
            <div className="text-xs text-mute">
              {plan.eventsUsed} / {plan.maxEvents} events used
            </div>
          </div>
        </div>
        <div className="pt-2">
          <AuthActions />
        </div>
      </section>
    </div>
  );
}
