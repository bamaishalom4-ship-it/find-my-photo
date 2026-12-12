"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { formatMinorCurrency } from "@/lib/money";

export interface EventListItem {
  id: string;
  title: string;
  dateIso: string;
  accessMode: "PUBLIC" | "PIN" | "APPROVAL";
  faceSearchEnabled: boolean;
  photoCount: number;
  status: string;
  currency: string;
  salesMinor: number;
  coverPhotoId: string | null;
}

function StatusPill({ status }: { status: string }) {
  const label = status.charAt(0) + status.slice(1).toLowerCase();
  const styles =
    status === "LIVE"
      ? "bg-accent-soft text-accent"
      : status === "CLOSED" || status === "ARCHIVED"
        ? "bg-warn text-[#7a5a10]"
        : "bg-[#ece5d8] text-mute";
  return (
    <span className={`inline-block rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${styles}`}>
      {label}
    </span>
  );
}

export function EventsListClient({ events }: { events: EventListItem[] }) {
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<string>("ALL");

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return events.filter((ev) => {
      if (statusFilter !== "ALL" && ev.status !== statusFilter) return false;
      if (q && !ev.title.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [events, search, statusFilter]);

  return (
    <div>
      <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-[28px] leading-tight">Events</h1>
          <p className="mt-1 text-sm text-mute">
            {events.length} {events.length === 1 ? "event" : "events"}
          </p>
        </div>
        <Link href="/dashboard/events/new" className="btn-primary">
          + New event
        </Link>
      </div>

      <div className="mb-4 flex flex-wrap gap-2">
        <input
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search events…"
          aria-label="Search events"
          className="field-input max-w-xs"
        />
        <div className="flex gap-1">
          {["ALL", "LIVE", "DRAFT", "CLOSED"].map((st) => (
            <button
              key={st}
              type="button"
              onClick={() => setStatusFilter(st)}
              className={`rounded-xl px-3 py-2 text-xs font-semibold transition ${
                statusFilter === st
                  ? "bg-accent text-white"
                  : "border border-line bg-card text-mute hover:bg-[#efe8dc]"
              }`}
            >
              {st === "ALL" ? "All" : st.charAt(0) + st.slice(1).toLowerCase()}
            </button>
          ))}
        </div>
      </div>

      <div className="surface-card p-5">
        {filtered.length === 0 ? (
          <div className="py-8 text-center text-sm text-mute">
            {events.length === 0
              ? "No events created yet."
              : "No events match your current search or filter."}
          </div>
        ) : (
          <div className="divide-y divide-line">
            {filtered.map((ev) => {
              const accessLabel =
                ev.accessMode === "PIN"
                  ? "PIN"
                  : ev.accessMode === "APPROVAL"
                    ? "Approval"
                    : "Public";
              return (
                <Link
                  key={ev.id}
                  href={`/dashboard/events/${ev.id}`}
                  className="flex flex-wrap items-center gap-3 py-3 transition hover:opacity-85"
                >
                  <div className="h-12 w-12 flex-none overflow-hidden rounded-[10px] border border-line bg-[#efe8dc]">
                    {ev.coverPhotoId ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={`/api/events/${ev.id}/photos/${ev.coverPhotoId}/image?variant=thumb`}
                        alt=""
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <div className="flex h-full w-full items-center justify-center font-serif text-xs text-mute">
                        {ev.title.slice(0, 2).toUpperCase()}
                      </div>
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm font-semibold text-ink">{ev.title}</div>
                    <div className="text-xs text-mute">
                      {new Date(ev.dateIso).toLocaleDateString("en-GB", {
                        day: "numeric",
                        month: "short",
                        year: "numeric",
                      })}{" "}
                      · Access: {accessLabel} · Face search{" "}
                      {ev.faceSearchEnabled ? "on" : "off"}
                    </div>
                  </div>
                  <div className="text-xs text-mute">{ev.photoCount} photos</div>
                  <div className="min-w-[90px] text-right">
                    <StatusPill status={ev.status} />
                    <div className="mt-1 text-xs text-mute">
                      {formatMinorCurrency(ev.salesMinor, ev.currency)}
                    </div>
                  </div>
                </Link>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
