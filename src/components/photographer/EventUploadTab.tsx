"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useToast } from "@/components/photographer/ToastProvider";
import { t } from "@/i18n";
import { getCsrfHeaders } from "@/lib/client-csrf";

interface PipelineStats {
  uploaded: number;
  processed: number;
  facesIndexed: number;
  failed: number;
  pending: number;
}

interface QueueFileItem {
  id: string;
  file: File;
  name: string;
  sizeLabel: string;
  progress: number;
  status: "wait" | "up" | "done" | "dup" | "fail";
  error?: string;
}

const CHUNK_SIZE = 512 * 1024; // 512 KiB
const CONCURRENCY = 4;

async function sha256FileHex(file: File): Promise<string> {
  const buf = await file.arrayBuffer();
  const digest = await crypto.subtle.digest("SHA-256", buf);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export function EventUploadTab({
  eventId,
  initialStats,
  onStatsChange,
}: {
  eventId: string;
  initialStats: PipelineStats;
  onStatsChange?: (stats: PipelineStats) => void;
}) {
  const { showToast } = useToast();
  const [stats, setStats] = useState<PipelineStats>(initialStats);
  const [queue, setQueue] = useState<QueueFileItem[]>([]);
  const [paused, setPaused] = useState(false);
  const [running, setRunning] = useState(false);
  const [visibleCount, setVisibleCount] = useState(50);
  const [dragActive, setDragActive] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const pausedRef = useRef(false);
  const queueRef = useRef<QueueFileItem[]>([]);
  const activeWorkersRef = useRef(0);

  useEffect(() => {
    queueRef.current = queue;
  }, [queue]);

  const refreshStats = useCallback(async () => {
    try {
      const res = await fetch(`/api/events/${eventId}/uploads/status`);
      if (!res.ok) return;
      const data = (await res.json()) as PipelineStats;
      setStats(data);
      onStatsChange?.(data);
    } catch {
      // ignore transient poll errors
    }
  }, [eventId, onStatsChange]);

  useEffect(() => {
    if (!running && stats.pending === 0) return;
    const interval = setInterval(() => {
      void refreshStats();
    }, 2000);
    return () => clearInterval(interval);
  }, [running, stats.pending, refreshStats]);

  const updateQueueItem = useCallback(
    (id: string, patch: Partial<QueueFileItem>) => {
      setQueue((prev) => {
        const next = prev.map((item) =>
          item.id === id ? { ...item, ...patch } : item
        );
        queueRef.current = next;
        return next;
      });
    },
    []
  );

  const uploadSingleFile = useCallback(
    async (item: QueueFileItem) => {
      updateQueueItem(item.id, { status: "up", error: undefined });
      try {
        const checksum = await sha256FileHex(item.file);
        const initRes = await fetch(`/api/events/${eventId}/uploads/init`, {
          method: "POST",
          headers: getCsrfHeaders({ "Content-Type": "application/json" }),
          body: JSON.stringify({
            filename: item.file.name,
            byteSize: item.file.size,
            checksum,
            chunkSize: CHUNK_SIZE,
          }),
        });

        const initData = (await initRes.json()) as {
          duplicate?: boolean;
          uploadId?: string;
          chunkSize?: number;
          totalChunks?: number;
          receivedChunks?: number[];
          error?: { message?: string };
        };

        if (!initRes.ok) {
          throw new Error(initData.error?.message || "Could not start upload.");
        }

        if (initData.duplicate) {
          updateQueueItem(item.id, { status: "dup", progress: 100 });
          return;
        }

        const uploadId = initData.uploadId!;
        const chunkSize = initData.chunkSize ?? CHUNK_SIZE;
        const totalChunks = initData.totalChunks ?? 1;
        const alreadyReceived = new Set(initData.receivedChunks ?? []);

        for (let idx = 0; idx < totalChunks; idx++) {
          if (pausedRef.current) {
            updateQueueItem(item.id, { status: "wait" });
            return;
          }
          if (alreadyReceived.has(idx)) {
            const pct = Math.round(((idx + 1) / totalChunks) * 95);
            updateQueueItem(item.id, { progress: pct });
            continue;
          }

          const start = idx * chunkSize;
          const end = Math.min(item.file.size, start + chunkSize);
          const slice = item.file.slice(start, end);

          const chunkRes = await fetch(
            `/api/events/${eventId}/uploads/${uploadId}/chunk?index=${idx}`,
            {
              method: "PUT",
              headers: getCsrfHeaders({
                "Content-Type": "application/octet-stream",
              }),
              body: slice,
            }
          );

          if (!chunkRes.ok) {
            const errBody = (await chunkRes.json().catch(() => ({}))) as {
              error?: { message?: string };
            };
            throw new Error(errBody.error?.message || `Chunk ${idx + 1} failed.`);
          }

          const pct = Math.round(((idx + 1) / totalChunks) * 95);
          updateQueueItem(item.id, { progress: pct });
        }

        if (pausedRef.current) {
          updateQueueItem(item.id, { status: "wait" });
          return;
        }

        const completeRes = await fetch(
          `/api/events/${eventId}/uploads/${uploadId}/complete`,
          {
            method: "POST",
            headers: getCsrfHeaders(),
          }
        );

        const completeData = (await completeRes.json()) as {
          duplicate?: boolean;
          error?: { message?: string };
        };

        if (!completeRes.ok) {
          throw new Error(completeData.error?.message || "Upload finalization failed.");
        }

        updateQueueItem(item.id, {
          status: completeData.duplicate ? "dup" : "done",
          progress: 100,
        });
        void refreshStats();
      } catch (err) {
        updateQueueItem(item.id, {
          status: "fail",
          error: err instanceof Error ? err.message : "Upload failed.",
        });
      }
    },
    [eventId, refreshStats, updateQueueItem]
  );

  const pumpQueueRef = useRef<() => void>(() => {});

  const pumpQueue = useCallback(() => {
    if (pausedRef.current) return;

    while (activeWorkersRef.current < CONCURRENCY) {
      const next = queueRef.current.find((item) => item.status === "wait");
      if (!next) break;
      // Synchronously mark in-flight on ref to avoid duplicate dispatch
      next.status = "up";
      activeWorkersRef.current += 1;
      setRunning(true);

      void uploadSingleFile(next).finally(() => {
        activeWorkersRef.current -= 1;
        if (!pausedRef.current) {
          pumpQueueRef.current();
        }
        if (activeWorkersRef.current === 0) {
          setRunning(false);
          void refreshStats();
        }
      });
    }
  }, [refreshStats, uploadSingleFile]);

  useEffect(() => {
    pumpQueueRef.current = pumpQueue;
  }, [pumpQueue]);

  function enqueueFiles(fileList: FileList | File[]) {
    const incoming = Array.from(fileList);
    if (incoming.length === 0) return;

    const newItems: QueueFileItem[] = incoming.map((file, idx) => ({
      id: `${Date.now()}_${idx}_${Math.random().toString(36).slice(2, 8)}`,
      file,
      name: file.name,
      sizeLabel: `${(file.size / (1024 * 1024)).toFixed(1)} MB`,
      progress: 0,
      status: "wait",
    }));

    setQueue((prev) => {
      const next = [...prev, ...newItems];
      queueRef.current = next;
      return next;
    });
    showToast(`${incoming.length} ${incoming.length === 1 ? "photo" : "photos"} added to the queue`);

    if (running && !pausedRef.current) {
      setTimeout(() => pumpQueue(), 0);
    }
  }

  function startUpload() {
    pausedRef.current = false;
    setPaused(false);
    pumpQueue();
  }

  function togglePause() {
    const nextPaused = !paused;
    pausedRef.current = nextPaused;
    setPaused(nextPaused);
    if (!nextPaused) {
      pumpQueue();
    }
  }

  function retryItem(id: string) {
    updateQueueItem(id, { status: "wait", error: undefined });
    pausedRef.current = false;
    setPaused(false);
    setTimeout(() => pumpQueue(), 0);
  }

  function retryAllFailed() {
    setQueue((prev) => {
      const next = prev.map((item) =>
        item.status === "fail" ? { ...item, status: "wait" as const, error: undefined } : item
      );
      queueRef.current = next;
      return next;
    });
    pausedRef.current = false;
    setPaused(false);
    setTimeout(() => pumpQueue(), 0);
  }

  const localFailed = queue.filter((q) => q.status === "fail").length;
  const displayedQueue = queue.slice(0, visibleCount);

  return (
    <div className="space-y-3.5">
      <div
        role="button"
        tabIndex={0}
        onClick={() => fileInputRef.current?.click()}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            fileInputRef.current?.click();
          }
        }}
        onDragOver={(e) => {
          e.preventDefault();
          setDragActive(true);
        }}
        onDragLeave={() => setDragActive(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragActive(false);
          if (e.dataTransfer.files?.length) {
            enqueueFiles(e.dataTransfer.files);
          }
        }}
        className={`cursor-pointer rounded-2xl border-2 border-dashed p-7 text-center transition ${
          dragActive
            ? "border-accent bg-accent-soft/40"
            : "border-line bg-[#fbf8f2] hover:border-accent"
        }`}
      >
        <input
          ref={fileInputRef}
          type="file"
          multiple
          accept="image/jpeg,image/png,image/webp,image/heic,image/heif"
          className="hidden"
          onChange={(e) => {
            if (e.target.files?.length) {
              enqueueFiles(e.target.files);
              e.target.value = "";
            }
          }}
        />
        <h3 className="text-base">{t("events.uploadDropTitle")}</h3>
        <p className="mt-1.5 text-xs text-mute">{t("events.uploadDropSubtitle")}</p>
      </div>

      {/* 4 Pipeline Counters matching prototype */}
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <div className="rounded-xl border border-line bg-[#fbf8f2] p-3 text-center">
          <strong className="block font-serif text-xl">{stats.uploaded}</strong>
          <span className="text-[11px] text-mute">Uploaded</span>
        </div>
        <div className="rounded-xl border border-line bg-[#fbf8f2] p-3 text-center">
          <strong className="block font-serif text-xl">{stats.processed}</strong>
          <span className="text-[11px] text-mute">Thumbnails + watermark</span>
        </div>
        <div className="rounded-xl border border-line bg-[#fbf8f2] p-3 text-center">
          <strong className="block font-serif text-xl">{stats.facesIndexed}</strong>
          <span className="text-[11px] text-mute">Faces indexed</span>
        </div>
        <div className="rounded-xl border border-line bg-[#fbf8f2] p-3 text-center">
          <strong className="block font-serif text-xl">
            {stats.failed + localFailed}
          </strong>
          <span className="text-[11px] text-mute">Failed</span>
        </div>
      </div>

      {/* Queue Card */}
      <div className="surface-card p-5">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-base">Queue</h3>
            <p className="text-xs text-mute">
              {queue.length === 0
                ? "Add photos above to start uploading."
                : `${queue.filter((q) => q.status === "done" || q.status === "dup").length} of ${queue.length} finished`}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {localFailed > 0 && (
              <button
                type="button"
                onClick={retryAllFailed}
                className="btn-ghost px-3 py-1.5 text-xs"
              >
                Retry failed ({localFailed})
              </button>
            )}
            <button
              type="button"
              disabled={queue.length === 0}
              onClick={togglePause}
              className="btn-ghost px-3 py-1.5 text-xs"
            >
              {paused ? "Resume all" : "Pause all"}
            </button>
            <button
              type="button"
              disabled={queue.filter((q) => q.status === "wait").length === 0}
              onClick={startUpload}
              className="btn-primary px-3 py-1.5 text-xs"
            >
              Start upload
            </button>
          </div>
        </div>

        {displayedQueue.length > 0 && (
          <div className="divide-y divide-line">
            {displayedQueue.map((item) => {
              const labelMap: Record<QueueFileItem["status"], string> = {
                wait: "Waiting",
                up: "Uploading",
                done: "Done",
                dup: "Duplicate",
                fail: "Failed",
              };
              return (
                <div
                  key={item.id}
                  className="flex flex-wrap items-center gap-3 py-2.5 text-xs"
                >
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-medium text-ink">{item.name}</div>
                    <div className="text-[11px] text-mute">
                      {item.sizeLabel}
                      {item.error ? ` · ${item.error}` : ""}
                    </div>
                  </div>
                  <div className="h-1.5 w-36 overflow-hidden rounded-full bg-line">
                    <div
                      className={`h-full transition-all ${
                        item.status === "fail" ? "bg-danger" : "bg-accent"
                      }`}
                      style={{ width: `${item.progress}%` }}
                    />
                  </div>
                  <div className="w-16 text-right text-mute">{labelMap[item.status]}</div>
                  {item.status === "fail" && (
                    <button
                      type="button"
                      onClick={() => retryItem(item.id)}
                      className="btn-ghost px-2.5 py-1 text-[11px]"
                    >
                      Retry
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {queue.length > visibleCount && (
          <button
            type="button"
            onClick={() => setVisibleCount((c) => c + 100)}
            className="btn-ghost mt-3 w-full py-2 text-xs"
          >
            Show more ({queue.length - visibleCount} remaining in queue)
          </button>
        )}
      </div>

      <div className="rounded-xl bg-warn p-3.5 text-xs text-[#5d4710]">
        {t("events.uploadOriginalsNote")}
      </div>
    </div>
  );
}
