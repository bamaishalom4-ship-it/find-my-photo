"use client";

import { useCallback, useEffect, useState } from "react";
import { useToast } from "@/components/photographer/ToastProvider";
import { t } from "@/i18n";
import { getCsrfHeaders } from "@/lib/client-csrf";

interface GalleryPhoto {
  id: string;
  originalFilename: string | null;
  width: number;
  height: number;
  faceCount: number;
  facesIndexed: boolean;
  isHighlight: boolean;
  isHidden: boolean;
  thumbUrl: string;
  previewUrl: string;
}

interface GalleryResponse {
  page: number;
  total: number;
  totalPages: number;
  counts: {
    highlights: number;
    hidden: number;
    unindexed: number;
  };
  photos: GalleryPhoto[];
}

export function EventGalleryTab({
  eventId,
  faceSearchEnabled,
}: {
  eventId: string;
  faceSearchEnabled: boolean;
}) {
  const { showToast } = useToast();
  const [page, setPage] = useState(1);
  const [filter, setFilter] = useState<"all" | "highlights" | "hidden" | "unindexed">("all");
  const [data, setData] = useState<GalleryResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [reloadTick, setReloadTick] = useState(0);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [activePhoto, setActivePhoto] = useState<GalleryPhoto | null>(null);
  const [confirmDeletePhoto, setConfirmDeletePhoto] = useState<GalleryPhoto | null>(null);
  const [confirmBulkDelete, setConfirmBulkDelete] = useState(false);
  const [busy, setBusy] = useState(false);

  const loadGallery = useCallback(async () => {
    setReloadTick((n) => n + 1);
  }, []);

  useEffect(() => {
    let cancelled = false;
    fetch(`/api/events/${eventId}/photos?page=${page}&limit=48&filter=${filter}`)
      .then(async (res) => {
        if (cancelled) return;
        if (res.ok) {
          const json = (await res.json()) as GalleryResponse;
          setData(json);
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [eventId, page, filter, reloadTick]);

  function toggleSelect(id: string) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  async function patchPhoto(photoId: string, body: { isHighlight?: boolean; isHidden?: boolean }) {
    setBusy(true);
    try {
      const res = await fetch(`/api/events/${eventId}/photos/${photoId}`, {
        method: "PATCH",
        headers: getCsrfHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify(body),
      });
      if (res.ok) {
        showToast(
          body.isHighlight !== undefined ? "Highlight updated" : "Visibility updated"
        );
        setActivePhoto(null);
        await loadGallery();
      }
    } finally {
      setBusy(false);
    }
  }

  async function deleteSinglePhoto(photoId: string) {
    setBusy(true);
    try {
      const res = await fetch(`/api/events/${eventId}/photos/${photoId}`, {
        method: "DELETE",
        headers: getCsrfHeaders(),
      });
      if (res.ok) {
        showToast("Photo deleted permanently");
        setConfirmDeletePhoto(null);
        setActivePhoto(null);
        setSelectedIds((prev) => {
          const next = new Set(prev);
          next.delete(photoId);
          return next;
        });
        await loadGallery();
      }
    } finally {
      setBusy(false);
    }
  }

  async function runBulkPatch(body: { isHighlight?: boolean; isHidden?: boolean }) {
    if (selectedIds.size === 0) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/events/${eventId}/photos`, {
        method: "PATCH",
        headers: getCsrfHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({ photoIds: Array.from(selectedIds), ...body }),
      });
      if (res.ok) {
        showToast(`Updated ${selectedIds.size} photos`);
        setSelectedIds(new Set());
        await loadGallery();
      }
    } finally {
      setBusy(false);
    }
  }

  async function runBulkDelete() {
    if (selectedIds.size === 0) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/events/${eventId}/photos`, {
        method: "DELETE",
        headers: getCsrfHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({ photoIds: Array.from(selectedIds) }),
      });
      if (res.ok) {
        showToast(`Deleted ${selectedIds.size} photos permanently`);
        setSelectedIds(new Set());
        setConfirmBulkDelete(false);
        await loadGallery();
      }
    } finally {
      setBusy(false);
    }
  }

  const photos = data?.photos ?? [];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-mute">{t("events.galleryHint")}</p>
        <div className="flex flex-wrap gap-1.5">
          <span className="rounded-full bg-accent-soft px-2.5 py-1 text-[11px] font-semibold text-accent">
            {data?.counts.highlights ?? 0} highlights
          </span>
          <span className="rounded-full bg-[#ece5d8] px-2.5 py-1 text-[11px] font-semibold text-mute">
            {data?.counts.hidden ?? 0} hidden
          </span>
          {faceSearchEnabled && (data?.counts.unindexed ?? 0) > 0 && (
            <span className="rounded-full bg-warn px-2.5 py-1 text-[11px] font-semibold text-[#7a5a10]">
              {data?.counts.unindexed} not indexed
            </span>
          )}
        </div>
      </div>

      {/* Filters & Bulk Actions */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-1">
          {(
            [
              ["all", "All"],
              ["highlights", "Highlights"],
              ["hidden", "Hidden"],
              ["unindexed", "Not indexed"],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => {
                setFilter(key);
                setPage(1);
              }}
              className={`rounded-xl px-3 py-1.5 text-xs font-semibold ${
                filter === key
                  ? "bg-accent text-white"
                  : "border border-line bg-card text-mute hover:bg-[#efe8dc]"
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {selectedIds.size > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 rounded-xl border border-line bg-card px-3 py-1.5 text-xs">
            <span className="font-semibold text-ink">{selectedIds.size} selected</span>
            <button
              type="button"
              disabled={busy}
              onClick={() => void runBulkPatch({ isHighlight: true })}
              className="btn-ghost px-2.5 py-1 text-[11px]"
            >
              Mark free
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => void runBulkPatch({ isHidden: true })}
              className="btn-ghost px-2.5 py-1 text-[11px]"
            >
              Hide
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => void runBulkPatch({ isHidden: false })}
              className="btn-ghost px-2.5 py-1 text-[11px]"
            >
              Unhide
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => setConfirmBulkDelete(true)}
              className="rounded-lg bg-danger px-2.5 py-1 text-[11px] font-semibold text-white"
            >
              Delete
            </button>
            <button
              type="button"
              onClick={() => setSelectedIds(new Set())}
              className="px-1.5 text-[11px] text-mute underline"
            >
              Clear
            </button>
          </div>
        )}
      </div>

      {/* Grid */}
      {loading ? (
        <div className="surface-card py-12 text-center text-sm text-mute">
          Loading gallery…
        </div>
      ) : photos.length === 0 ? (
        <div className="surface-card py-12 text-center text-sm text-mute">
          No photos in this view yet. Upload photos from the Upload tab.
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4 md:grid-cols-6">
          {photos.map((photo) => {
            const isSelected = selectedIds.has(photo.id);
            return (
              <div
                key={photo.id}
                className={`group relative aspect-[4/5] overflow-hidden rounded-xl border-2 bg-[#efe8dc] transition ${
                  photo.isHighlight ? "border-gold" : "border-transparent"
                } ${photo.isHidden ? "opacity-40" : ""}`}
              >
                <button
                  type="button"
                  onClick={() => setActivePhoto(photo)}
                  className="block h-full w-full text-left"
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={photo.thumbUrl}
                    alt={photo.originalFilename ?? "Event photo"}
                    loading="lazy"
                    decoding="async"
                    className="h-full w-full object-cover"
                  />
                </button>

                <label
                  className="absolute left-1.5 top-1.5 flex h-5 w-5 cursor-pointer items-center justify-center rounded bg-white/85 shadow"
                  onClick={(e) => e.stopPropagation()}
                >
                  <input
                    type="checkbox"
                    aria-label={`Select ${photo.originalFilename ?? "photo"}`}
                    checked={isSelected}
                    onChange={() => toggleSelect(photo.id)}
                    className="h-3.5 w-3.5 accent-accent"
                  />
                </label>

                {photo.isHighlight && (
                  <span className="absolute right-1.5 top-1.5 rounded-md bg-gold px-1.5 py-0.5 text-[10px] font-semibold text-white">
                    Free
                  </span>
                )}

                <span
                  className={`absolute bottom-1.5 left-1.5 rounded-md px-1.5 py-0.5 text-[10px] text-white ${
                    faceSearchEnabled && !photo.facesIndexed
                      ? "bg-danger/90"
                      : "bg-black/65"
                  }`}
                >
                  {faceSearchEnabled && !photo.facesIndexed
                    ? "Not indexed"
                    : `${photo.faceCount} ${photo.faceCount === 1 ? "face" : "faces"}`}
                </span>
              </div>
            );
          })}
        </div>
      )}

      {/* Pagination */}
      {data && data.totalPages > 1 && (
        <div className="flex items-center justify-between pt-2 text-xs text-mute">
          <span>
            Page {data.page} of {data.totalPages} ({data.total} photos)
          </span>
          <div className="flex gap-2">
            <button
              type="button"
              disabled={page <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="btn-ghost px-3 py-1.5 text-xs"
            >
              Previous
            </button>
            <button
              type="button"
              disabled={page >= data.totalPages}
              onClick={() => setPage((p) => p + 1)}
              className="btn-ghost px-3 py-1.5 text-xs"
            >
              Next
            </button>
          </div>
        </div>
      )}

      {/* Photo Detail Modal */}
      {activePhoto && !confirmDeletePhoto && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={activePhoto.originalFilename ?? "Photo details"}
          className="fixed inset-0 z-40 flex items-center justify-center bg-ink/55 p-4"
          onClick={() => setActivePhoto(null)}
        >
          <div
            className="w-full max-w-md rounded-2xl bg-card p-5 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-2">
              <h3 className="truncate text-base">
                {activePhoto.originalFilename ?? "Event photo"}
              </h3>
              <button
                type="button"
                onClick={() => setActivePhoto(null)}
                className="text-xs text-mute underline"
              >
                Close
              </button>
            </div>
            <div className="my-3 overflow-hidden rounded-xl border border-line bg-[#efe8dc]">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={activePhoto.previewUrl}
                alt={activePhoto.originalFilename ?? "Photo preview"}
                className="max-h-72 w-full object-contain"
              />
            </div>
            <p className="mb-3 text-xs text-mute">
              Watermarked preview · {activePhoto.width}×{activePhoto.height} ·{" "}
              {activePhoto.facesIndexed
                ? `${activePhoto.faceCount} faces indexed`
                : "Faces not indexed"}
            </p>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  void patchPhoto(activePhoto.id, {
                    isHighlight: !activePhoto.isHighlight,
                  })
                }
                className="btn-primary px-3.5 py-2 text-xs"
              >
                {activePhoto.isHighlight
                  ? "Remove from highlights"
                  : "Mark as free highlight"}
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  void patchPhoto(activePhoto.id, { isHidden: !activePhoto.isHidden })
                }
                className="btn-ghost px-3.5 py-2 text-xs"
              >
                {activePhoto.isHidden ? "Unhide" : "Hide from guests"}
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => setConfirmDeletePhoto(activePhoto)}
                className="rounded-xl bg-danger px-3.5 py-2 text-xs font-semibold text-white"
              >
                Delete
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Single Delete Confirmation Modal */}
      {confirmDeletePhoto && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-ink/60 p-4"
          onClick={() => setConfirmDeletePhoto(null)}
        >
          <div
            className="w-full max-w-md rounded-2xl bg-card p-5 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-lg">{t("events.deletePhotoTitle")}</h3>
            <p className="mt-2 text-xs leading-relaxed text-mute">
              {t("events.deletePhotoConfirmBody")}
            </p>
            <div className="mt-4 flex gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => void deleteSinglePhoto(confirmDeletePhoto.id)}
                className="rounded-xl bg-danger px-4 py-2 text-xs font-semibold text-white disabled:opacity-50"
              >
                {busy ? "Deleting…" : "Delete permanently"}
              </button>
              <button
                type="button"
                onClick={() => setConfirmDeletePhoto(null)}
                className="btn-ghost px-4 py-2 text-xs"
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Bulk Delete Confirmation Modal */}
      {confirmBulkDelete && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-ink/60 p-4"
          onClick={() => setConfirmBulkDelete(false)}
        >
          <div
            className="w-full max-w-md rounded-2xl bg-card p-5 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-lg">Delete {selectedIds.size} selected photos?</h3>
            <p className="mt-2 text-xs leading-relaxed text-mute">
              {t("events.deletePhotoConfirmBody")}
            </p>
            <div className="mt-4 flex gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => void runBulkDelete()}
                className="rounded-xl bg-danger px-4 py-2 text-xs font-semibold text-white disabled:opacity-50"
              >
                {busy ? "Deleting…" : "Delete permanently"}
              </button>
              <button
                type="button"
                onClick={() => setConfirmBulkDelete(false)}
                className="btn-ghost px-4 py-2 text-xs"
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
