"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import { EventGalleryTab } from "@/components/photographer/EventGalleryTab";
import { EventShareTab } from "@/components/photographer/EventShareTab";
import { EventUploadTab } from "@/components/photographer/EventUploadTab";
import { useToast } from "@/components/photographer/ToastProvider";
import { getCsrfHeaders } from "@/lib/client-csrf";

type TabKey = "upload" | "gallery" | "share" | "requests" | "sales";

export interface EventDetailData {
  id: string;
  title: string;
  dateLabel: string;
  status: "DRAFT" | "PROCESSING" | "LIVE" | "CLOSED" | "ARCHIVED";
  accessMode: "PUBLIC" | "PIN" | "APPROVAL";
  faceSearchEnabled: boolean;
  pin: string | null;
  eventUrl: string;
  whatsappMessage: string;
  whatsappUrl: string;
  openRequestCount: number;
  stats: {
    uploaded: number;
    processed: number;
    facesIndexed: number;
    failed: number;
    pending: number;
  };
}

export function EventDetailClient({ event }: { event: EventDetailData }) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { showToast } = useToast();

  const initialTabParam = searchParams.get("tab");
  const initialTab: TabKey =
    initialTabParam === "gallery" ||
    initialTabParam === "share" ||
    initialTabParam === "requests" ||
    initialTabParam === "sales"
      ? initialTabParam
      : "upload";

  const [tab, setTab] = useState<TabKey>(initialTab);
  const [status, setStatus] = useState(event.status);
  const [updatingStatus, setUpdatingStatus] = useState(false);

  const accessLabel =
    event.accessMode === "PIN"
      ? "PIN"
      : event.accessMode === "APPROVAL"
        ? "Approval"
        : "Public";

  async function updateEventStatus(nextStatus: "LIVE" | "CLOSED") {
    setUpdatingStatus(true);
    try {
      const res = await fetch(`/api/events/${event.id}`, {
        method: "PATCH",
        headers: getCsrfHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({ status: nextStatus }),
      });
      const data = (await res.json()) as { error?: { message?: string } };
      if (!res.ok) {
        showToast(data.error?.message ?? "Could not update event status");
        return;
      }
      setStatus(nextStatus);
      showToast(nextStatus === "LIVE" ? "Event is now Live" : "Event closed");
      router.refresh();
    } finally {
      setUpdatingStatus(false);
    }
  }

  const statusPillClass =
    status === "LIVE"
      ? "bg-accent-soft text-accent"
      : status === "CLOSED" || status === "ARCHIVED"
        ? "bg-warn text-[#7a5a10]"
        : "bg-[#ece5d8] text-mute";

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div>
          <Link href="/dashboard/events" className="btn-ghost px-3 py-1.5 text-xs">
            ← Events
          </Link>
          <h1 className="mt-2.5 text-[28px] leading-tight">{event.title}</h1>
          <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-mute">
            <span>{event.dateLabel}</span>
            <span>·</span>
            <span className={`rounded-full px-2.5 py-0.5 font-semibold ${statusPillClass}`}>
              {status.charAt(0) + status.slice(1).toLowerCase()}
            </span>
            <span>·</span>
            <span>Access: {accessLabel}</span>
          </div>
        </div>

        <div className="flex flex-wrap gap-2">
          {status === "DRAFT" && (
            <button
              type="button"
              disabled={updatingStatus}
              onClick={() => void updateEventStatus("LIVE")}
              className="btn-primary px-4 py-2 text-xs"
            >
              Go live
            </button>
          )}
          {status === "LIVE" && (
            <button
              type="button"
              disabled={updatingStatus}
              onClick={() => void updateEventStatus("CLOSED")}
              className="btn-ghost px-4 py-2 text-xs"
            >
              Close event
            </button>
          )}
          <button
            type="button"
            onClick={() => setTab("share")}
            className="btn-ghost px-4 py-2 text-xs"
          >
            Share
          </button>
        </div>
      </div>

      {/* Tabs matching prototype */}
      <div
        role="tablist"
        aria-label="Event sections"
        className="mb-5 flex gap-1 overflow-x-auto border-b border-line"
      >
        {(
          [
            ["upload", "Upload"],
            ["gallery", "Gallery"],
            ["share", "Share"],
            ["requests", `Requests (${event.openRequestCount})`],
            ["sales", "Sales"],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            role="tab"
            type="button"
            aria-selected={tab === key}
            onClick={() => setTab(key)}
            className={`whitespace-nowrap border-b-2 px-3.5 py-2.5 text-sm transition ${
              tab === key
                ? "border-accent font-semibold text-accent"
                : "border-transparent font-medium text-mute hover:text-ink"
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === "upload" && (
        <EventUploadTab eventId={event.id} initialStats={event.stats} />
      )}

      {tab === "gallery" && (
        <EventGalleryTab
          eventId={event.id}
          faceSearchEnabled={event.faceSearchEnabled}
        />
      )}

      {tab === "share" && (
        <EventShareTab
          eventId={event.id}
          accessMode={event.accessMode}
          eventUrl={event.eventUrl}
          initialPin={event.pin}
          initialWhatsAppMessage={event.whatsappMessage}
          initialWhatsAppUrl={event.whatsappUrl}
        />
      )}

      {tab === "requests" && (
        <div className="surface-card p-6 text-center text-sm text-mute">
          No open requests for this event yet. Guest request handling and approval actions
          will connect here in Phases 2 &amp; 5.
        </div>
      )}

      {tab === "sales" && (
        <div className="surface-card p-6 text-center text-sm text-mute">
          Event analytics, revenue-by-day charts, purchase reconciliation, and CSV export
          arrive in Phase 5 after payments are wired in Phase 3.
        </div>
      )}
    </div>
  );
}
