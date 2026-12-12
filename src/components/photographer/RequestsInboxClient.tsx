"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { useToast } from "@/components/photographer/ToastProvider";
import { getCsrfHeaders } from "@/lib/client-csrf";

export interface PhotographerRequestItem {
  id: string;
  eventId: string;
  eventTitle: string;
  type: "FIND_ME" | "ACCESS_APPROVAL" | "WRONG_MATCH" | "PRIVACY" | "PAYMENT" | "OTHER";
  guestLabel: string;
  message: string;
  status: "OPEN" | "RESOLVED" | "DISMISSED";
  resolution: string | null;
  photoId: string | null;
  photoFilename: string | null;
  photoIsHidden: boolean;
  approvalId: string | null;
  approvalStatus: "PENDING" | "APPROVED" | "DENIED" | null;
  isOverduePrivacy: boolean;
  createdAt: string;
  resolvedAt: string | null;
}

const TYPE_META: Record<
  PhotographerRequestItem["type"],
  { label: string; pillClass: string }
> = {
  FIND_ME: { label: "Find me", pillClass: "bg-accent-soft text-accent" },
  ACCESS_APPROVAL: { label: "Access approval", pillClass: "bg-accent-soft text-accent" },
  WRONG_MATCH: { label: "Wrong match", pillClass: "bg-warn text-[#7a5a10]" },
  PRIVACY: { label: "Privacy concern", pillClass: "bg-danger-soft text-danger" },
  PAYMENT: { label: "Payment", pillClass: "bg-warn text-[#7a5a10]" },
  OTHER: { label: "Other", pillClass: "bg-[#ece5d8] text-mute" },
};

