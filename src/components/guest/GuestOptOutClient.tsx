"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { getCsrfHeaders } from "@/lib/client-csrf";

interface GuestOptOutClientProps {
  slug: string;
  eventTitle: string;
  studioName: string;
  retentionDays: number;
  isMockFaceProvider: boolean;
}

export function GuestOptOutClient({
  slug,
  eventTitle,
  studioName,
  retentionDays,
  isMockFaceProvider,
}: GuestOptOutClientProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [consent, setConsent] = useState(false);
  const [camReady, setCamReady] = useState(false);
  const [camDenied, setCamDenied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [doneMessage, setDoneMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (doneMessage) return;
    let cancelled = false;
    const media = typeof navigator !== "undefined" ? navigator.mediaDevices : undefined;
    if (!media?.getUserMedia) {
      Promise.resolve().then(() => {
        if (!cancelled) setCamDenied(true);
      });
      return;
    }
    media
      .getUserMedia({ video: { facingMode: "user" }, audio: false })
      .then((stream) => {
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;
        if (videoRef.current) videoRef.current.srcObject = stream;
        setCamReady(true);
      })
      .catch(() => {
        if (!cancelled) setCamDenied(true);
      });

    return () => {
      cancelled = true;
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
      }
    };
  }, [doneMessage]);

  async function submitOptOut(source: "camera" | "demo", imageBase64?: string) {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/guest/events/${slug}/opt-out`, {
        method: "POST",
        headers: getCsrfHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({
          consentAccepted: true,
          source,
          ...(imageBase64 ? { imageBase64 } : {}),
        }),
      });
      const data = (await res.json()) as {
        message?: string;
        error?: { message?: string };
      };
      if (!res.ok) {
        setError(data.error?.message ?? "Could not complete opt-out request.");
        return;
      }
      setDoneMessage(
        data.message ?? "Your face is now excluded from other guests' searches for this event."
      );
    } catch {
      setError("Network error. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  function handleCameraCapture() {
    const video = videoRef.current;
    if (!video || video.videoWidth === 0) return;
    const canvas = document.createElement("canvas");
    const size = Math.min(video.videoWidth, video.videoHeight, 720);
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.drawImage(video, 0, 0, size, size);
    void submitOptOut("camera", canvas.toDataURL("image/jpeg", 0.85));
  }

  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col justify-center px-5 py-10">
      <div className="surface-card space-y-4 p-6">
        <div className="text-xs font-semibold uppercase tracking-[0.08em] text-gold">
          {studioName} · Opt-out registry
        </div>
        <h1 className="text-2xl">Do not make me searchable at {eventTitle}</h1>

        {doneMessage ? (
          <div className="space-y-4">
            <div className="rounded-xl bg-accent-soft p-4 text-sm text-accent-dark">
              <strong>Opt-out complete.</strong> {doneMessage}
            </div>
            <Link href={`/e/${slug}`} className="btn-ghost block w-full text-center text-xs">
              Back to event page
            </Link>
          </div>
        ) : (
          <>
            <p className="text-xs leading-relaxed text-mute">
              To hide your face from other guests&apos; searches at this event, we match
              one live selfie against this event&apos;s face index, store only a one-way
              suppression entry (never your selfie), and automatically delete that entry
              when the event&apos;s face retention window ({retentionDays} days) ends.
            </p>

            <div className="relative mx-auto h-44 w-44 overflow-hidden rounded-full border-2 border-accent bg-[#2a2622]">
              <video
                ref={videoRef}
                autoPlay
                playsInline
                muted
                className={`h-full w-full scale-x-[-1] object-cover ${
                  camReady ? "block" : "hidden"
                }`}
              />
              {!camReady && (
                <div className="flex h-full w-full items-center justify-center text-xs text-[#efe8dc]/80">
                  {camDenied ? "Camera unavailable" : "Starting camera…"}
                </div>
              )}
            </div>

            <label className="flex cursor-pointer items-start gap-2.5 text-xs text-mute">
              <input
                type="checkbox"
                checked={consent}
                onChange={(e) => setConsent(e.target.checked)}
                className="mt-0.5 h-4 w-4 accent-accent"
              />
              <span>
                I understand a one-way suppression entry will be stored strictly to hide me
                from other guests&apos; searches for this event only, and deleted
                automatically afterwards.
              </span>
            </label>

            {error && (
              <div className="rounded-xl bg-danger-soft p-3 text-xs text-danger">{error}</div>
            )}

            <button
              type="button"
              disabled={!consent || !camReady || busy}
              onClick={handleCameraCapture}
              className="btn-primary w-full"
            >
              {busy ? "Processing…" : "Exclude my face from this event"}
            </button>

            {isMockFaceProvider && (
              <button
                type="button"
                disabled={!consent || busy}
                onClick={() => void submitOptOut("demo")}
                className="btn-ghost w-full text-xs"
              >
                Use demo selfie for opt-out (sandbox)
              </button>
            )}

            <div className="text-center text-xs text-mute">
              <Link href={`/e/${slug}`} className="underline hover:text-ink">
                ← Back to event
              </Link>
            </div>
          </>
        )}
      </div>
    </main>
  );
}
