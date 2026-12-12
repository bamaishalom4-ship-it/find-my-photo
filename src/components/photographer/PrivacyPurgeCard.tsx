"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { useToast } from "@/components/photographer/ToastProvider";
import { getCsrfHeaders } from "@/lib/client-csrf";

interface PurgeableEvent {
  id: string;
  title: string;
}

export function PrivacyPurgeCard({ events }: { events: PurgeableEvent[] }) {
  const router = useRouter();
  const { showToast } = useToast();
  const [selectedId, setSelectedId] = useState(events[0]?.id ?? "");
  const [modalOpen, setModalOpen] = useState(false);
  const [confirmText, setConfirmText] = useState("");
  const [busy, setBusy] = useState(false);

  const selectedEvent = events.find((e) => e.id === selectedId);

  async function executePurge() {
    if (!selectedEvent) return;
    if (confirmText !== "PURGE") {
      showToast("Type PURGE to confirm");
      return;
    }
    setBusy(true);
    try {
      const res = await fetch(`/api/events/${selectedEvent.id}/purge-faces`, {
        method: "POST",
        headers: getCsrfHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({ confirmText }),
      });
      const data = (await res.json()) as {
        message?: string;
        error?: { message?: string };
      };
      if (!res.ok) {
        showToast(data.error?.message ?? "Could not purge face data");
        return;
      }
      setModalOpen(false);
      setConfirmText("");
      showToast(data.message ?? "Face data purged");
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="surface-card mt-4 p-5">
      <h2 className="text-base">End an event and purge face data</h2>
      <p className="mt-1 text-xs text-mute">
        Use this when an event is over. Guests with paid downloads keep access. Face search
        stops working for that event.
      </p>

      {events.length === 0 ? (
        <p className="mt-3 text-xs text-mute">
          No events currently have active face search data to purge.
        </p>
      ) : (
        <>
          <div className="mt-3 max-w-md">
            <select
              aria-label="Choose event to purge face data"
              value={selectedId}
              onChange={(e) => setSelectedId(e.target.value)}
              className="field-input"
            >
              {events.map((ev) => (
                <option key={ev.id} value={ev.id}>
                  {ev.title}
                </option>
              ))}
            </select>
          </div>
          <button
            type="button"
            onClick={() => {
              setConfirmText("");
              setModalOpen(true);
            }}
            className="mt-3 rounded-xl bg-danger px-4 py-2.5 text-xs font-semibold text-white hover:opacity-90"
          >
            End event and purge face data
          </button>
        </>
      )}

      {modalOpen && selectedEvent && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-ink/60 p-4"
          onClick={() => setModalOpen(false)}
        >
          <div
            className="w-full max-w-md rounded-2xl bg-card p-6 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-lg">Purge face data?</h3>
            <p className="mt-2 text-xs leading-relaxed text-mute">
              This removes all selfies and face entries for &ldquo;{selectedEvent.title}
              &rdquo;. Guests can no longer search by face. Guests who already paid keep
              their downloads for the entitlement period. This cannot be undone. Type{" "}
              <strong>PURGE</strong> to confirm.
            </p>
            <input
              type="text"
              value={confirmText}
              onChange={(e) => setConfirmText(e.target.value)}
              placeholder="PURGE"
              className="field-input my-3 font-mono"
            />
            <div className="flex gap-2">
              <button
                type="button"
                disabled={busy || confirmText !== "PURGE"}
                onClick={() => void executePurge()}
                className="rounded-xl bg-danger px-4 py-2 text-xs font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50"
              >
                {busy ? "Purging…" : "Purge"}
              </button>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="btn-ghost px-4 py-2 text-xs"
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
