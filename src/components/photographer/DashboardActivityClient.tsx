"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useToast } from "@/components/photographer/ToastProvider";
import type { DashboardActivityItem } from "@/lib/analytics";
import { getCsrfHeaders } from "@/lib/client-csrf";

export function DashboardActivityClient({
  items,
}: {
  items: DashboardActivityItem[];
}) {
  const router = useRouter();
  const { showToast } = useToast();
  const [extendingId, setExtendingId] = useState<string | null>(null);
  const [extendedIds, setExtendedIds] = useState<Record<string, boolean>>({});

  async function handleExtend(eventId: string) {
    setExtendingId(eventId);
    try {
      const res = await fetch(`/api/events/${eventId}`, {
        method: "PATCH",
        headers: getCsrfHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({ extendDays: 30 }),
      });
      const data = (await res.json()) as { error?: { message?: string } };
      if (!res.ok) {
        showToast(data.error?.message ?? "Could not extend gallery expiry.");
        return;
      }
      setExtendedIds((prev) => ({ ...prev, [eventId]: true }));
      showToast("Gallery extended by 30 days");
      router.refresh();
    } catch {
      showToast("Network error while extending gallery.");
    } finally {
      setExtendingId(null);
    }
  }

  if (items.length === 0) {
    return (
      <p className="py-6 text-xs text-mute">
        Activity such as new purchases, privacy requests, and expiring galleries will appear
        here.
      </p>
    );
  }

  return (
    <div className="divide-y divide-line">
      {items.map((item) => {
        const isExtended = item.extendableEventId
          ? Boolean(extendedIds[item.extendableEventId])
          : false;

        return (
          <div key={item.id} className="flex items-center justify-between gap-3 py-3">
            <div className="min-w-0 flex-1">
              <div className="truncate text-sm font-semibold text-ink">{item.title}</div>
              <div className="truncate text-xs text-mute">{item.subtitle}</div>
            </div>

            {item.extendableEventId && (
              <button
                type="button"
                disabled={extendingId === item.extendableEventId || isExtended}
                onClick={() => void handleExtend(item.extendableEventId!)}
                className="btn-ghost flex-none px-3 py-1.5 text-xs disabled:opacity-60"
              >
                {isExtended
                  ? "Extended"
                  : extendingId === item.extendableEventId
                    ? "Extending…"
                    : "Extend"}
              </button>
            )}

            {item.actionHref && item.actionLabel && (
              <Link
                href={item.actionHref}
                className="btn-ghost flex-none px-3 py-1.5 text-xs"
              >
                {item.actionLabel}
              </Link>
            )}
          </div>
        );
      })}
    </div>
  );
}
