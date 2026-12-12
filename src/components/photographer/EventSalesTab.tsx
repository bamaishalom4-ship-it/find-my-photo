"use client";

import { useCallback, useEffect, useState } from "react";
import { useToast } from "@/components/photographer/ToastProvider";
import type { EventPurchaseRow, EventSalesAnalytics } from "@/lib/analytics";
import { getCsrfHeaders } from "@/lib/client-csrf";
import { formatMinorCurrency } from "@/lib/money";

function PurchaseStatusPill({ status }: { status: EventPurchaseRow["status"] }) {
  const styles =
    status === "PAID"
      ? "bg-accent-soft text-accent"
      : status === "PENDING"
        ? "bg-warn text-[#7a5a10]"
        : status === "REFUNDED" || status === "DISPUTED" || status === "FAILED"
          ? "bg-danger-soft text-danger"
          : "bg-[#ece5d8] text-mute";
  const label =
    status === "PENDING"
      ? "Pending"
      : status.charAt(0) + status.slice(1).toLowerCase();

  return (
    <span className={`inline-block rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${styles}`}>
      {label}
    </span>
  );
}

export function EventSalesTab({ eventId }: { eventId: string }) {
  const { showToast } = useToast();
  const [analytics, setAnalytics] = useState<EventSalesAnalytics | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [refundTarget, setRefundTarget] = useState<EventPurchaseRow | null>(null);
  const [refunding, setRefunding] = useState(false);

  const fetchSalesData = useCallback(async () => {
    const res = await fetch(`/api/events/${eventId}/sales`, { cache: "no-store" });
    const data = (await res.json()) as {
      analytics?: EventSalesAnalytics;
      error?: { message?: string };
    };
    if (!res.ok || !data.analytics) {
      throw new Error(data.error?.message ?? "Could not load sales analytics.");
    }
    return data.analytics;
  }, [eventId]);

  const loadSales = useCallback(async () => {
    try {
      const next = await fetchSalesData();
      setError(null);
      setAnalytics(next);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Network error while loading sales."
      );
    } finally {
      setLoading(false);
    }
  }, [fetchSalesData]);

  useEffect(() => {
    let active = true;
    fetchSalesData()
      .then((next) => {
        if (!active) return;
        setError(null);
        setAnalytics(next);
      })
      .catch((err: unknown) => {
        if (!active) return;
        setError(
          err instanceof Error ? err.message : "Network error while loading sales."
        );
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [fetchSalesData]);

  async function confirmRefund() {
    if (!refundTarget) return;
    setRefunding(true);
    try {
      const res = await fetch(
        `/api/events/${eventId}/purchases/${refundTarget.id}/refund`,
        {
          method: "POST",
          headers: getCsrfHeaders({ "Content-Type": "application/json" }),
          body: JSON.stringify({ status: "REFUNDED" }),
        }
      );
      const data = (await res.json()) as { error?: { message?: string } };
      if (!res.ok) {
        showToast(data.error?.message ?? "Could not refund purchase.");
        return;
      }
      showToast("Purchase refunded and entitlements revoked");
      setRefundTarget(null);
      await loadSales();
    } catch {
      showToast("Network error while issuing refund.");
    } finally {
      setRefunding(false);
    }
  }

  if (loading) {
    return (
      <div className="surface-card p-6 text-center text-sm text-mute">
        Loading sales analytics…
      </div>
    );
  }

  if (error || !analytics) {
    return (
      <div className="surface-card p-6 text-center text-xs text-danger">
        {error ?? "Could not load sales analytics."}
      </div>
    );
  }

  const maxDayGross = Math.max(
    1,
    ...analytics.revenueByDay.map((d) => d.grossInt)
  );

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="surface-card p-4">
          <div className="text-xs text-mute">Views</div>
          <div className="mt-1 font-serif text-[26px] font-semibold">{analytics.views}</div>
        </div>
        <div className="surface-card p-4">
          <div className="text-xs text-mute">Selfie searches</div>
          <div className="mt-1 font-serif text-[26px] font-semibold">
            {analytics.selfieSearches}
          </div>
        </div>
        <div className="surface-card p-4">
          <div className="text-xs text-mute">Match rate</div>
          <div className="mt-1 font-serif text-[26px] font-semibold">
            {analytics.matchRatePct !== null ? `${analytics.matchRatePct}%` : "—"}
          </div>
        </div>
        <div className="surface-card p-4">
          <div className="text-xs text-mute">Conversion</div>
          <div className="mt-1 font-serif text-[26px] font-semibold">
            {analytics.conversionPct !== null ? `${analytics.conversionPct}%` : "—"}
          </div>
        </div>
      </div>

      <div className="surface-card p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-base">Revenue by day</h3>
            <p className="text-xs text-mute">
              Paid sales (last 7 days) · Net earned:{" "}
              <span className="font-semibold text-ink">
                {formatMinorCurrency(analytics.totals.netInt, analytics.currency)}
              </span>{" "}
              (Gross{" "}
              {formatMinorCurrency(analytics.totals.grossInt, analytics.currency)} · Fee{" "}
              {formatMinorCurrency(analytics.totals.platformFeeInt, analytics.currency)})
            </p>
          </div>
          <a
            href={`/api/events/${eventId}/sales?format=csv`}
            className="btn-ghost px-3.5 py-2 text-xs"
          >
            Export CSV
          </a>
        </div>

        <div
          aria-label="Revenue by day bar chart"
          className="mt-5 flex h-36 items-end gap-2.5 pb-6"
        >
          {analytics.revenueByDay.map((day) => {
            const pct =
              day.grossInt > 0 ? Math.max(8, Math.round((day.grossInt / maxDayGross) * 100)) : 4;
            return (
              <div
                key={day.date}
                title={`${day.date}: ${formatMinorCurrency(day.grossInt, analytics.currency)} (${day.count} paid)`}
                className="relative flex h-full flex-1 flex-col items-center justify-end"
              >
                <div
                  style={{ height: `${pct}%` }}
                  className={`w-full rounded-t-md transition-all ${
                    day.grossInt > 0 ? "bg-accent" : "bg-[#e7dfd1]"
                  }`}
                />
                <span className="absolute -bottom-5 text-[11px] font-medium text-mute">
                  {day.dayLabel}
                </span>
              </div>
            );
          })}
        </div>
      </div>

      <div className="surface-card p-5">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-base">Recent purchases</h3>
          <div className="text-xs text-mute">
            {analytics.totals.paidCount} paid
            {analytics.totals.pendingCount > 0 && ` · ${analytics.totals.pendingCount} pending`}
            {analytics.totals.refundedCount > 0 &&
              ` · ${analytics.totals.refundedCount} refunded`}
          </div>
        </div>

        {analytics.purchases.length === 0 ? (
          <p className="py-8 text-center text-sm text-mute">
            No purchases recorded for this event yet.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-line text-[11px] uppercase tracking-wider text-mute">
                  <th className="py-2 pr-3 font-semibold">Guest</th>
                  <th className="py-2 pr-3 font-semibold">Items</th>
                  <th className="py-2 pr-3 font-semibold">Gross</th>
                  <th className="py-2 pr-3 font-semibold">Fee</th>
                  <th className="py-2 pr-3 font-semibold">Net</th>
                  <th className="py-2 pr-3 font-semibold">Status</th>
                  <th className="py-2 text-right font-semibold">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {analytics.purchases.map((p) => (
                  <tr key={p.id}>
                    <td className="py-2.5 pr-3 font-medium text-ink">{p.guestLabel}</td>
                    <td className="py-2.5 pr-3 text-mute">{p.itemsSummary}</td>
                    <td className="py-2.5 pr-3">
                      {formatMinorCurrency(p.amountInt, p.currency)}
                    </td>
                    <td className="py-2.5 pr-3 text-mute">
                      {formatMinorCurrency(p.platformFeeInt, p.currency)}
                    </td>
                    <td className="py-2.5 pr-3 font-semibold">
                      {formatMinorCurrency(p.netInt, p.currency)}
                    </td>
                    <td className="py-2.5 pr-3">
                      <PurchaseStatusPill status={p.status} />
                    </td>
                    <td className="py-2.5 text-right">
                      {p.status === "PAID" || p.status === "DISPUTED" ? (
                        <button
                          type="button"
                          onClick={() => setRefundTarget(p)}
                          className="text-xs font-semibold text-danger underline hover:opacity-80"
                        >
                          Refund
                        </button>
                      ) : (
                        <span className="text-mute">—</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        <p className="mt-3 text-xs text-mute">
          Totals reconcile with payment records. Refunded purchases are removed from net
          revenue.
        </p>
      </div>

      {refundTarget && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="refund-modal-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-ink/50 p-4"
        >
          <div className="w-full max-w-md rounded-2xl bg-card p-6 shadow-xl">
            <h3 id="refund-modal-title" className="text-lg">
              Refund this purchase?
            </h3>
            <p className="mt-2 text-xs leading-relaxed text-mute">
              Refunding{" "}
              <strong className="text-ink">
                {formatMinorCurrency(refundTarget.amountInt, refundTarget.currency)}
              </strong>{" "}
              for {refundTarget.guestLabel} ({refundTarget.itemsSummary}) will revoke the
              guest&apos;s download entitlements and remove this sale from your net
              revenue. This cannot be undone.
            </p>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                disabled={refunding}
                onClick={() => setRefundTarget(null)}
                className="btn-ghost px-4 py-2 text-xs"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={refunding}
                onClick={() => void confirmRefund()}
                className="btn-danger px-4 py-2 text-xs"
              >
                {refunding ? "Refunding…" : "Refund purchase"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