export function RequestsInboxClient({
  eventId,
  initialRequests,
  onOpenCountChange,
}: {
  eventId?: string;
  initialRequests?: PhotographerRequestItem[];
  onOpenCountChange?: (count: number) => void;
}) {
  const router = useRouter();
  const { showToast } = useToast();

  const [requests, setRequests] = useState<PhotographerRequestItem[]>(
    initialRequests ?? []
  );
  const [loading, setLoading] = useState(!initialRequests);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<"ALL" | "OPEN" | "RESOLVED">("ALL");
  const [busyId, setBusyId] = useState<string | null>(null);

  // Reply modal state
  const [replyTarget, setReplyTarget] = useState<PhotographerRequestItem | null>(null);
  const [replyText, setReplyText] = useState("");
  const [replyError, setReplyError] = useState<string | null>(null);

  const fetchRequestsData = useCallback(async () => {
    const qs = eventId ? `?eventId=${encodeURIComponent(eventId)}` : "";
    const res = await fetch(`/api/requests${qs}`, { cache: "no-store" });
    const data = (await res.json()) as {
      requests?: PhotographerRequestItem[];
      error?: { message?: string };
    };
    if (!res.ok) {
      throw new Error(data.error?.message ?? "Could not load requests.");
    }
    return data.requests ?? [];
  }, [eventId]);

  const loadRequests = useCallback(async () => {
    try {
      const next = await fetchRequestsData();
      setError(null);
      setRequests(next);
      onOpenCountChange?.(next.filter((r) => r.status === "OPEN").length);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Network error while loading requests."
      );
    } finally {
      setLoading(false);
    }
  }, [fetchRequestsData, onOpenCountChange]);

  useEffect(() => {
    if (initialRequests) return;
    let active = true;
    fetchRequestsData()
      .then((next) => {
        if (!active) return;
        setError(null);
        setRequests(next);
        onOpenCountChange?.(next.filter((r) => r.status === "OPEN").length);
      })
      .catch((err: unknown) => {
        if (!active) return;
        setError(
          err instanceof Error ? err.message : "Network error while loading requests."
        );
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [initialRequests, fetchRequestsData, onOpenCountChange]);

  async function runAction(
    item: PhotographerRequestItem,
    action: "APPROVE" | "DENY" | "HIDE_PHOTO" | "REPLY" | "RESOLVE",
    replyMessage?: string
  ) {
    setBusyId(item.id);
    try {
      const res = await fetch(`/api/requests/${item.id}/action`, {
        method: "POST",
        headers: getCsrfHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify(
          replyMessage ? { action, replyMessage } : { action }
        ),
      });
      const data = (await res.json()) as {
        request?: { status: "RESOLVED"; resolution: string; resolvedAt: string };
        error?: { message?: string };
      };
      if (!res.ok) {
        const msg = data.error?.message ?? "Could not complete this action.";
        if (action === "REPLY") {
          setReplyError(msg);
        } else {
          showToast(msg);
        }
        return false;
      }

      const resolution = data.request?.resolution ?? "Resolved";
      setRequests((prev) => {
        const updated = prev.map((r) =>
          r.id === item.id
            ? {
                ...r,
                status: "RESOLVED" as const,
                resolution,
                photoIsHidden: action === "HIDE_PHOTO" ? true : r.photoIsHidden,
                isOverduePrivacy: false,
                resolvedAt: data.request?.resolvedAt ?? new Date().toISOString(),
              }
            : r
        );
        onOpenCountChange?.(updated.filter((r) => r.status === "OPEN").length);
        return updated;
      });
      showToast(`${resolution} (guest notified)`);
      router.refresh();
      return true;
    } catch {
      showToast("Network error while updating request.");
      return false;
    } finally {
      setBusyId(null);
    }
  }

  async function handleReplySubmit(e: FormEvent) {
    e.preventDefault();
    if (!replyTarget) return;
    setReplyError(null);
    const trimmed = replyText.trim();
    if (trimmed.length < 2) {
      setReplyError("Please enter a short message for the guest.");
      return;
    }
    const ok = await runAction(replyTarget, "REPLY", trimmed);
    if (ok) {
      setReplyTarget(null);
      setReplyText("");
    }
  }

  const visibleRequests = requests.filter((r) => {
    if (filter === "OPEN") return r.status === "OPEN";
    if (filter === "RESOLVED") return r.status !== "OPEN";
    return true;
  });

  const openCount = requests.filter((r) => r.status === "OPEN").length;

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex gap-1.5">
          {(
            [
              ["ALL", `All (${requests.length})`],
              ["OPEN", `Open (${openCount})`],
              ["RESOLVED", `Resolved (${requests.length - openCount})`],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setFilter(key)}
              className={`rounded-full px-3 py-1 text-xs font-semibold transition ${
                filter === key
                  ? "bg-accent text-white"
                  : "border border-line bg-white text-mute hover:text-ink"
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={() => void loadRequests()}
          className="btn-ghost px-3 py-1 text-xs"
        >
          Refresh
        </button>
      </div>

      <div className="surface-card p-5">
        {loading ? (
          <p className="py-8 text-center text-sm text-mute">Loading requests…</p>
        ) : error ? (
          <div className="rounded-xl bg-danger-soft p-4 text-center text-xs text-danger">
            {error}
          </div>
        ) : visibleRequests.length === 0 ? (
          <p className="py-8 text-center text-sm text-mute">
            {eventId
              ? "No requests for this event."
              : "No requests match this filter."}
          </p>
        ) : (
          <div className="divide-y divide-line">
            {visibleRequests.map((item) => {
              const meta = TYPE_META[item.type];
              const isBusy = busyId === item.id;
              return (
                <div
                  key={item.id}
                  className="flex flex-col justify-between gap-3 py-3.5 sm:flex-row sm:items-start"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`inline-block rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${meta.pillClass}`}
                      >
                        {meta.label}
                      </span>
                      {item.isOverduePrivacy && (
                        <span className="inline-block rounded-full bg-danger px-2.5 py-0.5 text-[11px] font-semibold text-white">
                          Overdue (&gt;48h)
                        </span>
                      )}
                      {!eventId && (
                        <span className="text-xs text-mute">{item.eventTitle}</span>
                      )}
                    </div>

                    <div className="mt-1.5 text-sm font-medium text-ink">
                      {item.message}
                    </div>

                    <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-mute">
                      <span>{item.guestLabel}</span>
                      {item.photoFilename && (
                        <>
                          <span>·</span>
                          <span>
                            Photo: {item.photoFilename}
                            {item.photoIsHidden ? " (hidden)" : ""}
                          </span>
                        </>
                      )}
                      <span>·</span>
                      <span>
                        {new Date(item.createdAt).toLocaleDateString("en-GB", {
                          day: "numeric",
                          month: "short",
                          hour: "2-digit",
                          minute: "2-digit",
                        })}
                      </span>
                    </div>
                  </div>

                  <div className="flex flex-none flex-wrap items-center justify-end gap-2">
                    {item.status === "OPEN" ? (
                      item.type === "ACCESS_APPROVAL" ? (
                        <>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void runAction(item, "APPROVE")}
                            className="btn-primary px-3 py-1.5 text-xs"
                          >
                            Approve
                          </button>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void runAction(item, "DENY")}
                            className="btn-ghost px-3 py-1.5 text-xs"
                          >
                            Deny
                          </button>
                        </>
                      ) : item.type === "PRIVACY" ? (
                        <>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void runAction(item, "HIDE_PHOTO")}
                            className="btn-primary px-3 py-1.5 text-xs"
                          >
                            Hide photo
                          </button>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void runAction(item, "RESOLVE")}
                            className="btn-ghost px-3 py-1.5 text-xs"
                          >
                            Resolve
                          </button>
                        </>
                      ) : (
                        <>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => {
                              setReplyTarget(item);
                              setReplyText("");
                              setReplyError(null);
                            }}
                            className="btn-primary px-3 py-1.5 text-xs"
                          >
                            Reply
                          </button>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void runAction(item, "RESOLVE")}
                            className="btn-ghost px-3 py-1.5 text-xs"
                          >
                            Resolve
                          </button>
                        </>
                      )
                    ) : (
                      <span className="inline-block rounded-full bg-[#ece5d8] px-2.5 py-1 text-xs font-semibold text-mute">
                        {item.resolution ?? "Resolved"}
                      </span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      <div className="mt-4 rounded-xl bg-warn p-3.5 text-xs text-[#5d4710]">
        You can see messages and aggregate counts only. Guest selfies are never shown to
        photographers.
      </div>

      {replyTarget && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="reply-modal-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-ink/50 p-4"
        >
          <form
            onSubmit={handleReplySubmit}
            className="w-full max-w-md rounded-2xl bg-card p-6 shadow-xl"
          >
            <h3 id="reply-modal-title" className="text-lg">
              Reply to guest
            </h3>
            <p className="mt-1 text-xs text-mute">
              {replyTarget.guestLabel} · {replyTarget.eventTitle}
            </p>
            <div className="mt-3 rounded-xl bg-[#fbf8f2] p-3 text-xs text-ink">
              &ldquo;{replyTarget.message}&rdquo;
            </div>

            <label
              htmlFor="reply-message-input"
              className="mb-1.5 mt-4 block text-xs font-semibold"
            >
              Your reply
            </label>
            <textarea
              id="reply-message-input"
              rows={3}
              required
              value={replyText}
              onChange={(e) => setReplyText(e.target.value)}
              placeholder="For example: We found 4 photos from table 7 and added them to Highlights."
              className="field-input"
            />

            {replyError && (
              <div className="mt-2 rounded-lg bg-danger-soft px-3 py-2 text-xs text-danger">
                {replyError}
              </div>
            )}

            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setReplyTarget(null)}
                className="btn-ghost px-4 py-2 text-xs"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busyId === replyTarget.id}
                className="btn-primary px-4 py-2 text-xs"
              >
                {busyId === replyTarget.id ? "Sending…" : "Send reply"}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
