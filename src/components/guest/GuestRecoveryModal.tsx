"use client";

import { useState, type FormEvent } from "react";
import { getCsrfHeaders } from "@/lib/client-csrf";

interface RecoveredPhoto {
  id: string;
  thumbUrl: string;
  previewUrl: string;
}

export function GuestRecoveryModal({
  eventSlug,
  onClose,
  onRecovered,
}: {
  eventSlug: string;
  onClose: () => void;
  onRecovered: (photos: RecoveredPhoto[]) => void;
}) {
  const [step, setStep] = useState<"phone" | "code">("phone");
  const [phone, setPhone] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function requestOtp(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/guest/events/${eventSlug}/recovery/request`, {
        method: "POST",
        headers: getCsrfHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({ phone }),
      });
      const data = (await res.json()) as { message?: string; error?: { message?: string } };
      if (!res.ok) {
        setError(data.error?.message ?? "Could not send recovery code.");
        return;
      }
      setMessage(data.message ?? "Recovery code sent.");
      setStep("code");
    } finally {
      setBusy(false);
    }
  }

  async function verifyOtp(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/guest/events/${eventSlug}/recovery/verify`, {
        method: "POST",
        headers: getCsrfHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({ phone, code }),
      });
      const data = (await res.json()) as {
        photos?: RecoveredPhoto[];
        error?: { message?: string };
      };
      if (!res.ok) {
        setError(data.error?.message ?? "Invalid recovery code.");
        return;
      }
      onRecovered(data.photos ?? []);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-ink/60 p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md space-y-3 rounded-2xl bg-card p-5 shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <h2 className="text-lg">Recover unlocked photos</h2>
        <p className="text-xs text-mute">
          Lost your link or switched phones? Enter the phone number you used when unlocking
          to restore your downloads only.
        </p>

        {step === "phone" ? (
          <form onSubmit={requestOtp} className="space-y-3">
            <input
              type="tel"
              required
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="e.g. 0803 123 4412"
              className="field-input"
            />
            {error && <div className="rounded-xl bg-danger-soft p-2.5 text-xs text-danger">{error}</div>}
            <div className="flex gap-2">
              <button type="submit" disabled={busy} className="btn-primary flex-1 text-xs">
                {busy ? "Sending…" : "Send 6-digit code"}
              </button>
              <button type="button" onClick={onClose} className="btn-ghost px-4 text-xs">
                Cancel
              </button>
            </div>
          </form>
        ) : (
          <form onSubmit={verifyOtp} className="space-y-3">
            {message && (
              <div className="rounded-xl bg-accent-soft p-2.5 text-xs text-accent-dark">
                {message}
              </div>
            )}
            <input
              type="text"
              inputMode="numeric"
              pattern="[0-9]{6}"
              maxLength={6}
              required
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
              placeholder="6-digit code"
              className="field-input text-center font-mono text-lg tracking-widest"
            />
            {error && <div className="rounded-xl bg-danger-soft p-2.5 text-xs text-danger">{error}</div>}
            <div className="flex gap-2">
              <button type="submit" disabled={busy} className="btn-primary flex-1 text-xs">
                {busy ? "Verifying…" : "Restore my downloads"}
              </button>
              <button type="button" onClick={onClose} className="btn-ghost px-4 text-xs">
                Cancel
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
