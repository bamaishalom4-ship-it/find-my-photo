"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { GuestCheckoutSheet } from "@/components/guest/GuestCheckoutSheet";
import { GuestRecoveryModal } from "@/components/guest/GuestRecoveryModal";
import { getCsrfHeaders } from "@/lib/client-csrf";
import { formatMinorCurrency } from "@/lib/money";
import { calculatePurchaseQuote } from "@/lib/pricing";

export interface GuestEventPayload {
  event: {
    id: string;
    slug: string;
    title: string;
    dateIso: string;
    studioName: string;
    studioSlug: string | null;
    availability: "READY" | "NOT_OPEN_YET" | "EXPIRED" | "CLOSED";
    accessMode: "PUBLIC" | "PIN" | "APPROVAL";
    faceSearchEnabled: boolean;
    childrenSearchable: boolean;
    allowGallerySelfie: boolean;
    galleryOpensAtIso: string;
    galleryExpiresAtIso: string;
    photoCount: number;
    currency: string;
    pricePerPhoto: number;
    galleryCap: number;
    processingFee: number;
    sponsoredMode: "NONE" | "FREE_HIGHLIGHTS" | "FULL_SPONSORED";
  };
  session: {
    authenticated: boolean;
    status: string | null;
    hasConsent: boolean;
    approvalStatus: string | null;
  };
  policyVersion: string;
  selfieRetentionHours: number;
  isMockFaceProvider: boolean;
}

interface GuestPhoto {
  id: string;
  width: number;
  height: number;
  isHighlight: boolean;
  isFree: boolean;
  owned: boolean;
  thumbUrl: string;
  previewUrl: string;
}

type Screen =
  | "gate_pin"
  | "gate_approval"
  | "approval_waiting"
  | "approval_denied"
  | "consent"
  | "selfie"
  | "matching"
  | "results"
  | "unlocked"
  | "deleted";

