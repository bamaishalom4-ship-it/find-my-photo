# 1-Photographer Pilot Plan (`docs/PILOT_PLAN.md`)

A low-risk, high-signal pilot plan with **one trusted event photographer** and **one real event (100–300 guests)** before opening Find My Photos to wider studios.

---

## 1. Pilot Goals & Success Criteria

| Metric | Target for Go / No-Go |
| --- | --- |
| Upload & processing reliability | >= 99% of photographer's event photos uploaded, watermarked, and indexed with safe resume on mobile/office Wi-Fi |
| Guest selfie match completion | >= 85% of consenting guests who try a selfie find their photos without support |
| Payment & download delivery | 100% of paid orders unlock downloads immediately (0 stuck orders, 0 unpaid original leaks, exact kobo reconciliation) |
| Privacy compliance | 100% consent-before-search, 0 unresolved privacy reports >24h, clean face-data purge within 30 days |
| Mobile usability (Nigeria networks) | Smooth browsing on mid-range Android Chrome & iOS Safari over 3G/4G |

---

## 2. Pre-Event Checklist (T-7 to T-1 Days)

1. **Credentials & Sandbox Verification (T-7):**
   - Connect AWS Rekognition sandbox (`eu-west-1`) and run `npm run verify:providers -- --consenting-faces <dir>` with 5 consenting team members' photos.
   - Connect Paystack TEST mode, complete a test NGN checkout (card + bank transfer + USSD), verify webhook + refund, then switch to Paystack LIVE keys only after owner sign-off.
   - Confirm private S3 bucket (`STORAGE_PROVIDER=s3`, `Block Public Access = ON`) and retention cron (`/api/cron/retention`).
   - Confirm lawyer sign-off on `docs/LEGAL_PRIVACY_AND_TERMS_DRAFT.md`.
2. **Physical Device Camera Check (T-5):**
   - Test live selfie capture, gallery-disabled behavior, PIN entry, checkout, and HD download on:
     - Older Android Chrome (e.g. Tecno / Infinix / Samsung A-series on 3G throttling)
     - iOS Safari (iPhone with `playsInline` camera permission prompt & deny/retry flow)
3. **Onboard Pilot Photographer (T-3):**
   - Create studio account, verify email, enable **TOTP 2FA**, and register payout bank account (verifying email-OTP flow).
   - Create the pilot event: choose `PIN` or `PUBLIC` mode, set pricing (e.g. `₦500`/photo, `₦3,000` full-gallery cap, optional `Free highlights`), keep `childrenSearchable = false` unless host specifically requests it.
   - Download & print 2–4 copies of the **A4 QR sign PDF** (with privacy notice) for venue tables/entrance, and prepare the WhatsApp share message for the event host.
   - Run a 20-photo dry-run upload on the photographer's laptop to confirm upload speed and gallery highlight/hide controls.

---

## 3. Event Day & Post-Event Execution (T0 to T+30 Days)

- **Event Day / Next Morning (T0–T+1):**
  - Photographer uploads edited gallery (resumable chunked uploader). Operator watches Vercel logs & `/api/health` while thumbnails/watermarks/face indexing finish.
  - Photographer marks 10–20 group highlights, checks 5 sample previews for watermark placement, and switches event from `Draft` -> **`Live`**.
  - Event host shares the WhatsApp link + PIN (if enabled) in the wedding/event WhatsApp group; printed QR signs are live at venue/reception.
- **Active Sales Window (T+1 to T+7):**
  - Operator monitors `/admin` and `/dashboard/requests` daily (immediate response to any privacy concern or "Find me" request).
  - Verify Paystack Dashboard settlement totals match Event **Sales** CSV export and **Payouts** available balance to the exact kobo.
  - Conduct brief 10-minute feedback calls with the photographer and 5 consenting guests (camera clarity, pricing feel, download ease, WhatsApp delivery).
- **First Payout Settlement (T+7):**
  - Reconcile cleared net earnings, issue first weekly payout, and generate downloadable CSV payout statement.
- **Event Wrap-Up & Face Purge (T+30 or Photographer Request):**
  - Photographer runs **"End event and purge face data"** (confirming `PURGE`) or automated retention cron purges face data at Day 30.
  - Verify paid guests can still re-download their unlocked HD photos via OTP recovery while face search is permanently disabled.

---

## 4. Go / No-Go Gate Before Public Launch
Proceed to onboarding additional photographers only when:
- Zero critical/high security or privacy incidents during the pilot.
- Exact 100% kobo reconciliation between Paystack settlements, Event Sales CSV, and Payouts.
- Upstash Redis rate limiting and dedicated background worker queue (`BullMQ` or Vercel Queues) are enabled if moving beyond 1 concurrent large event.
