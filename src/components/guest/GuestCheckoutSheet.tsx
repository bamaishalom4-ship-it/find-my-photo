"use client";

import { useState } from "react";
import { getCsrfHeaders } from "@/lib/client-csrf";
import { formatMinorCurrency } from "@/lib/money";

interface GuestCheckoutSheetProps {
  eventSlug: string;
  currency: string;
  selectedPhotoIds: string[];
  matchTotal: number;
  amountInt: number;
  feeInt: number;
  totalChargedInt: number;
  sponsoredMode: "NONE" | "FREE_HIGHLIGHTS" | "FULL_SPONSORED";
  onClose: () => void;
  onUnlocked: (message: string) => void;
  onToast: (msg: string) => void;
}

export function GuestCheckoutSheet({
  eventSlug,
  currency,
  selectedPhotoIds,
  matchTotal,
  amountInt,
  feeInt,
  totalChargedInt,
  sponsoredMode,
  onClose,
  onUnlocked,
  onToast,
}: GuestCheckoutSheetProps) {
  const [channel, setChannel] = useState<"card" | "bank_transfer" | "ussd">("card");
  const [recoveryPhone, setRecoveryPhone] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sharedLink, setSharedLink] = useState<{
    mode: "PAY_LATER" | "THIRD_PARTY";
    payUrl: string;
    whatsappShareUrl: string;
  } | null>(null);

  async function runCheckout(mode: "PAY_NOW" | "PAY_LATER" | "THIRD_PARTY") {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/guest/events/${eventSlug}/checkout`, {
        method: "POST",
        headers: getCsrfHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({
          photoIds: selectedPhotoIds.length > 0 ? selectedPhotoIds : undefined,
          isWholeGallery: selectedPhotoIds.length === 0,
          mode,
          channel,
          ...(recoveryPhone.trim() ? { recoveryPhone: recoveryPhone.trim() } : {}),
        }),
      });
      const data = (await res.json()) as {
        status?: string;
        authorizationUrl?: string;
        payUrl?: string;
        whatsappShareUrl?: string;
        error?: { message?: string };
      };

      if (!res.ok) {
        setError(data.error?.message ?? "Could not start checkout.");
        return;
      }

      if (data.status === "UNLOCKED_FREE" || data.status === "ALREADY_OWNED_OR_FREE") {
        onUnlocked("Your photos are unlocked!");
        return;
      }

      if ((mode === "PAY_LATER" || mode === "THIRD_PARTY") && data.payUrl) {
        setSharedLink({
          mode,
          payUrl: data.payUrl,
          whatsappShareUrl: data.whatsappShareUrl ?? data.payUrl,
        });
        return;
      }

      if (data.authorizationUrl) {
        window.location.href = data.authorizationUrl;
      }
    } catch {
      setError("Network error while starting payment. Please retry.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-40 flex items-end justify-center bg-ink/55 sm:items-center sm:p-4"
      onClick={onClose}
    >
      <div
        className="max-h-[90vh] w-full max-w-md overflow-y-auto rounded-t-3xl bg-card p-6 sm:rounded-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <h2 className="text-xl">
          {sponsoredMode === "FULL_SPONSORED" ? "Unlock free event photos" : "Pay to unlock"}
        </h2>

        {sharedLink ? (
          <div className="mt-4 space-y-3">
            <p className="text-sm text-mute">
              {sharedLink.mode === "THIRD_PARTY"
                ? "Share this link with someone else so they can pay on your behalf:"
                : "Save or send this link to finish paying later (valid 48 hours):"}
            </p>
            <input
              type="text"
              readOnly
              value={sharedLink.payUrl}
              className="field-input bg-[#fbf8f2] font-mono text-xs"
            />
            <div className="flex flex-wrap gap-2">
              <a
                href={sharedLink.whatsappShareUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="btn-primary flex-1 text-center text-xs"
              >
                Send via WhatsApp
              </a>
              <button
                type="button"
                onClick={async () => {
                  await navigator.clipboard.writeText(sharedLink.payUrl).catch(() => {});
                  onToast("Payment link copied");
                }}
                className="btn-ghost px-4 text-xs"
              >
                Copy link
              </button>
            </div>
            <button type="button" onClick={onClose} className="btn-ghost w-full text-xs">
              Done
            </button>
          </div>
        ) : (
          <>
            <div className="my-4 space-y-1.5 text-sm">
              <div className="flex justify-between text-mute">
                <span>
                  {selectedPhotoIds.length > 0
                    ? `${selectedPhotoIds.length} selected photo${selectedPhotoIds.length > 1 ? "s" : ""}`
                    : `All ${matchTotal} photos`}
                </span>
                <strong className="text-ink">
                  {formatMinorCurrency(amountInt, currency)}
                </strong>
              </div>
              <div className="flex justify-between text-mute">
                <span>Processing fee</span>
                <strong className="text-ink">{formatMinorCurrency(feeInt, currency)}</strong>
              </div>
              <div className="mt-2 flex justify-between border-t border-line pt-2 text-base font-semibold">
                <span>Total</span>
                <span>{formatMinorCurrency(totalChargedInt, currency)}</span>
              </div>
            </div>

            <div className="mb-3">
              <label htmlFor="rec-phone" className="mb-1 block text-xs font-semibold">
                Phone number for recovery / WhatsApp reminder (optional)
              </label>
              <input
                id="rec-phone"
                type="tel"
                value={recoveryPhone}
                onChange={(e) => setRecoveryPhone(e.target.value)}
                placeholder="e.g. 0803 123 4412"
                className="field-input text-xs"
              />
            </div>

            {totalChargedInt > 0 && (
              <div className="mb-3 space-y-2">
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
            )}

            {error && (
              <div className="mb-3 rounded-xl bg-danger-soft p-3 text-xs text-danger">
                {error}
              </div>
            )}

            <button
              type="button"
              disabled={busy}
              onClick={() => void runCheckout("PAY_NOW")}
              className="btn-primary w-full rounded-[14px] py-3.5 text-base"
            >
              {busy
                ? "Processing…"
                : totalChargedInt === 0
                  ? "Unlock free photos"
                  : `Pay ${formatMinorCurrency(totalChargedInt, currency)}`}
            </button>

            {totalChargedInt > 0 && (
              <div className="mt-2.5 grid grid-cols-2 gap-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void runCheckout("PAY_LATER")}
                  className="btn-ghost py-2 text-xs"
                >
                  Pay later link
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void runCheckout("THIRD_PARTY")}
                  className="btn-ghost py-2 text-xs"
                >
                  Ask someone to pay
                </button>
              </div>
            )}

            <button
              type="button"
              onClick={onClose}
              className="mt-2 w-full py-2 text-xs text-mute underline"
            >
              Cancel
            </button>
          </>
        )}
      </div>
    </div>
  );
}