export function GuestEventFlow({ initial }: { initial: GuestEventPayload }) {
  const { event } = initial;

  const computeInitialScreen = (): Screen => {
    if (initial.session.status === "PENDING_APPROVAL") return "approval_waiting";
    if (initial.session.status === "DENIED") return "approval_denied";
    if (initial.session.authenticated) {
      return initial.session.hasConsent ? "selfie" : "consent";
    }
    if (event.accessMode === "PIN") return "gate_pin";
    if (event.accessMode === "APPROVAL") return "gate_approval";
    return "consent";
  };

  const [screen, setScreen] = useState<Screen>(computeInitialScreen);
  const [language, setLanguage] = useState("en");
  const [toast, setToast] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Gate inputs
  const [pin, setPin] = useState("");
  const [guestName, setGuestName] = useState("");
  const [guestNote, setGuestNote] = useState("");

  // Consent
  const [consentChecked, setConsentChecked] = useState(false);

  // Camera & selfie
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const galleryInputRef = useRef<HTMLInputElement | null>(null);
  const [camState, setCamState] = useState<"idle" | "ready" | "denied">("idle");
  const [cameraRetryTick, setCameraRetryTick] = useState(0);
  const [personLabel, setPersonLabel] = useState<"self" | "spouse" | "parent" | "child">("self");
  const [extraConsent, setExtraConsent] = useState(false);
  const [matchProgress, setMatchProgress] = useState(15);
  const [matchStatusText, setMatchStatusText] = useState("");

  // Results
  const [resultsTab, setResultsTab] = useState<"matches" | "highlights">("matches");
  const [photos, setPhotos] = useState<GuestPhoto[]>([]);
  const [matchTotal, setMatchTotal] = useState(0);
  const [highlightTotal, setHighlightTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [rejectMode, setRejectMode] = useState(false);
  const [rejectIds, setRejectIds] = useState<Set<string>>(new Set());
  const [viewerPhoto, setViewerPhoto] = useState<GuestPhoto | null>(null);

  // Modals (fallback find-me / privacy concern / checkout preview / delete confirm)
  const [showFallbackModal, setShowFallbackModal] = useState<
    null | "FIND_ME" | "PRIVACY" | "NOTIFY"
  >(null);
  const [fallbackPhotoId, setFallbackPhotoId] = useState<string | undefined>(undefined);
  const [fallbackName, setFallbackName] = useState("");
  const [fallbackMessage, setFallbackMessage] = useState("");
  const [showCheckoutSheet, setShowCheckoutSheet] = useState(false);
  const [showRecoveryModal, setShowRecoveryModal] = useState(false);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [unlockedPhotos, setUnlockedPhotos] = useState<
    Array<{ id: string; thumbUrl: string; previewUrl: string }>
  >([]);
  const [zipWhatsAppUrl, setZipWhatsAppUrl] = useState<string | null>(null);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => setToast((cur) => (cur === msg ? null : cur)), 2600);
  }, []);

  const stopCamera = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((tr) => tr.stop());
      streamRef.current = null;
    }
  }, []);

  useEffect(() => {
    if (screen !== "selfie") {
      stopCamera();
      return;
    }
    let cancelled = false;
    const media = typeof navigator !== "undefined" ? navigator.mediaDevices : undefined;
    if (!media?.getUserMedia) {
      Promise.resolve().then(() => {
        if (!cancelled) setCamState("denied");
      });
      return;
    }
    media
      .getUserMedia({
        video: { facingMode: "user", width: { ideal: 720 }, height: { ideal: 720 } },
        audio: false,
      })
      .then((stream) => {
        if (cancelled) {
          stream.getTracks().forEach((tr) => tr.stop());
          return;
        }
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
        }
        setCamState("ready");
      })
      .catch(() => {
        if (!cancelled) setCamState("denied");
      });

    return () => {
      cancelled = true;
      stopCamera();
    };
  }, [screen, cameraRetryTick, stopCamera]);

  // Auto-poll approval status every 5 seconds while waiting
  useEffect(() => {
    if (screen !== "approval_waiting") return;
    const interval = setInterval(async () => {
      try {
        const res = await fetch(`/api/guest/events/${event.slug}`);
        if (!res.ok) return;
        const data = (await res.json()) as {
          session?: { status?: string; hasConsent?: boolean };
        };
        if (data.session?.status === "APPROVED" || data.session?.status === "ACTIVE") {
          showToast("Access approved!");
          setScreen(data.session.hasConsent ? "selfie" : "consent");
        } else if (data.session?.status === "DENIED") {
          setScreen("approval_denied");
        }
      } catch {
        // ignore transient poll error
      }
    }, 5000);
    return () => clearInterval(interval);
  }, [screen, event.slug, showToast]);

  const loadResults = useCallback(
    async (targetTab: "matches" | "highlights", targetPage: number, append = false) => {
      try {
        const res = await fetch(
          `/api/guest/events/${event.slug}/results?tab=${targetTab}&page=${targetPage}&limit=24`
        );
        if (!res.ok) {
          showToast("Connection is slow. Tap again to load photos.");
          return;
        }
        const data = (await res.json()) as {
          page: number;
          totalPages: number;
          matchTotal: number;
          highlightTotal: number;
          photos: GuestPhoto[];
        };
        setMatchTotal(data.matchTotal);
        setHighlightTotal(data.highlightTotal);
        setPage(data.page);
        setTotalPages(data.totalPages);
        setPhotos((prev) => (append ? [...prev, ...data.photos] : data.photos));
      } catch {
        showToast("Connection dropped. Tap again to retry loading photos.");
      }
    },
    [event.slug, showToast]
  );

  // Close open overlays on Escape key for keyboard accessibility
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.key !== "Escape") return;
      if (viewerPhoto) setViewerPhoto(null);
      else if (showFallbackModal) setShowFallbackModal(null);
      else if (showDeleteConfirm) setShowDeleteConfirm(false);
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [viewerPhoto, showFallbackModal, showDeleteConfirm]);

  // Entry gate handlers
  async function handlePinSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const res = await fetch(`/api/guest/events/${event.slug}/enter`, {
        method: "POST",
        headers: getCsrfHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({ pin }),
      });
      const data = (await res.json()) as { error?: { message?: string } };
      if (!res.ok) {
        setError(data.error?.message ?? "Incorrect PIN.");
        return;
      }
      setScreen("consent");
    } catch {
      setError("Connection error. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  async function handleApprovalSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const res = await fetch(`/api/guest/events/${event.slug}/enter`, {
        method: "POST",
        headers: getCsrfHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({ guestName, guestNote }),
      });
      const data = (await res.json()) as { error?: { message?: string } };
      if (!res.ok) {
        setError(data.error?.message ?? "Could not submit request.");
        return;
      }
      setScreen("approval_waiting");
    } catch {
      setError("Connection error. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  async function handleConsentContinue() {
    if (!consentChecked) return;
    setError(null);
    setBusy(true);
    try {
      // Ensure guest session exists for PUBLIC events
      if (event.accessMode === "PUBLIC") {
        const enterRes = await fetch(`/api/guest/events/${event.slug}/enter`, {
          method: "POST",
          headers: getCsrfHeaders({ "Content-Type": "application/json" }),
          body: JSON.stringify({}),
        });
        if (!enterRes.ok) {
          const d = (await enterRes.json()) as { error?: { message?: string } };
          setError(d.error?.message ?? "Could not start guest session.");
          return;
        }
      }

      const consentRes = await fetch(`/api/guest/events/${event.slug}/consent`, {
        method: "POST",
        headers: getCsrfHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({ accepted: true, isGuardianConsent: false }),
      });
      if (!consentRes.ok) {
        const d = (await consentRes.json()) as { error?: { message?: string } };
        setError(d.error?.message ?? "Could not record consent.");
        return;
      }

      if (!event.faceSearchEnabled) {
        await loadResults("highlights", 1);
        setResultsTab("highlights");
        setScreen("results");
      } else {
        setScreen("selfie");
      }
    } catch {
      setError("Connection error. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  async function runSelfieSearch(payload: {
    source: "camera" | "gallery" | "demo";
    imageBase64?: string;
    demoSeed?: string;
  }) {
    setError(null);

    if (personLabel !== "self" && !extraConsent) {
      setError("Please tick the extra consent box before searching for another person.");
      return;
    }

    if (personLabel === "child" && !event.childrenSearchable) {
      setError(
        "Searching for children's photos by face is turned off for this event. Use 'Ask the photographer to find me' instead."
      );
      return;
    }

    stopCamera();
    setScreen("matching");
    setMatchProgress(25);
    setMatchStatusText(`Scanning ${event.photoCount.toLocaleString()} photos…`);

    const timer = setTimeout(() => {
      setMatchProgress(68);
      setMatchStatusText("Comparing faces…");
    }, 350);

    try {
      if (personLabel !== "self") {
        await fetch(`/api/guest/events/${event.slug}/consent`, {
          method: "POST",
          headers: getCsrfHeaders({ "Content-Type": "application/json" }),
          body: JSON.stringify({
            accepted: true,
            isGuardianConsent: personLabel === "child",
            purpose: `Find photos of my ${personLabel} from this event only`,
          }),
        });
      }

      const res = await fetch(`/api/guest/events/${event.slug}/search`, {
        method: "POST",
        headers: getCsrfHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({
          ...payload,
          personLabel,
          isChildSearch: personLabel === "child",
          guardianConsentAccepted: personLabel === "child" ? extraConsent : false,
        }),
      });

      const data = (await res.json()) as {
        ok?: boolean;
        matchCount?: number;
        code?: string;
        message?: string;
        error?: { message?: string };
      };

      clearTimeout(timer);

      if (!res.ok) {
        setError(
          data.message ?? data.error?.message ?? "We could not complete face matching. Please try again."
        );
        setScreen("selfie");
        return;
      }

      setMatchProgress(100);
      setMatchStatusText(
        data.matchCount
          ? `Found ${data.matchCount} ${data.matchCount === 1 ? "match" : "matches"}`
          : "Preparing your gallery"
      );

      setResultsTab("matches");
      await loadResults("matches", 1);
      setScreen("results");
    } catch {
      clearTimeout(timer);
      setError("Slow or lost connection while matching. Please retry — your session is saved.");
      setScreen("selfie");
    }
  }

  function handleCameraSnap() {
    const video = videoRef.current;
    if (!video || video.videoWidth === 0) {
      setError("Camera feed is not ready yet.");
      return;
    }
    const canvas = document.createElement("canvas");
    const size = Math.min(video.videoWidth, video.videoHeight, 720);
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const sx = (video.videoWidth - size) / 2;
    const sy = (video.videoHeight - size) / 2;
    ctx.drawImage(video, sx, sy, size, size, 0, 0, size, size);
    const dataUrl = canvas.toDataURL("image/jpeg", 0.85);
    void runSelfieSearch({ source: "camera", imageBase64: dataUrl });
  }

  function handleGalleryUpload(file: File) {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        void runSelfieSearch({ source: "gallery", imageBase64: reader.result });
      }
    };
    reader.readAsDataURL(file);
  }

  async function rejectPhotos(ids: string[], reportWrongMatch: boolean) {
    if (ids.length === 0) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/guest/events/${event.slug}/matches/reject`, {
        method: "POST",
        headers: getCsrfHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({ photoIds: ids, reportWrongMatch }),
      });
      if (res.ok) {
        const removeSet = new Set(ids);
        setPhotos((prev) => prev.filter((p) => !removeSet.has(p.id)));
        setMatchTotal((c) => Math.max(0, c - ids.length));
        setSelectedIds((prev) => {
          const next = new Set(prev);
          ids.forEach((id) => next.delete(id));
          return next;
        });
        setRejectIds(new Set());
        setRejectMode(false);
        setViewerPhoto(null);
        showToast("Thanks. We removed those photos from your matches.");
      }
    } finally {
      setBusy(false);
    }
  }

  async function submitFallbackRequest(e: FormEvent) {
    e.preventDefault();
    if (!showFallbackModal) return;
    setBusy(true);
    try {
      const type =
        showFallbackModal === "PRIVACY"
          ? "PRIVACY"
          : showFallbackModal === "NOTIFY"
            ? "OTHER"
            : "FIND_ME";
      const res = await fetch(`/api/guest/events/${event.slug}/requests`, {
        method: "POST",
        headers: getCsrfHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({
          type,
          guestLabel: fallbackName || undefined,
          message:
            showFallbackModal === "NOTIFY"
              ? `Notify me when new photos are added: ${fallbackMessage}`
              : fallbackMessage,
          photoId: fallbackPhotoId,
        }),
      });
      const data = (await res.json()) as {
        message?: string;
        error?: { message?: string };
      };
      if (!res.ok) {
        showToast(data.error?.message ?? "Could not send request.");
        return;
      }
      setShowFallbackModal(null);
      setFallbackPhotoId(undefined);
      setFallbackMessage("");
      showToast(data.message ?? "Sent to the photographer.");
    } finally {
      setBusy(false);
    }
  }

  async function handleDeleteMyData() {
    setBusy(true);
    try {
      const res = await fetch(`/api/guest/events/${event.slug}/privacy/delete`, {
        method: "POST",
        headers: getCsrfHeaders(),
      });
      if (res.ok) {
        setShowDeleteConfirm(false);
        setPhotos([]);
        setSelectedIds(new Set());
        setScreen("deleted");
      }
    } finally {
      setBusy(false);
    }
  }

  const handleDownloadSingle = async (photoId: string) => {
    setBusy(true);
    try {
      const res = await fetch(`/api/guest/events/${event.slug}/downloads/grant`, {
        method: "POST",
        headers: getCsrfHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({ photoId }),
      });
      const data = (await res.json()) as {
        downloadUrl?: string;
        error?: { message?: string };
      };
      if (!res.ok || !data.downloadUrl) {
        showToast(data.error?.message ?? "Could not create download link.");
        return;
      }
      window.open(data.downloadUrl, "_blank", "noopener,noreferrer");
    } finally {
      setBusy(false);
    }
  };

  const handleDownloadZip = async (openWhatsApp = false) => {
    setBusy(true);
    try {
      const res = await fetch(`/api/guest/events/${event.slug}/downloads/zip`, {
        method: "POST",
        headers: getCsrfHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({}),
      });
      const data = (await res.json()) as {
        downloadUrl?: string;
        whatsappUrl?: string;
        error?: { message?: string };
      };
      if (!res.ok || !data.downloadUrl) {
        showToast(data.error?.message ?? "Could not prepare ZIP download.");
        return;
      }
      if (data.whatsappUrl) setZipWhatsAppUrl(data.whatsappUrl);
      if (openWhatsApp && data.whatsappUrl) {
        window.open(data.whatsappUrl, "_blank", "noopener,noreferrer");
      } else {
        window.open(data.downloadUrl, "_blank", "noopener,noreferrer");
      }
    } finally {
      setBusy(false);
    }
  };

  // Handle redirect return from Paystack / Mock checkout (?paymentRef=...)
  useEffect(() => {
    if (typeof window === "undefined") return;
    const sp = new URLSearchParams(window.location.search);
    const paymentRef = sp.get("paymentRef");
    if (!paymentRef) return;

    fetch(`/api/guest/events/${event.slug}/payments/verify`, {
      method: "POST",
      headers: getCsrfHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({ reference: paymentRef }),
    })
      .then(async (res) => {
        const data = (await res.json()) as { ok?: boolean; status?: string };
        if (data.ok || data.status === "PAID") {
          const r = await fetch(`/api/guest/events/${event.slug}/results?tab=matches&limit=60`);
          if (r.ok) {
            const rJson = (await r.json()) as { photos: GuestPhoto[] };
            setUnlockedPhotos(rJson.photos.filter((p) => p.owned || p.isFree));
          }
          setScreen("unlocked");
          showToast("Payment verified — your photos are unlocked!");
        } else if (data.status === "PENDING") {
          showToast("Payment is pending bank confirmation. Refresh in a moment.");
        } else {
          showToast("Payment was not completed. You can retry safely.");
        }
      })
      .catch(() => {});
  }, [event.slug, showToast]);

  // Quote computation using exact integer kobo math
  const quote = useMemo(() => {
    const activeIds =
      selectedIds.size > 0
        ? Array.from(selectedIds)
        : photos.filter((p) => !p.isFree && !p.owned).map((p) => p.id);
    return calculatePurchaseQuote({
      selectedPhotoIds: activeIds,
      isWholeGallery: selectedIds.size === 0 && matchTotal > 0,
      pricePerPhotoMinor: event.pricePerPhoto,
      galleryCapMinor: event.galleryCap,
      platformFeePct: 10,
      processingFeeMinor: event.processingFee,
      sponsoredMode: event.sponsoredMode,
      freeHighlightPhotoIds: photos.filter((p) => p.isHighlight).map((p) => p.id),
    });
  }, [selectedIds, photos, matchTotal, event]);

  const dateLabel = new Date(event.dateIso).toLocaleDateString("en-GB", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  });

  // Unavailable event states (NOT_OPEN_YET / EXPIRED / CLOSED)
  if (event.availability !== "READY") {
    const heading =
      event.availability === "NOT_OPEN_YET"
        ? "This gallery isn't open yet"
        : event.availability === "EXPIRED"
          ? "This gallery has expired"
          : "This gallery is now closed";

    const detail =
      event.availability === "NOT_OPEN_YET"
        ? `Opens on ${new Date(event.galleryOpensAtIso).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" })}.`
        : `Gallery closed on ${new Date(event.galleryExpiresAtIso).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" })}.`;

    return (
      <main id="main-content" className="mx-auto flex min-h-screen max-w-md flex-col justify-center px-5 py-10">
        <div className="surface-card space-y-4 p-6">
          <div className="text-xs font-semibold uppercase tracking-[0.08em] text-gold">
            Photos by {event.studioName}
          </div>
          <h1 className="text-2xl">{event.title}</h1>
          <div className="rounded-xl bg-warn p-4 text-sm text-[#5d4710]">
            <div className="font-semibold">{heading}</div>
            <div className="mt-1 text-xs">{detail}</div>
          </div>
          <button
            type="button"
            onClick={() => {
              setFallbackPhotoId(undefined);
              setShowFallbackModal("FIND_ME");
            }}
            className="btn-primary w-full"
          >
            Message {event.studioName}
          </button>
          {event.studioSlug && (
            <Link
              href={`/s/${event.studioSlug}`}
              className="btn-ghost block w-full text-center text-xs"
            >
              View other galleries by {event.studioName}
            </Link>
          )}
        </div>

        {showFallbackModal && (
          <FallbackModal
            mode={showFallbackModal}
            studioName={event.studioName}
            guestName={fallbackName}
            setGuestName={setFallbackName}
            message={fallbackMessage}
            setMessage={setFallbackMessage}
            busy={busy}
            onClose={() => setShowFallbackModal(null)}
            onSubmit={submitFallbackRequest}
          />
        )}
        {toast && <ToastBanner message={toast} />}
      </main>
    );
  }

  return (
    <main id="main-content" className="mx-auto flex min-h-screen max-w-lg flex-col px-5 pb-10 pt-7">
      {/* Top studio eyebrow & language selector */}
      <div className="mb-3 flex items-center justify-between gap-2">
        <span className="text-xs font-semibold uppercase tracking-[0.08em] text-gold">
          Photos by {event.studioName}
        </span>
        <select
          aria-label="Language"
          value={language}
          onChange={(e) => setLanguage(e.target.value)}
          className="rounded-lg border border-line bg-card px-2 py-1 text-xs text-mute"
        >
          <option value="en">English</option>
          <option value="yo" disabled>
            Yoruba (soon)
          </option>
          <option value="ha" disabled>
            Hausa (soon)
          </option>
          <option value="ig" disabled>
            Igbo (soon)
          </option>
          <option value="pcm" disabled>
            Pidgin (soon)
          </option>
        </select>
      </div>

      {/* SCREEN: PIN GATE */}
      {screen === "gate_pin" && (
        <section className="surface-card flex-1 space-y-4 p-6">
          <h1 className="text-[28px] leading-tight">{event.title}</h1>
          <p className="text-sm text-mute">
            {dateLabel} · Enter the event PIN shared by the host or photographer.
          </p>
          <form onSubmit={handlePinSubmit} className="space-y-4 pt-2">
            <div>
              <label htmlFor="event-pin" className="mb-1.5 block text-xs font-semibold">
                Event PIN
              </label>
              <input
                id="event-pin"
                type="text"
                inputMode="numeric"
                pattern="[0-9]{4,6}"
                maxLength={6}
                required
                value={pin}
                onChange={(e) => setPin(e.target.value.replace(/\D/g, ""))}
                placeholder="4-digit PIN"
                className="field-input text-center font-mono text-xl tracking-[0.35em]"
              />
            </div>
            {error && <ErrorBox message={error} />}
            <button type="submit" disabled={busy || pin.length < 4} className="btn-primary w-full py-3.5 text-base">
              {busy ? "Checking…" : "Continue"}
            </button>
          </form>
        </section>
      )}

      {/* SCREEN: APPROVAL GATE */}
      {screen === "gate_approval" && (
        <section className="surface-card flex-1 space-y-4 p-6">
          <h1 className="text-[28px] leading-tight">{event.title}</h1>
          <p className="text-sm text-mute">
            {dateLabel} · This gallery requires photographer approval before searching.
          </p>
          <form onSubmit={handleApprovalSubmit} className="space-y-4 pt-1">
            <div>
              <label htmlFor="guest-name" className="mb-1.5 block text-xs font-semibold">
                Your name
              </label>
              <input
                id="guest-name"
                type="text"
                required
                minLength={2}
                value={guestName}
                onChange={(e) => setGuestName(e.target.value)}
                placeholder="e.g. Ngozi O."
                className="field-input"
              />
            </div>
            <div>
              <label htmlFor="guest-note" className="mb-1.5 block text-xs font-semibold">
                Short note (optional)
              </label>
              <input
                id="guest-note"
                type="text"
                value={guestNote}
                onChange={(e) => setGuestNote(e.target.value)}
                placeholder="e.g. Friend of the bride, table 7"
                className="field-input"
              />
            </div>
            {error && <ErrorBox message={error} />}
            <button type="submit" disabled={busy} className="btn-primary w-full py-3.5 text-base">
              {busy ? "Requesting…" : "Request access"}
            </button>
          </form>
        </section>
      )}

      {/* SCREEN: WAITING FOR APPROVAL */}
      {screen === "approval_waiting" && (
        <section className="surface-card flex flex-1 flex-col items-center justify-center space-y-4 p-6 text-center">
          <div className="h-14 w-14 animate-spin rounded-full border-4 border-line border-t-accent" />
          <h1 className="text-2xl">Waiting for approval</h1>
          <p className="text-sm text-mute">
            {event.studioName} has received your request for <strong>{event.title}</strong>.
            This page checks automatically and opens as soon as you&apos;re approved.
          </p>
        </section>
      )}

      {/* SCREEN: APPROVAL DENIED */}
      {screen === "approval_denied" && (
        <section className="surface-card flex flex-1 flex-col justify-center space-y-4 p-6 text-center">
          <h1 className="text-2xl">Access not approved</h1>
          <p className="text-sm text-mute">
            Your access request for {event.title} was not approved. Please contact the event
            host or {event.studioName} if you think this was a mistake.
          </p>
        </section>
      )}

      {/* SCREEN: CONSENT LANDING (matches guest-prototype s1) */}
      {screen === "consent" && (
        <section className="flex flex-1 flex-col">
          <h1 className="text-[28px] leading-tight">{event.title}</h1>
          <p className="mt-2.5 text-[15px] leading-relaxed text-mute">
            {dateLabel}. Take one selfie and we&apos;ll find every photo you appear in.
          </p>

          <div className="my-5 overflow-hidden rounded-[20px] border border-line bg-gradient-to-b from-[#f2c6a0] to-[#7a3e2b] p-6 text-white">
            <div className="text-xs font-medium uppercase tracking-wider opacity-85">
              {event.photoCount.toLocaleString()} event photos ready
            </div>
            <div className="mt-2 font-serif text-xl font-semibold">
              Watermarked previews first, full resolution after unlock
            </div>
          </div>

          <label className="my-3 flex cursor-pointer items-start gap-3 text-[13px] leading-relaxed text-mute">
            <input
              type="checkbox"
              checked={consentChecked}
              onChange={(e) => setConsentChecked(e.target.checked)}
              className="mt-0.5 h-5 w-5 flex-none accent-accent"
            />
            <span>
              I agree that my selfie is used only to find my photos from this event, and is
              deleted afterwards.{" "}
              <Link href="/privacy" className="text-ink underline">
                Read privacy policy
              </Link>
              .
            </span>
          </label>

          <div className="rounded-xl bg-[#efe8dc] p-3 text-xs leading-relaxed text-mute">
            No account needed. Your selfie never leaves this event gallery and is deleted
            within {initial.selfieRetentionHours} hours.
          </div>

          {error && <ErrorBox message={error} />}

          <div className="mt-auto pt-6">
            <button
              type="button"
              disabled={!consentChecked || busy}
              onClick={() => void handleConsentContinue()}
              className="btn-primary w-full rounded-[14px] py-4 text-base"
            >
              {busy ? "Starting…" : "Find my photos"}
            </button>
          </div>
        </section>
      )}

      {/* SCREEN: SELFIE CAPTURE (matches guest-prototype s2) */}
      {screen === "selfie" && (
        <section className="flex flex-1 flex-col">
          <button
            type="button"
            onClick={() => setScreen("consent")}
            className="mb-2 self-start text-xs text-mute underline"
          >
            ← Back
          </button>
          <h1 className="text-2xl">Take a clear selfie</h1>

          <div className="relative mx-auto my-5 h-[220px] w-[220px] overflow-hidden rounded-full border-[3px] border-accent bg-[#2a2622]">
            <video
              ref={videoRef}
              autoPlay
              playsInline
              muted
              className={`h-full w-full scale-x-[-1] object-cover ${
                camState === "ready" ? "block" : "hidden"
              }`}
            />
            {camState !== "ready" && (
              <div className="flex h-full w-full items-center justify-center text-xs text-[#efe8dc]/80">
                {camState === "denied" ? "Camera unavailable" : "Starting camera…"}
              </div>
            )}
          </div>

          <ul className="mb-3 space-y-1 text-[13px] text-mute">
            <li>
              <span className="mr-2 text-accent">•</span>Face the light, no sunglasses or cap
            </li>
            <li>
              <span className="mr-2 text-accent">•</span>Only you in the frame
            </li>
          </ul>

          {/* Optional: search for family member */}
          <div className="mb-3 rounded-xl border border-line bg-card p-3 text-xs">
            <label htmlFor="person-select" className="font-semibold text-ink">
              Who are you looking for?
            </label>
            <select
              id="person-select"
              value={personLabel}
              onChange={(e) => {
                setPersonLabel(e.target.value as "self" | "spouse" | "parent" | "child");
                setExtraConsent(false);
              }}
              className="field-input mt-1.5 py-2 text-xs"
            >
              <option value="self">Myself</option>
              <option value="spouse">My spouse / partner</option>
              <option value="parent">My parent</option>
              <option value="child">My child</option>
            </select>

            {personLabel !== "self" && (
              <div className="mt-2">
                {personLabel === "child" && !event.childrenSearchable ? (
                  <p className="rounded-lg bg-warn p-2 text-[11px] text-[#5d4710]">
                    Face search for children is turned off for this event. Use &ldquo;Ask the
                    photographer to find me&rdquo; below instead.
                  </p>
                ) : (
                  <label className="flex cursor-pointer items-start gap-2 text-[11px] text-mute">
                    <input
                      type="checkbox"
                      checked={extraConsent}
                      onChange={(e) => setExtraConsent(e.target.checked)}
                      className="mt-0.5 h-4 w-4 accent-accent"
                    />
                    <span>
                      {personLabel === "child"
                        ? "I am the parent or legal guardian of this child and consent to searching this event gallery only."
                        : `I have my ${personLabel}'s permission to search this event gallery for their photos only.`}
                    </span>
                  </label>
                )}
              </div>
            )}
          </div>

          {camState === "denied" && (
            <div className="mb-3 rounded-xl bg-warn p-3 text-xs text-[#5d4710]">
              <strong>Camera permission needed.</strong> Tap the lock/camera icon in your
              browser address bar to allow camera access, then tap Retry camera — or use a
              fallback option below.
              <button
                type="button"
                onClick={() => {
                  setCamState("idle");
                  setCameraRetryTick((n) => n + 1);
                }}
                className="ml-2 font-semibold underline"
              >
                Retry camera
              </button>
            </div>
          )}

          {error && <ErrorBox message={error} />}

          <div className="mt-auto space-y-2 pt-3">
            <button
              type="button"
              disabled={camState !== "ready"}
              onClick={handleCameraSnap}
              className="btn-primary w-full rounded-[14px] py-3.5 text-base"
            >
              Take selfie
            </button>

            {event.allowGallerySelfie && (
              <>
                <input
                  ref={galleryInputRef}
                  type="file"
                  accept="image/jpeg,image/png,image/webp,image/heic"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) handleGalleryUpload(f);
                    e.target.value = "";
                  }}
                />
                <button
                  type="button"
                  onClick={() => galleryInputRef.current?.click()}
                  className="btn-ghost w-full rounded-[14px] py-3 text-sm"
                >
                  Choose selfie from gallery
                </button>
              </>
            )}

            {initial.isMockFaceProvider && (
              <button
                type="button"
                onClick={() =>
                  void runSelfieSearch({ source: "demo", demoSeed: "demo-guest-1" })
                }
                className="w-full py-2 text-xs text-mute underline hover:text-ink"
              >
                Use demo selfie instead (sandbox)
              </button>
            )}

            <button
              type="button"
              onClick={() => {
                setFallbackPhotoId(undefined);
                setShowFallbackModal("FIND_ME");
              }}
              className="w-full py-1.5 text-xs text-mute underline hover:text-ink"
            >
              Ask the photographer to find me
            </button>
          </div>
        </section>
      )}

      {/* SCREEN: MATCHING PROGRESS (matches guest-prototype s3) */}
      {screen === "matching" && (
        <section className="flex flex-1 flex-col items-center justify-center py-14 text-center">
          <div className="h-24 w-24 animate-spin rounded-full border-4 border-line border-t-accent" />
          <h1 className="mt-6 text-2xl">Looking for you</h1>
          <p className="mt-2 text-sm text-mute">{matchStatusText}</p>
          <div className="mt-5 h-1.5 w-full max-w-xs overflow-hidden rounded-full bg-line">
            <div
              className="h-full bg-accent transition-all duration-300"
              style={{ width: `${matchProgress}%` }}
            />
          </div>
        </section>
      )}

      {/* SCREEN: RESULTS GRID & NO-MATCHES (matches guest-prototype s4) */}
      {screen === "results" && (
        <section className="flex flex-1 flex-col">
          <div className="flex items-center justify-between gap-2">
            <h1 className="text-2xl">
              {matchTotal > 0
                ? `${matchTotal} ${matchTotal === 1 ? "photo" : "photos"} of you`
                : "No matches found yet"}
            </h1>
            {event.faceSearchEnabled && (
              <button
                type="button"
                onClick={() => setScreen("selfie")}
                className="text-xs font-semibold text-accent underline"
              >
                Retake / add person
              </button>
            )}
          </div>

          {highlightTotal > 0 && (
            <div className="mt-3 flex gap-1.5">
              <button
                type="button"
                onClick={() => {
                  setResultsTab("matches");
                  void loadResults("matches", 1);
                }}
                className={`rounded-full px-3.5 py-1.5 text-xs font-semibold ${
                  resultsTab === "matches"
                    ? "bg-accent text-white"
                    : "bg-[#efe8dc] text-mute"
                }`}
              >
                Your photos ({matchTotal})
              </button>
              <button
                type="button"
                onClick={() => {
                  setResultsTab("highlights");
                  void loadResults("highlights", 1);
                }}
                className={`rounded-full px-3.5 py-1.5 text-xs font-semibold ${
                  resultsTab === "highlights"
                    ? "bg-accent text-white"
                    : "bg-[#efe8dc] text-mute"
                }`}
              >
                Free highlights ({highlightTotal})
              </button>
            </div>
          )}

          {photos.length === 0 ? (
            <div className="surface-card mt-4 space-y-3 p-5">
              <p className="text-sm text-mute">
                We couldn&apos;t find a clear match from that selfie. Try facing the light
                without sunglasses or a cap, or ask the photographer for help.
              </p>
              <div className="flex flex-col gap-2 pt-1">
                {event.faceSearchEnabled && (
                  <button
                    type="button"
                    onClick={() => setScreen("selfie")}
                    className="btn-primary w-full"
                  >
                    Try another selfie
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setFallbackPhotoId(undefined);
                    setShowFallbackModal("FIND_ME");
                  }}
                  className="btn-ghost w-full"
                >
                  Ask the photographer to find me
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setFallbackPhotoId(undefined);
                    setShowFallbackModal("NOTIFY");
                  }}
                  className="py-1.5 text-xs text-mute underline"
                >
                  Notify me when more photos are added
                </button>
              </div>
            </div>
          ) : (
            <>
              <p className="mt-1.5 text-xs text-mute">
                {rejectMode
                  ? "Tap any photos that aren't you, then confirm removal."
                  : "Watermarked previews. Tap photos to pick, or unlock them all."}
              </p>

              <div className="my-3 grid grid-cols-2 gap-2 sm:grid-cols-3">
                {photos.map((photo) => {
                  const isSel = rejectMode
                    ? rejectIds.has(photo.id)
                    : selectedIds.has(photo.id);
                  return (
                    <div
                      key={photo.id}
                      onContextMenu={(e) => e.preventDefault()}
                      className={`relative aspect-[4/5] select-none overflow-hidden rounded-xl border-2 bg-[#efe8dc] ${
                        isSel
                          ? rejectMode
                            ? "border-danger"
                            : "border-accent"
                          : "border-transparent"
                      }`}
                    >
                      <button
                        type="button"
                        aria-pressed={isSel}
                        aria-label={
                          isSel ? "Deselect event photo" : "Select event photo"
                        }
                        onClick={() => {
                          if (rejectMode) {
                            setRejectIds((prev) => {
                              const next = new Set(prev);
                              if (next.has(photo.id)) next.delete(photo.id);
                              else next.add(photo.id);
                              return next;
                            });
                          } else {
                            setSelectedIds((prev) => {
                              const next = new Set(prev);
                              if (next.has(photo.id)) next.delete(photo.id);
                              else next.add(photo.id);
                              return next;
                            });
                          }
                        }}
                        className="block h-full w-full"
                      >
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={photo.thumbUrl}
                          alt="Watermarked event photo preview"
                          loading="lazy"
                          decoding="async"
                          draggable={false}
                          className="h-full w-full object-cover"
                        />
                      </button>

                      <span
                        className={`pointer-events-none absolute right-1.5 top-1.5 flex h-6 w-6 items-center justify-center rounded-full border border-white text-xs font-bold ${
                          isSel
                            ? rejectMode
                              ? "bg-danger text-white"
                              : "bg-accent text-white"
                            : "bg-white/85 text-transparent"
                        }`}
                      >
                        ✓
                      </span>

                      {photo.isFree && (
                        <span className="absolute left-1.5 top-1.5 rounded-md bg-gold px-1.5 py-0.5 text-[10px] font-semibold text-white">
                          Free
                        </span>
                      )}

                      {!rejectMode && (
                        <div className="absolute inset-x-1.5 bottom-1.5 flex justify-between gap-1">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setViewerPhoto(photo);
                            }}
                            className="rounded-md bg-black/65 px-2 py-1 text-[10px] font-medium text-white"
                          >
                            View
                          </button>
                          {resultsTab === "matches" && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                void rejectPhotos([photo.id], false);
                              }}
                              className="rounded-md bg-black/65 px-2 py-1 text-[10px] font-medium text-white"
                            >
                              Not me
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              {page < totalPages && (
                <button
                  type="button"
                  onClick={() => void loadResults(resultsTab, page + 1, true)}
                  className="btn-ghost mb-3 w-full py-2.5 text-xs"
                >
                  Load more photos
                </button>
              )}

              {resultsTab === "matches" && (
                <div className="mb-3 flex justify-center gap-3">
                  {rejectMode ? (
                    <>
                      <button
                        type="button"
                        disabled={rejectIds.size === 0 || busy}
                        onClick={() =>
                          void rejectPhotos(Array.from(rejectIds), true)
                        }
                        className="rounded-xl bg-danger px-4 py-2 text-xs font-semibold text-white disabled:opacity-50"
                      >
                        Remove {rejectIds.size} selected
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setRejectMode(false);
                          setRejectIds(new Set());
                        }}
                        className="btn-ghost px-4 py-2 text-xs"
                      >
                        Cancel
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setRejectMode(true)}
                      className="py-1.5 text-xs text-mute underline hover:text-ink"
                    >
                      Some aren&apos;t me
                    </button>
                  )}
                </div>
              )}

              {!rejectMode && resultsTab === "matches" && (
                <div className="sticky bottom-0 bg-gradient-to-t from-bg via-bg to-transparent pb-2 pt-4">
                  <button
                    type="button"
                    onClick={() => setShowCheckoutSheet(true)}
                    className="btn-primary w-full rounded-[14px] py-4 text-base shadow-lg"
                  >
                    {selectedIds.size > 0
                      ? `Unlock ${selectedIds.size} ${selectedIds.size === 1 ? "photo" : "photos"} · ${formatMinorCurrency(quote.amountInt, event.currency)}`
                      : `Unlock all ${matchTotal} · ${formatMinorCurrency(quote.amountInt, event.currency)}`}
                  </button>
                </div>
              )}
            </>
          )}
        </section>
      )}

      {/* SCREEN: UNLOCKED DOWNLOADS (matches guest-prototype s6) */}
      {screen === "unlocked" && (
        <section className="flex flex-1 flex-col">
          <div className="mx-auto my-4 flex h-16 w-16 items-center justify-center rounded-full bg-accent text-3xl text-white">
            ✓
          </div>
          <h1 className="text-center text-2xl">Your photos are unlocked</h1>
          <p className="mt-1 text-center text-sm text-mute">
            {unlockedPhotos.length} full-resolution{" "}
            {unlockedPhotos.length === 1 ? "photo" : "photos"} ready to download
          </p>

          <div className="my-4 grid grid-cols-2 gap-2 sm:grid-cols-3">
            {unlockedPhotos.map((p) => (
              <div
                key={p.id}
                className="relative aspect-[4/5] overflow-hidden rounded-xl border border-line bg-[#efe8dc]"
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={p.thumbUrl}
                  alt="Unlocked photo"
                  loading="lazy"
                  decoding="async"
                  className="h-full w-full object-cover"
                />
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleDownloadSingle(p.id)}
                  className="absolute inset-x-1.5 bottom-1.5 rounded-lg bg-accent px-2 py-1.5 text-[11px] font-semibold text-white"
                >
                  Download HD
                </button>
              </div>
            ))}
          </div>

          <div className="sticky bottom-0 mt-auto space-y-2 bg-gradient-to-t from-bg via-bg to-transparent pb-2 pt-4">
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleDownloadZip(false)}
              className="btn-primary w-full rounded-[14px] py-3.5 text-base"
            >
              {busy ? "Preparing ZIP…" : "Download all (ZIP)"}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() =>
                zipWhatsAppUrl
                  ? window.open(zipWhatsAppUrl, "_blank", "noopener,noreferrer")
                  : void handleDownloadZip(true)
              }
              className="btn-ghost w-full rounded-[14px] py-3 text-sm"
            >
              Send to my WhatsApp
            </button>
            <button
              type="button"
              onClick={() => setShowDeleteConfirm(true)}
              className="w-full py-1.5 text-xs text-mute underline"
            >
              Delete my selfie now
            </button>
          </div>
        </section>
      )}

      {/* SCREEN: DELETED CONFIRMATION */}
      {screen === "deleted" && (
        <section className="surface-card flex flex-1 flex-col items-center justify-center space-y-4 p-6 text-center">
          <div className="flex h-16 w-16 items-center justify-center rounded-full bg-accent text-3xl text-white">
            ✓
          </div>
          <h1 className="text-2xl">Your data has been deleted</h1>
          <p className="text-sm text-mute">
            Your selfie reference, face matches, and session for {event.title} have been
            permanently removed.
          </p>
        </section>
      )}

      {/* Always-visible Privacy Controls Footer */}
      {screen !== "deleted" && (
        <footer className="mt-6 flex flex-wrap items-center justify-center gap-x-4 gap-y-1 border-t border-line pt-4 text-xs text-mute">
          <button
            type="button"
            onClick={() => setShowRecoveryModal(true)}
            className="underline hover:text-ink"
          >
            Recover unlocked photos
          </button>
          <button
            type="button"
            onClick={() => setShowDeleteConfirm(true)}
            className="underline hover:text-ink"
          >
            Delete my selfie &amp; data now
          </button>
          <Link href={`/e/${event.slug}/opt-out`} className="underline hover:text-ink">
            I don&apos;t want to be searchable at this event
          </Link>
          <button
            type="button"
            onClick={() => {
              setFallbackPhotoId(undefined);
              setShowFallbackModal("PRIVACY");
            }}
            className="underline hover:text-ink"
          >
            Report a privacy concern
          </button>
          <Link href="/privacy" className="underline hover:text-ink">
            Privacy policy
          </Link>
        </footer>
      )}

      {/* Photo Preview Modal */}
      {viewerPhoto && (
        <div
          className="fixed inset-0 z-40 flex items-center justify-center bg-ink/65 p-4"
          onClick={() => setViewerPhoto(null)}
        >
          <div
            className="w-full max-w-md rounded-2xl bg-card p-4 shadow-xl"
            onClick={(e) => e.stopPropagation()}
            onContextMenu={(e) => e.preventDefault()}
          >
            <div className="overflow-hidden rounded-xl bg-[#efe8dc]">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={viewerPhoto.previewUrl}
                alt="Watermarked preview"
                draggable={false}
                className="max-h-[65vh] w-full select-none object-contain"
              />
            </div>
            <p className="mt-2 text-center text-[11px] text-mute">
              Watermarked preview · Full resolution unlocked after payment
            </p>
            <div className="mt-3 flex flex-wrap justify-between gap-2">
              <div className="flex gap-2">
                {resultsTab === "matches" && (
                  <button
                    type="button"
                    onClick={() => void rejectPhotos([viewerPhoto.id], false)}
                    className="btn-ghost px-3 py-1.5 text-xs"
                  >
                    Not me
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setFallbackPhotoId(viewerPhoto.id);
                    setViewerPhoto(null);
                    setShowFallbackModal("PRIVACY");
                  }}
                  className="btn-ghost px-3 py-1.5 text-xs text-danger"
                >
                  Report privacy concern
                </button>
              </div>
              <button
                type="button"
                onClick={() => setViewerPhoto(null)}
                className="btn-primary px-4 py-1.5 text-xs"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Live Checkout Sheet (Paystack / Mock / Pay-later / Third-party / Sponsored) */}
      {showCheckoutSheet && (
        <GuestCheckoutSheet
          eventSlug={event.slug}
          currency={event.currency}
          selectedPhotoIds={Array.from(selectedIds)}
          matchTotal={matchTotal}
          amountInt={quote.amountInt}
          feeInt={quote.feeInt}
          totalChargedInt={quote.totalChargedInt}
          sponsoredMode={event.sponsoredMode}
          onClose={() => setShowCheckoutSheet(false)}
          onToast={showToast}
          onUnlocked={async (msg) => {
            setShowCheckoutSheet(false);
            showToast(msg);
            const r = await fetch(
              `/api/guest/events/${event.slug}/results?tab=matches&limit=60`
            );
            if (r.ok) {
              const rJson = (await r.json()) as { photos: GuestPhoto[] };
              setUnlockedPhotos(rJson.photos.filter((p) => p.owned || p.isFree));
            }
            setScreen("unlocked");
          }}
        />
      )}

      {/* OTP Recovery Modal */}
      {showRecoveryModal && (
        <GuestRecoveryModal
          eventSlug={event.slug}
          onClose={() => setShowRecoveryModal(false)}
          onRecovered={(restored) => {
            setShowRecoveryModal(false);
            setUnlockedPhotos(restored);
            setScreen("unlocked");
            showToast(`Restored ${restored.length} unlocked photos`);
          }}
        />
      )}

      {/* Delete My Data Confirmation Modal */}
      {showDeleteConfirm && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-ink/60 p-4"
          onClick={() => setShowDeleteConfirm(false)}
        >
          <div
            className="w-full max-w-sm rounded-2xl bg-card p-5 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <h2 className="text-lg">Delete your selfie &amp; session data?</h2>
            <p className="mt-2 text-xs leading-relaxed text-mute">
              This immediately deletes your match results and guest session for this event.
              You can always take a new selfie later if you want to search again.
            </p>
            <div className="mt-4 flex gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleDeleteMyData()}
                className="rounded-xl bg-danger px-4 py-2 text-xs font-semibold text-white"
              >
                {busy ? "Deleting…" : "Delete now"}
              </button>
              <button
                type="button"
                onClick={() => setShowDeleteConfirm(false)}
                className="btn-ghost px-4 py-2 text-xs"
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Fallback / Privacy Issue Modal */}
      {showFallbackModal && (
        <FallbackModal
          mode={showFallbackModal}
          studioName={event.studioName}
          guestName={fallbackName}
          setGuestName={setFallbackName}
          message={fallbackMessage}
          setMessage={setFallbackMessage}
          busy={busy}
          onClose={() => setShowFallbackModal(null)}
          onSubmit={submitFallbackRequest}
        />
      )}

      {toast && <ToastBanner message={toast} />}
    </main>
  );
}

