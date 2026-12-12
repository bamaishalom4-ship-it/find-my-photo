"use client";

import { useState } from "react";
import { useToast } from "@/components/photographer/ToastProvider";
import { getCsrfHeaders } from "@/lib/client-csrf";

interface EventShareTabProps {
  eventId: string;
  accessMode: "PUBLIC" | "PIN" | "APPROVAL";
  eventUrl: string;
  initialPin: string | null;
  initialWhatsAppMessage: string;
  initialWhatsAppUrl: string;
}

export function EventShareTab({
  eventId,
  accessMode,
  eventUrl,
  initialPin,
  initialWhatsAppMessage,
  initialWhatsAppUrl,
}: EventShareTabProps) {
  const { showToast } = useToast();
  const [pin, setPin] = useState(initialPin);
  const [whatsappMessage, setWhatsappMessage] = useState(initialWhatsAppMessage);
  const [whatsappUrl, setWhatsappUrl] = useState(initialWhatsAppUrl);
  const [rotatingPin, setRotatingPin] = useState(false);

  async function copyText(text: string, confirmation: string) {
    try {
      await navigator.clipboard.writeText(text);
      showToast(confirmation);
    } catch {
      showToast("Copy failed — select the text manually");
    }
  }

  async function rotatePin() {
    setRotatingPin(true);
    try {
      const res = await fetch(`/api/events/${eventId}/pin`, {
        method: "POST",
        headers: getCsrfHeaders(),
      });
      const data = (await res.json()) as {
        pin?: string;
        whatsappMessage?: string;
        whatsappUrl?: string;
        error?: { message?: string };
      };
      if (!res.ok || !data.pin) {
        showToast(data.error?.message ?? "Could not rotate PIN");
        return;
      }
      setPin(data.pin);
      if (data.whatsappMessage) setWhatsappMessage(data.whatsappMessage);
      if (data.whatsappUrl) setWhatsappUrl(data.whatsappUrl);
      showToast(`New PIN generated: ${data.pin}`);
    } finally {
      setRotatingPin(false);
    }
  }

  const accessNote =
    accessMode === "PUBLIC"
      ? "Anyone with this link can reach the event page. Use PIN or approval mode if you want to control who can search."
      : accessMode === "PIN"
        ? "Anyone with this link can reach the event page. Guests must enter the PIN before they can search."
        : "Anyone with this link can reach the event page. You approve each guest before they can search.";

  return (
    <div className="grid grid-cols-1 gap-4 md:grid-cols-[1fr_240px]">
      <div className="space-y-3">
        <div className="surface-card space-y-4 p-5">
          <div>
            <h3 className="text-base">Event link</h3>
            <div className="mt-2 flex gap-2">
              <input
                type="text"
                readOnly
                value={eventUrl}
                aria-label="Event share link"
                className="field-input flex-1 bg-[#fbf8f2] font-mono text-xs"
              />
              <button
                type="button"
                onClick={() => void copyText(eventUrl, "Link copied")}
                className="btn-primary px-4 py-2 text-xs"
              >
                Copy
              </button>
            </div>
          </div>

          {accessMode === "PIN" && (
            <div>
              <label className="mb-1.5 block text-xs font-semibold">PIN</label>
              <div className="flex gap-2">
                <input
                  type="text"
                  readOnly
                  value={pin ?? "••••"}
                  aria-label="Event access PIN"
                  className="field-input flex-1 bg-[#fbf8f2] font-mono text-sm font-semibold tracking-widest"
                />
                <button
                  type="button"
                  disabled={rotatingPin}
                  onClick={() => void rotatePin()}
                  className="btn-ghost px-4 py-2 text-xs"
                >
                  {rotatingPin ? "Rotating…" : "New PIN"}
                </button>
              </div>
              <p className="mt-1 text-[11px] text-mute">
                Generating a new PIN immediately invalidates the old one.
              </p>
            </div>
          )}

          <div>
            <label className="mb-1.5 block text-xs font-semibold">WhatsApp message</label>
            <div className="whitespace-pre-wrap rounded-2xl border border-[#cfe8bf] bg-[#e7f6dd] p-3.5 text-xs leading-relaxed text-ink">
              {whatsappMessage}
            </div>
            <div className="mt-2.5 flex flex-wrap gap-2">
              <a
                href={whatsappUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="btn-primary px-4 py-2 text-xs"
              >
                Share on WhatsApp
              </a>
              <button
                type="button"
                onClick={() => void copyText(whatsappMessage, "Message copied")}
                className="btn-ghost px-4 py-2 text-xs"
              >
                Copy message
              </button>
            </div>
          </div>
        </div>

        <div className="rounded-xl bg-warn p-3.5 text-xs text-[#5d4710]">{accessNote}</div>
      </div>

      <aside className="surface-card flex flex-col items-center p-5 text-center">
        <h3 className="text-base">QR code</h3>
        <div className="mt-3 overflow-hidden rounded-xl border border-line bg-white p-2">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={`/api/events/${eventId}/qr`}
            alt="Scannable event QR code"
            className="h-44 w-44 object-contain"
          />
        </div>
        <p className="mt-2 text-[11px] text-mute">Scannable live event QR</p>
        <div className="mt-3 flex w-full flex-col gap-2">
          <a
            href={`/api/events/${eventId}/qr?download=1`}
            className="btn-ghost w-full py-2 text-xs"
          >
            Download PNG
          </a>
          <a
            href={`/api/events/${eventId}/sign`}
            target="_blank"
            rel="noopener noreferrer"
            className="btn-primary w-full py-2 text-xs"
          >
            Print sign (PDF)
          </a>
        </div>
      </aside>
    </div>
  );
}
