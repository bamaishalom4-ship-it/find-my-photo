"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { getCsrfHeaders } from "@/lib/client-csrf";
import { formatMinorCurrency } from "@/lib/money";

export interface SharedPayData {
  shareToken: string;
  purchase: {
    reference: string;
    status: string;
    payerType: string;
    itemCount: number;
    amountInt: number;
    feeInt: number;
    totalChargedInt: number;
    currency: string;
    expiresAtIso: string | null;
  };
  event: {
    title: string;
    slug: string;
    studioName: string;
  };
}

function SharedPayInner({ initial }: { initial: SharedPayData }) {
  const params = useSearchParams();
  const shouldVerify = params.get("verify") === "1";

  const [status, setStatus] = useState(initial.purchase.status);
  const [channel, setChannel] = useState<"card" | "bank_transfer" | "ussd">("card");
  const [payerEmail, setPayerEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!shouldVerify || status === "PAID") return;
    let cancelled = false;
    fetch(`/api/pay/${initial.shareToken}`, {
      method: "POST",
      headers: getCsrfHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({ action: "verify" }),
    })
      .then(async (res) => {
        if (cancelled) return;
        const data = (await res.json()) as { status?: string };
        if (data.status) setStatus(data.status);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [shouldVerify, status, initial.shareToken]);

  async function startPayment() {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/pay/${initial.shareToken}`, {
        method: "POST",
        headers: getCsrfHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({
          action: "initiate",
          channel,
          ...(payerEmail ? { payerEmail } : {}),
        }),
      });
      const data = (await res.json()) as {
        authorizationUrl?: string;
        error?: { message?: string };
      };
      if (!res.ok || !data.authorizationUrl) {
        setError(data.error?.message ?? "Could not start checkout.");
        return;
      }
      window.location.href = data.authorizationUrl;
    } catch {
      setError("Connection error. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col justify-center px-5 py-10">
      <div className="surface-card space-y-4 p-6">
        <div className="text-xs font-semibold uppercase tracking-[0.08em] text-gold">
          Photos by {initial.event.studioName}
        </div>
        <h1 className="text-2xl">{initial.event.title}</h1>
        <p className="text-xs text-mute">
          {initial.purchase.payerType === "THIRD_PARTY"
            ? "You are paying to unlock full-resolution photos for a guest at this event."
            : "Complete your saved photo order below."}
        </p>

        <div className="rounded-xl border border-line bg-[#fbf8f2] p-4 text-sm">
          <div className="flex justify-between text-mute">
            <span>{initial.purchase.itemCount} full-resolution photos</span>
            <strong className="text-ink">
              {formatMinorCurrency(initial.purchase.amountInt, initial.purchase.currency)}
            </strong>
          </div>
          <div className="mt-1 flex justify-between text-mute">
            <span>Processing fee</span>
            <strong className="text-ink">
              {formatMinorCurrency(initial.purchase.feeInt, initial.purchase.currency)}
            </strong>
          </div>
          <div className="mt-2 flex justify-between border-t border-line pt-2 font-semibold">
            <span>Total</span>
            <span>
              {formatMinorCurrency(
                initial.purchase.totalChargedInt,
                initial.purchase.currency
              )}
            </span>
          </div>
        </div>

        {status === "PAID" ? (
          <div className="space-y-3">
            <div className="rounded-xl bg-accent-soft p-4 text-center text-sm text-accent-dark">
              <strong>Payment received!</strong> The guest&apos;s full-resolution photos are
              now unlocked.
            </div>
            <Link
              href={`/e/${initial.event.slug}`}
              className="btn-primary block w-full text-center"
            >
              Open event gallery
            </Link>
          </div>
        ) : status === "EXPIRED" || status === "REFUNDED" ? (
          <div className="rounded-xl bg-warn p-4 text-sm text-[#5d4710]">
            This payment link is no longer active ({status.toLowerCase()}).
          </div>
        ) : (
          <div className="space-y-3">
            <div>
              <label htmlFor="payer-email" className="mb-1 block text-xs font-semibold">
                Receipt email (optional)
              </label>
              <input
                id="payer-email"
                type="email"
                value={payerEmail}
                onChange={(e) => setPayerEmail(e.target.value)}
                placeholder="you@example.com"
                className="field-input"
              />
            </div>

            <div className="space-y-2">
              {(
                [
                  ["card", "Card", "Visa, Mastercard, Verve"],
                  ["bank_transfer", "Bank transfer", "Pay from any banking app"],
                  ["ussd", "USSD", "No internet banking needed"],
                ] as const
              ).map(([key, label, sub]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setChannel(key)}
                  className={`flex w-full items-center gap-3 rounded-xl border p-3 text-left text-sm ${
                    channel === key
                      ? "border-accent bg-[#eef6f3]"
                      : "border-line bg-white"
                  }`}
                >
                  <span
                    className={`h-4 w-4 rounded-full border-2 ${
                      channel === key ? "border-[5px] border-accent" : "border-line"
                    }`}
                  />
                  <span>
                    <strong className="block text-ink">{label}</strong>
                    <span className="text-xs text-mute">{sub}</span>
                  </span>
                </button>
              ))}
            </div>

            {error && (
              <div className="rounded-xl bg-danger-soft p-3 text-xs text-danger">
                {error}
              </div>
            )}

            <button
              type="button"
              disabled={busy}
              onClick={() => void startPayment()}
              className="btn-primary w-full py-3.5 text-base"
            >
              {busy
                ? "Connecting…"
                : `Pay ${formatMinorCurrency(initial.purchase.totalChargedInt, initial.purchase.currency)}`}
            </button>
          </div>
        )}
      </div>
    </main>
  );
}

export function SharedPayClient({ initial }: { initial: SharedPayData }) {
  return (
    <Suspense fallback={<div className="p-10 text-center text-sm text-mute">Loading…</div>}>
      <SharedPayInner initial={initial} />
    </Suspense>
  );
}