function ErrorBox({ message }: { message: string }) {
  return (
    <div
      role="alert"
      className="mt-3 rounded-xl bg-danger-soft px-3.5 py-2.5 text-xs font-medium text-danger"
    >
      {message}
    </div>
  );
}

function ToastBanner({ message }: { message: string }) {
  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed bottom-5 left-1/2 z-50 -translate-x-1/2 rounded-xl bg-ink px-4 py-2.5 text-xs font-medium text-white shadow-lg"
    >
      {message}
    </div>
  );
}

function FallbackModal({
  mode,
  studioName,
  guestName,
  setGuestName,
  message,
  setMessage,
  busy,
  onClose,
  onSubmit,
}: {
  mode: "FIND_ME" | "PRIVACY" | "NOTIFY";
  studioName: string;
  guestName: string;
  setGuestName: (v: string) => void;
  message: string;
  setMessage: (v: string) => void;
  busy: boolean;
  onClose: () => void;
  onSubmit: (e: FormEvent) => void;
}) {
  const title =
    mode === "PRIVACY"
      ? "Report a privacy concern"
      : mode === "NOTIFY"
        ? "Notify me when more photos arrive"
        : `Ask ${studioName} to find you`;

  const placeholder =
    mode === "PRIVACY"
      ? "Tell the photographer why this photo should be hidden (e.g. shows a child)."
      : mode === "NOTIFY"
        ? "Share your phone number or note so we can let you know when new photos are uploaded."
        : "Describe what you wore or where you sat (e.g. red gele, table 7) plus how to reach you.";

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-ink/60 p-4"
      onClick={onClose}
    >
      <form
        onSubmit={onSubmit}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md space-y-3 rounded-2xl bg-card p-5 shadow-xl"
      >
        <h2 className="text-lg">{title}</h2>
        <div>
          <label htmlFor="fb-name" className="mb-1 block text-xs font-semibold">
            Your name or phone (optional)
          </label>
          <input
            id="fb-name"
            type="text"
            value={guestName}
            onChange={(e) => setGuestName(e.target.value)}
            placeholder="e.g. Tunde · 0803 ••• 4412"
            className="field-input"
          />
        </div>
        <div>
          <label htmlFor="fb-msg" className="mb-1 block text-xs font-semibold">
            Message
          </label>
          <textarea
            id="fb-msg"
            rows={3}
            required
            minLength={5}
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            placeholder={placeholder}
            className="field-input"
          />
        </div>
        <p className="text-[11px] text-mute">
          Only your message is shared with {studioName}. Selfies are never shown to
          photographers.
        </p>
        <div className="flex gap-2 pt-1">
          <button type="submit" disabled={busy} className="btn-primary flex-1 py-2.5 text-xs">
            {busy ? "Sending…" : "Send request"}
          </button>
          <button type="button" onClick={onClose} className="btn-ghost px-4 py-2.5 text-xs">
            Cancel
          </button>
        </div>
      </form>
    </div>
  );
}
