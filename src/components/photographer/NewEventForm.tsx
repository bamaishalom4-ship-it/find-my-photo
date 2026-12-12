"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState, type FormEvent } from "react";
import { useToast } from "@/components/photographer/ToastProvider";
import { getCsrfHeaders } from "@/lib/client-csrf";
import { formatMinorCurrency } from "@/lib/money";
import { calculatePurchaseQuote } from "@/lib/pricing";

interface NewEventFormProps {
  defaultPriceNaira: number;
  defaultCapNaira: number;
  platformFeePct: number;
  processingFeeMinor: number;
  currency: string;
}

export function NewEventForm({
  defaultPriceNaira,
  defaultCapNaira,
  platformFeePct,
  processingFeeMinor,
  currency,
}: NewEventFormProps) {
  const router = useRouter();
  const { showToast } = useToast();

  const [title, setTitle] = useState("");
  const [date, setDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [galleryDurationDays, setGalleryDurationDays] = useState(90);
  const [accessMode, setAccessMode] = useState<"PUBLIC" | "PIN" | "APPROVAL">("PUBLIC");
  const [faceSearchEnabled, setFaceSearchEnabled] = useState(true);
  const [faceTermsAccepted, setFaceTermsAccepted] = useState(false);
  const [childrenSearchable, setChildrenSearchable] = useState(false);
  const [allowGallerySelfie, setAllowGallerySelfie] = useState(false);
  const [priceNaira, setPriceNaira] = useState(String(defaultPriceNaira));
  const [capNaira, setCapNaira] = useState(String(defaultCapNaira));
  const [sponsoredMode, setSponsoredMode] = useState<
    "NONE" | "FREE_HIGHLIGHTS" | "FULL_SPONSORED"
  >("NONE");
  const [sponsoredCap, setSponsoredCap] = useState("50");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const priceMinor = Math.max(0, Math.round((Number(priceNaira) || 0) * 100));
  const capMinor = Math.max(0, Math.round((Number(capNaira) || 0) * 100));

  const exampleQuote = useMemo(
    () =>
      calculatePurchaseQuote({
        selectedPhotoIds: ["1", "2", "3", "4", "5", "6", "7", "8"],
        pricePerPhotoMinor: priceMinor,
        galleryCapMinor: capMinor,
        platformFeePct,
        processingFeeMinor,
        sponsoredMode,
      }),
    [priceMinor, capMinor, platformFeePct, processingFeeMinor, sponsoredMode]
  );

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);

    if (faceSearchEnabled && !faceTermsAccepted) {
      const msg = "Please accept the terms to enable face search";
      setError(msg);
      showToast(msg);
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch("/api/events", {
        method: "POST",
        headers: getCsrfHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({
          title,
          date,
          galleryDurationDays,
          accessMode,
          faceSearchEnabled,
          faceTermsAccepted,
          childrenSearchable,
          allowGallerySelfie,
          pricePerPhotoMinor: priceMinor,
          galleryCapMinor: capMinor,
          sponsoredMode,
          sponsoredDownloadCapPerGuest:
            sponsoredMode === "FULL_SPONSORED" ? Number(sponsoredCap) || 50 : null,
        }),
      });

      const data = (await res.json()) as {
        event?: { id: string };
        error?: { message?: string };
      };

      if (!res.ok || !data.event) {
        const msg = data.error?.message ?? "Could not create event. Please check your inputs.";
        setError(msg);
        showToast(msg);
        return;
      }

      showToast("Event created. Next: upload photos");
      router.push(`/dashboard/events/${data.event.id}?tab=upload`);
      router.refresh();
    } catch {
      setError("Network error while creating event. Please try again.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-3.5">
      <div className="mb-2">
        <Link href="/dashboard/events" className="btn-ghost px-3 py-1.5 text-xs">
          ← Events
        </Link>
        <h1 className="mt-2.5 text-[28px]">New event</h1>
      </div>

      {/* Details */}
      <section className="surface-card p-5">
        <h2 className="text-lg">Details</h2>
        <div className="mt-3">
          <label htmlFor="event-title" className="mb-1.5 block text-xs font-semibold">
            Event title
          </label>
          <input
            id="event-title"
            type="text"
            required
            minLength={2}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="e.g. Chidi 40th Birthday"
            className="field-input"
          />
        </div>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <div>
            <label htmlFor="event-date" className="mb-1.5 block text-xs font-semibold">
              Event date
            </label>
            <input
              id="event-date"
              type="date"
              required
              value={date}
              onChange={(e) => setDate(e.target.value)}
              className="field-input"
            />
          </div>
          <div>
            <label htmlFor="gallery-days" className="mb-1.5 block text-xs font-semibold">
              Gallery open for
            </label>
            <select
              id="gallery-days"
              value={galleryDurationDays}
              onChange={(e) => setGalleryDurationDays(Number(e.target.value))}
              className="field-input"
            >
              <option value={30}>30 days</option>
              <option value={90}>90 days</option>
              <option value={180}>180 days</option>
            </select>
          </div>
        </div>
      </section>

      {/* Who can enter */}
      <section className="surface-card p-5">
        <h2 className="text-lg">Who can enter</h2>
        <div className="mt-2 divide-y divide-line">
          <label className="flex cursor-pointer items-start gap-3 py-3">
            <input
              type="radio"
              name="accessMode"
              checked={accessMode === "PUBLIC"}
              onChange={() => setAccessMode("PUBLIC")}
              className="mt-0.5 h-4 w-4 accent-accent"
            />
            <div>
              <div className="text-sm font-semibold">Public link</div>
              <div className="text-xs text-mute">
                Anyone with the link or QR code can search.
              </div>
            </div>
          </label>
          <label className="flex cursor-pointer items-start gap-3 py-3">
            <input
              type="radio"
              name="accessMode"
              checked={accessMode === "PIN"}
              onChange={() => setAccessMode("PIN")}
              className="mt-0.5 h-4 w-4 accent-accent"
            />
            <div>
              <div className="text-sm font-semibold">PIN protected</div>
              <div className="text-xs text-mute">
                Guests need a PIN. Attempts are rate limited.
              </div>
            </div>
          </label>
          <label className="flex cursor-pointer items-start gap-3 py-3">
            <input
              type="radio"
              name="accessMode"
              checked={accessMode === "APPROVAL"}
              onChange={() => setAccessMode("APPROVAL")}
              className="mt-0.5 h-4 w-4 accent-accent"
            />
            <div>
              <div className="text-sm font-semibold">Approval required</div>
              <div className="text-xs text-mute">
                You approve each guest before they can search.
              </div>
            </div>
          </label>
        </div>
      </section>

      {/* Face search and privacy */}
      <section className="surface-card p-5">
        <h2 className="text-lg">Face search and privacy</h2>
        <div className="mt-2 divide-y divide-line">
          <div className="py-3">
            <label className="flex cursor-pointer items-start gap-3">
              <input
                type="checkbox"
                checked={faceSearchEnabled}
                onChange={(e) => setFaceSearchEnabled(e.target.checked)}
                className="mt-0.5 h-4 w-4 accent-accent"
              />
              <div>
                <div className="text-sm font-semibold">
                  Let guests find photos with a selfie
                </div>
                <div className="text-xs text-mute">
                  Guests give explicit consent. Selfies and face data are deleted after 24
                  hours or 30 days after the event.
                </div>
              </div>
            </label>

            {faceSearchEnabled && (
              <div className="mt-3 rounded-xl bg-warn p-3 text-xs text-[#5d4710]">
                By turning this on you confirm you will show the privacy notice on your QR
                sign and accept the data processing terms.
                <label className="mt-2 flex cursor-pointer items-center gap-2 font-semibold">
                  <input
                    type="checkbox"
                    checked={faceTermsAccepted}
                    onChange={(e) => setFaceTermsAccepted(e.target.checked)}
                    className="h-4 w-4 accent-accent"
                  />
                  <span>I accept the terms</span>
                </label>
              </div>
            )}
          </div>

          <label className="flex cursor-pointer items-start gap-3 py-3">
            <input
              type="checkbox"
              checked={childrenSearchable}
              disabled={!faceSearchEnabled}
              onChange={(e) => setChildrenSearchable(e.target.checked)}
              className="mt-0.5 h-4 w-4 accent-accent"
            />
            <div>
              <div className="text-sm font-semibold">Allow children to be searched</div>
              <div className="text-xs text-mute">
                Off by default. When on, a parent/guardian consent line is shown. Note:
                automated age detection is approximate and not infallible.
              </div>
            </div>
          </label>

          <label className="flex cursor-pointer items-start gap-3 py-3">
            <input
              type="checkbox"
              checked={allowGallerySelfie}
              disabled={!faceSearchEnabled}
              onChange={(e) => setAllowGallerySelfie(e.target.checked)}
              className="mt-0.5 h-4 w-4 accent-accent"
            />
            <div>
              <div className="text-sm font-semibold">Allow selfie upload from gallery</div>
              <div className="text-xs text-mute">
                Camera-only is safer against people searching for someone else.
              </div>
            </div>
          </label>
        </div>
      </section>

      {/* Pricing */}
      <section className="surface-card p-5">
        <h2 className="text-lg">Pricing</h2>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <div>
            <label htmlFor="price-per-photo" className="mb-1.5 block text-xs font-semibold">
              Price per photo (₦)
            </label>
            <input
              id="price-per-photo"
              type="number"
              min={0}
              step={50}
              value={priceNaira}
              onChange={(e) => setPriceNaira(e.target.value)}
              className="field-input"
            />
          </div>
          <div>
            <label htmlFor="gallery-cap" className="mb-1.5 block text-xs font-semibold">
              Full gallery cap (₦)
            </label>
            <input
              id="gallery-cap"
              type="number"
              min={0}
              step={100}
              value={capNaira}
              onChange={(e) => setCapNaira(e.target.value)}
              className="field-input"
            />
          </div>
        </div>

        <div className="mt-3">
          <label htmlFor="sponsorship" className="mb-1.5 block text-xs font-semibold">
            Sponsorship
          </label>
          <select
            id="sponsorship"
            value={sponsoredMode}
            onChange={(e) =>
              setSponsoredMode(
                e.target.value as "NONE" | "FREE_HIGHLIGHTS" | "FULL_SPONSORED"
              )
            }
            className="field-input"
          >
            <option value="NONE">Guests pay</option>
            <option value="FREE_HIGHLIGHTS">Free highlights, guests pay for the rest</option>
            <option value="FULL_SPONSORED">
              Host sponsors everything (download cap per guest)
            </option>
          </select>
        </div>

        {sponsoredMode === "FULL_SPONSORED" && (
          <div className="mt-3 max-w-xs">
            <label htmlFor="sponsored-cap" className="mb-1.5 block text-xs font-semibold">
              Download cap per guest
            </label>
            <input
              id="sponsored-cap"
              type="number"
              min={1}
              max={1000}
              value={sponsoredCap}
              onChange={(e) => setSponsoredCap(e.target.value)}
              className="field-input"
            />
          </div>
        )}

        <div className="mt-4 rounded-xl border border-line bg-[#fbf8f2] p-3.5 text-xs">
          <div className="mb-2 font-semibold text-ink">Example: guest buys 8 photos</div>
          <div className="flex justify-between py-0.5 text-mute">
            <span>
              Photos ({formatMinorCurrency(priceMinor, currency)} × 8, capped at{" "}
              {formatMinorCurrency(capMinor, currency)})
            </span>
            <strong className="text-ink">
              {formatMinorCurrency(exampleQuote.amountInt, currency)}
            </strong>
          </div>
          <div className="flex justify-between py-0.5 text-mute">
            <span>Processing fee (guest pays)</span>
            <strong className="text-ink">
              {formatMinorCurrency(exampleQuote.feeInt, currency)}
            </strong>
          </div>
          <div className="flex justify-between py-0.5 text-mute">
            <span>Platform fee ({platformFeePct}%)</span>
            <strong className="text-ink">
              -{formatMinorCurrency(exampleQuote.platformFeeInt, currency)}
            </strong>
          </div>
          <div className="mt-1.5 flex justify-between border-t border-line pt-1.5 text-sm">
            <span className="font-semibold text-ink">You receive</span>
            <strong className="text-accent">
              {formatMinorCurrency(exampleQuote.netInt, currency)}
            </strong>
          </div>
          <p className="mt-2 text-[11px] text-mute">
            Price changes never affect past purchases.
          </p>
        </div>
      </section>

      {error && (
        <div
          role="alert"
          className="rounded-xl bg-danger-soft px-4 py-3 text-xs font-medium text-danger"
        >
          {error}
        </div>
      )}

      <div className="flex flex-wrap gap-2 pt-1">
        <button type="submit" disabled={submitting} className="btn-primary">
          {submitting ? "Creating…" : "Create event"}
        </button>
        <Link href="/dashboard/events" className="btn-ghost">
          Cancel
        </Link>
      </div>
    </form>
  );
}
