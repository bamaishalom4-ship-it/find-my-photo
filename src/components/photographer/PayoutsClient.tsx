"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { useToast } from "@/components/photographer/ToastProvider";
import type { PayoutSummary } from "@/lib/analytics";
import { getCsrfHeaders } from "@/lib/client-csrf";
import { formatMinorCurrency } from "@/lib/money";

function PayoutStatusPill({ status }: { status: PayoutSummary["payouts"][number]["status"] }) {
  const styles =
    status === "PAID"
      ? "bg-accent-soft text-accent"
      : status === "PROCESSING" || status === "PENDING"
        ? "bg-warn text-[#7a5a10]"
        : "bg-danger-soft text-danger";
  return (
    <span className={`inline-block rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${styles}`}>
      {status.charAt(0) + status.slice(1).toLowerCase()}
    </span>
  );
}

function formatPeriod(startIso: string, endIso: string): string {
  const start = new Date(startIso);
  const end = new Date(endIso);
  const s = start.toLocaleDateString("en-GB", { day: "numeric", month: "short" });
  const e = end.toLocaleDateString("en-GB", { day: "numeric", month: "short" });
  return `${s} – ${e}`;
}

export function PayoutsClient({
  initialSummary,
  payoutProviderMode,
}: {
  initialSummary: PayoutSummary;
  payoutProviderMode: string;
}) {
  const router = useRouter();
  const { showToast } = useToast();

  const [method, setMethod] = useState(initialSummary.method);
  const [modalOpen, setModalOpen] = useState(false);
  const [step, setStep] = useState<"request" | "verify">("request");
  const [maskedEmail, setMaskedEmail] = useState<string | null>(null);
  const [sendingOtp, setSendingOtp] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [code, setCode] = useState("");
  const [bankName, setBankName] = useState(method.bankName ?? "");
  const [accountNumber, setAccountNumber] = useState("");
  const [accountName, setAccountName] = useState(method.accountName ?? "");

  function openChangeModal() {
    setError(null);
    setStep("request");
    setCode("");
    setBankName(method.bankName ?? "");
    setAccountNumber("");
    setAccountName(method.accountName ?? "");
    setModalOpen(true);
  }

  async function requestOtp() {
    setSendingOtp(true);
    setError(null);
    try {
      const res = await fetch("/api/payouts/method/request-otp", {
        method: "POST",
        headers: getCsrfHeaders(),
      });
      const data = (await res.json()) as {
        maskedEmail?: string;
        error?: { message?: string };
      };
      if (!res.ok) {
        setError(data.error?.message ?? "Could not send verification code.");
        return;
      }
      setMaskedEmail(data.maskedEmail ?? "your email");
      setStep("verify");
      showToast("Verification code sent to your email");
    } catch {
      setError("Network error while sending verification code.");
    } finally {
      setSendingOtp(false);
    }
  }

  async function submitMethodUpdate(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const res = await fetch("/api/payouts/method/update", {
        method: "POST",
        headers: getCsrfHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({
          code: code.trim(),
          bankName: bankName.trim(),
          accountNumber: accountNumber.trim(),
          accountName: accountName.trim(),
        }),
      });
      const data = (await res.json()) as {
        method?: PayoutSummary["method"];
        error?: { message?: string };
      };
      if (!res.ok || !data.method) {
        setError(data.error?.message ?? "Could not update payout details.");
        return;
      }
      setMethod(data.method);
      setModalOpen(false);
      showToast("Payout bank details updated");
      router.refresh();
    } catch {
      setError("Network error while saving payout details.");
    } finally {
      setSaving(false);
    }
  }

  const nextPayoutLabel = new Date(initialSummary.nextPayoutDate).toLocaleDateString("en-GB", {
    weekday: "short",
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  });

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-[28px]">Payouts</h1>
        <p className="mt-1 text-sm text-mute">Net earnings after platform fees.</p>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div className="surface-card p-4">
          <div className="text-xs text-mute">Available</div>
          <div className="mt-1 font-serif text-[26px] font-semibold">
            {formatMinorCurrency(initialSummary.availableMinor, initialSummary.currency)}
          </div>
          <div className="mt-0.5 text-xs text-accent">Next payout {nextPayoutLabel}</div>
        </div>
        <div className="surface-card p-4">
          <div className="text-xs text-mute">Pending (clearing)</div>
          <div className="mt-1 font-serif text-[26px] font-semibold">
            {formatMinorCurrency(initialSummary.pendingClearingMinor, initialSummary.currency)}
          </div>
          <div className="mt-0.5 text-xs text-mute">Clears 48 hours after payment</div>
        </div>
        <div className="surface-card p-4">
          <div className="text-xs text-mute">Paid out all time</div>
          <div className="mt-1 font-serif text-[26px] font-semibold">
            {formatMinorCurrency(initialSummary.paidOutAllTimeMinor, initialSummary.currency)}
          </div>
          <div className="mt-0.5 text-xs text-mute">
            Total net earned:{" "}
            {formatMinorCurrency(initialSummary.totalEarnedNetMinor, initialSummary.currency)}
          </div>
        </div>
      </div>

      <div className="surface-card p-5">
        <h2 className="text-base">Payout method</h2>
        <div className="mt-3 flex flex-wrap items-center justify-between gap-3 text-sm">
          <div>
            <div className="font-semibold text-ink">
              {method.bankName
                ? `${method.bankName} ${method.accountMasked ?? ""}`
                : "No payout account configured yet"}
            </div>
            <div className="text-xs text-mute">
              {method.accountName
                ? `${method.accountName} · ${method.verified ? "verified" : "verification pending"}`
                : "Add a bank account to receive weekly settlements."}
            </div>
          </div>

          <button
            type="button"
            onClick={openChangeModal}
            className="btn-ghost px-3.5 py-2 text-xs"
          >
            {method.bankName ? "Change" : "Add bank account"}
          </button>
        </div>

        <div className="mt-4 rounded-xl bg-[#fbf8f2] px-3.5 py-2.5 text-xs text-mute">
          Changing payout details requires a one-time verification code sent to your email.
          Settlement mode:{" "}
          <span className="font-semibold text-ink">
            {payoutProviderMode.replaceAll("_", " ")}
          </span>
          .
        </div>
      </div>

      <div className="surface-card p-5">
        <h2 className="mb-3 text-base">History</h2>

        {initialSummary.payouts.length === 0 ? (
          <p className="py-6 text-center text-sm text-mute">
            No completed payouts yet. Weekly settlements and downloadable CSV statements
            will appear here.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-line text-[11px] uppercase tracking-wider text-mute">
                  <th className="py-2 pr-3 font-semibold">Date</th>
                  <th className="py-2 pr-3 font-semibold">Period</th>
                  <th className="py-2 pr-3 font-semibold">Gross</th>
                  <th className="py-2 pr-3 font-semibold">Fee</th>
                  <th className="py-2 pr-3 font-semibold">Net</th>
                  <th className="py-2 pr-3 font-semibold">Status</th>
                  <th className="py-2 text-right font-semibold">Statement</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {initialSummary.payouts.map((p) => (
                  <tr key={p.id}>
                    <td className="py-2.5 pr-3 font-medium text-ink">
                      {new Date(p.paidAt ?? p.createdAt).toLocaleDateString("en-GB", {
                        day: "numeric",
                        month: "short",
                      })}
                    </td>
                    <td className="py-2.5 pr-3 text-mute">
                      {formatPeriod(p.periodStart, p.periodEnd)}
                    </td>
                    <td className="py-2.5 pr-3">
                      {formatMinorCurrency(p.grossInt, p.currency)}
                    </td>
                    <td className="py-2.5 pr-3 text-mute">
                      {formatMinorCurrency(p.platformFeeInt, p.currency)}
                    </td>
                    <td className="py-2.5 pr-3 font-semibold">
                      {formatMinorCurrency(p.netInt, p.currency)}
                    </td>
                    <td className="py-2.5 pr-3">
                      <PayoutStatusPill status={p.status} />
                    </td>
                    <td className="py-2.5 text-right">
                      <a
                        href={`/api/payouts/${p.id}/statement`}
                        className="font-semibold text-accent underline hover:opacity-80"
                      >
                        Download CSV
                      </a>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {modalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="payout-method-modal-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-ink/50 p-4"
        >
          <div className="w-full max-w-md rounded-2xl bg-card p-6 shadow-xl">
            <h3 id="payout-method-modal-title" className="text-lg">
              {method.bankName ? "Change payout bank details" : "Add payout bank details"}
            </h3>

            {step === "request" ? (
              <div className="mt-3 space-y-4">
                <p className="text-xs leading-relaxed text-mute">
                  To protect your earnings, changing payout bank details requires a 6-digit
                  verification code sent to your account email address.
                </p>

                {error && (
                  <div className="rounded-xl bg-danger-soft px-3.5 py-2.5 text-xs text-danger">
                    {error}
                  </div>
                )}

                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setModalOpen(false)}
                    className="btn-ghost px-4 py-2 text-xs"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={sendingOtp}
                    onClick={() => void requestOtp()}
                    className="btn-primary px-4 py-2 text-xs"
                  >
                    {sendingOtp ? "Sending code…" : "Send verification code"}
                  </button>
                </div>
              </div>
            ) : (
              <form onSubmit={submitMethodUpdate} className="mt-3 space-y-3">
                <div className="rounded-xl bg-accent-soft px-3 py-2 text-xs text-accent">
                  Enter the 6-digit code sent to <strong>{maskedEmail}</strong> (valid for
                  15 minutes).
                </div>

                <div>
                  <label htmlFor="payout-otp" className="mb-1 block text-xs font-semibold">
                    Email verification code
                  </label>
                  <input
                    id="payout-otp"
                    type="text"
                    inputMode="numeric"
                    pattern="\d{6}"
                    maxLength={6}
                    required
                    value={code}
                    onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
                    placeholder="123456"
                    className="field-input tracking-widest"
                  />
                </div>

                <div>
                  <label htmlFor="payout-bank" className="mb-1 block text-xs font-semibold">
                    Bank name
                  </label>
                  <input
                    id="payout-bank"
                    type="text"
                    required
                    minLength={2}
                    value={bankName}
                    onChange={(e) => setBankName(e.target.value)}
                    placeholder="GTBank"
                    className="field-input"
                  />
                </div>

                <div>
                  <label
                    htmlFor="payout-account-number"
                    className="mb-1 block text-xs font-semibold"
                  >
                    Account number
                  </label>
                  <input
                    id="payout-account-number"
                    type="text"
                    inputMode="numeric"
                    required
                    minLength={8}
                    maxLength={20}
                    value={accountNumber}
                    onChange={(e) => setAccountNumber(e.target.value.replace(/\D/g, ""))}
                    placeholder="0123456789"
                    className="field-input"
                  />
                </div>

                <div>
                  <label
                    htmlFor="payout-account-name"
                    className="mb-1 block text-xs font-semibold"
                  >
                    Account holder name
                  </label>
                  <input
                    id="payout-account-name"
                    type="text"
                    required
                    minLength={2}
                    value={accountName}
                    onChange={(e) => setAccountName(e.target.value)}
                    placeholder="Lumen Studio Ltd"
                    className="field-input"
                  />
                </div>

                {error && (
                  <div className="rounded-xl bg-danger-soft px-3.5 py-2.5 text-xs text-danger">
                    {error}
                  </div>
                )}

                <div className="flex items-center justify-between pt-2">
                  <button
                    type="button"
                    disabled={sendingOtp}
                    onClick={() => void requestOtp()}
                    className="text-xs font-semibold text-accent underline"
                  >
                    Resend code
                  </button>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => setModalOpen(false)}
                      className="btn-ghost px-4 py-2 text-xs"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={saving}
                      className="btn-primary px-4 py-2 text-xs"
                    >
                      {saving ? "Saving…" : "Save bank account"}
                    </button>
                  </div>
                </div>
              </form>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
