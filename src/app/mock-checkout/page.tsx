"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import { getCsrfHeaders } from "@/lib/client-csrf";

function MockCheckoutInner() {
  const router = useRouter();
  const params = useSearchParams();
  const reference = params.get("reference") || "";
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  async function complete(outcome: "PAID" | "PENDING" | "FAILED") {
    setBusy(true);
    setMessage(null);
    try {
      const res = await fetch("/api/mock-checkout/complete", {
        method: "POST",
        headers: getCsrfHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({ reference, outcome }),
      });
      if (!res.ok) {
        setMessage("Could not simulate payment.");
        return;
      }
      if (window.history.length > 1) {
        router.back();
      } else {
        router.push("/");
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col justify-center px-5 py-10">
      <div className="surface-card space-y-4 p-6">
        <span className="inline-block rounded-full bg-warn px-3 py-1 text-xs font-semibold text-[#5d4710]">
          Sandbox Mock Checkout
        </span>
        <h1 className="text-2xl">Simulate Paystack Payment</h1>
        <p className="text-xs text-mute">
          Reference: <code className="font-mono text-ink">{reference || "missing"}</code>
        </p>
        <p className="text-xs text-mute">
          No real money is charged. Choose an outcome to test webhook/verification &amp;
          unlocking:
        </p>

        {message && (
          <div className="rounded-xl bg-danger-soft p-3 text-xs text-danger">{message}</div>
        )}

        <div className="space-y-2 pt-2">
          <button
            type="button"
            disabled={busy || !reference}
            onClick={() => void complete("PAID")}
            className="btn-primary w-full"
          >
            Simulate Successful Payment
          </button>
          <button
            type="button"
            disabled={busy || !reference}
            onClick={() => void complete("PENDING")}
            className="btn-ghost w-full"
          >
            Simulate Pending Bank Transfer
          </button>
          <button
            type="button"
            disabled={busy || !reference}
            onClick={() => void complete("FAILED")}
            className="w-full rounded-xl bg-danger-soft py-3 text-xs font-semibold text-danger"
          >
            Simulate Failed / Cancelled Payment
          </button>
        </div>
      </div>
    </main>
  );
}

export default function MockCheckoutPage() {
  return (
    <Suspense fallback={<div className="p-10 text-center text-sm text-mute">Loading…</div>}>
      <MockCheckoutInner />
    </Suspense>
  );
}
