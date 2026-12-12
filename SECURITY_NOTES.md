# Security Notes & Threat Model (`SECURITY_NOTES.md`)

**Last updated:** 2026-12-12 (Phase 7 — Launch Readiness)

This document summarizes the threat model for **Find My Photos**, the implemented controls protecting biometric, financial, and photo assets, and the known residual risks to track before scaling past the 1-photographer pilot.

---

## 1. High-Value Assets

1. **Guest biometric data:** Transient selfie images and per-event face embeddings (`FaceRecord` + provider face collections).
2. **Unwatermarked original photos:** High-resolution photographer originals (monetized intellectual property and guest privacy).
3. **Money & payout integrity:** Purchase amounts, cap calculations, webhook settlement status, entitlements, and photographer bank account details.
4. **Account & session credentials:** Photographer passwords, TOTP secrets, session tokens, guest session cookies, event PINs.
5. **Personal data (PII):** Photographer emails, masked guest contact labels, guest phone hashes, and privacy concern reports.

---

## 2. Threat Model & Implemented Mitigations

| Threat / Attack Vector | Mitigation Implemented | Verification |
| --- | --- | --- |
| **Stalker uploads a stranger's photo to find them across events** | 1) Strictly **one face collection per event** (`fmp_event_<eventId>`) — cross-event search is architecturally impossible. 2) Gallery selfie upload is **OFF by default** (`allowGallerySelfie=false`) with stricter rate limits when enabled. 3) Optional event PIN / host approval gates. 4) Public per-event opt-out registry (`/e/[slug]/opt-out`). | `phase2-guest.test.ts`, `phase4-privacy-safety.test.ts` |
| **Unpaid guest fetches original unwatermarked photos via direct URL or URL tampering** | Originals are stored outside `public/` (private local dir or private S3/R2 bucket). Preview endpoints strictly reject any `variant` other than `thumb`/`preview` (`403`). Originals are delivered ONLY after verifying an active, non-revoked `Entitlement`, using HMAC-signed short-lived URLs (`<= 600s` hard cap) with single-use/bounded `DownloadGrant` limits (`maxUses`). | `phase1-photographer.test.ts`, `phase3-payments.test.ts` |
| **Cross-photographer IDOR (Photographer A accesses Photographer B's events, photos, requests, sales, or payout statements)** | Every photographer API calls `requireOwnedEvent(session.userId, eventId)` or filters strictly by `ownerId: session.userId`, returning `404` to non-owners and `401` to unauthenticated callers. All IDs are UUIDv4 (no sequential IDs). | `auth.test.ts`, `phase1-photographer.test.ts`, `phase5-business.test.ts` |
| **Cross-event guest session replay** | `fmp_guest_session` cookie stores an opaque random token hashed (SHA-256) in PostgreSQL and bound to a single `eventId`; `requireAuthorizedGuestSession` rejects sessions from any other event. | `phase2-guest.test.ts` |
| **Forged or replayed Paystack webhook / client price tampering** | Prices, caps, and fees are calculated strictly server-side in integer kobo (`src/lib/pricing.ts`). Webhooks require valid **HMAC-SHA512** signature (`timingSafeEqual`) AND server-side verification with `PaymentProvider.verifyTransaction()`. Entitlement creation is idempotent inside a DB transaction. | `pricing.test.ts`, `phase3-payments.test.ts` |
| **Account takeover & payout bank-account hijacking** | Passwords hashed with **argon2id** (`m=65536, t=3, p=1`), optional **TOTP 2FA** (AES-256-GCM encrypted secret), DB-backed hashed sessions with "Log out of all devices", and **mandatory 6-digit email OTP** (`argon2id`-hashed, 15m TTL, single-use, rate-limited) + security email alert required to change payout bank details. Bank details encrypted at rest via AES-256-GCM (`ENCRYPTION_KEY`). | `auth.test.ts`, `phase5-business.test.ts` |
| **CSRF / Clickjacking / XSS / MIME sniffing** | `src/proxy.ts` enforces `CSP`, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy`, `Permissions-Policy`, and `HSTS` in production. All state-changing APIs verify `Origin`/`Referer` + signed HMAC double-submit CSRF token (`assertCsrfProtection`), except HMAC-signed server webhooks. | `auth.test.ts`, `phase4-privacy-safety.test.ts` |
| **Malicious image upload (SVG XSS, polyglot, EXIF GPS leak)** | Magic-byte inspection rejects non-JPEG/PNG/WebP/HEIC files (`detectAllowedImageMagic`). `sharp` re-encodes every image and strips all EXIF/GPS metadata from guest thumbnails & previews. | `image.test.ts` |
| **CSV Formula Injection on sales / payout exports** | `escapeCsvCell` prefixes any value starting with `=`, `+`, `-`, `@`, `\t`, or `\r` with `'`. | `phase5-business.test.ts` |
| **Biometric / PII leakage in logs or audit trail** | Structured JSON logger (`src/lib/logger.ts`) recursively redacts sensitive keys (`password`, `token`, `secret`, `selfie`, `email`, `phone`, `faceId`, etc.). `AuditLog` uses opaque actor IDs (`user:<uuid>`, `guest:<uuid>`, `system:retention`) and non-PII metadata. | `logger.test.ts`, `deletion.test.ts`, `phase4-privacy-safety.test.ts` |
| **Accidental live charges or live biometric calls in dev/staging** | Hard safety switches: `PaystackProvider` rejects `sk_live_*` unless `ALLOW_LIVE_PAYMENTS=true`; `AwsRekognitionProvider` refuses all calls unless `ALLOW_LIVE_FACE_MATCHING=true`. | `providers.test.ts`, `phase6-load-sandbox-a11y.test.ts` |

---

## 3. Known Residual Risks & Pre-Scale Mitigations

1. **In-memory rate limiter across multi-instance serverless deployments (`Medium` at scale, `Low` for 1-photographer pilot):**
   - `src/lib/rate-limit.ts` currently uses an in-memory `Map`, which resets on cold starts and does not synchronize across parallel Vercel serverless instances.
   - **Mitigation before public scale:** Back `checkRateLimit` with Upstash Redis (available via Vercel Marketplace) or Vercel WAF rate-limiting rules on `/api/auth/*`, `/api/guest/events/*/enter`, `/api/guest/events/*/search`, and `/api/payouts/method/*`.
2. **In-memory background job queue (`Medium` on serverless):**
   - When `QUEUE_PROVIDER=memory`, jobs run in-process. On Vercel Serverless Functions, long-running background jobs can be cut off after the response returns.
   - **Mitigation before high-volume production:** Switch to `QUEUE_PROVIDER=bullmq` with a dedicated worker / Redis, or Vercel Queues / Workflows for photo processing & reconciliation jobs.
3. **Screenshots of watermarked previews (`Accepted Low Risk`):**
   - Guests can screenshot watermarked previews on their phone. Server-side diagonal studio watermarks + reduced preview resolution make screenshots unsuitable for printing while preserving browsing UX.
4. **Approximate child age estimation (`Documented Limitation`):**
   - Automated age estimation (AWS Rekognition `AgeRange`) is inherently approximate and cannot guarantee 100% accuracy for minors.
   - **Mitigation:** `childrenSearchable` defaults to `false`, guardian consent is explicitly required when enabled, venue QR signs disclose biometric use, and instant per-event opt-out + photographer "Hide photo" controls are prominent.
5. **External credentials not yet live-tested (`Pending User Credentials`):**
   - Live AWS Rekognition and Paystack sandbox tests have not been executed against external APIs yet because credentials are pending. Run `npm run verify:providers -- --consenting-faces <dir>` in a sandbox environment before the pilot event.
6. **Legal review pending:**
   - The privacy notice, photographer DPA terms, and venue notice in `docs/LEGAL_PRIVACY_AND_TERMS_DRAFT.md` are structured drafts and must be reviewed by a lawyer familiar with the **Nigeria Data Protection Act (NDPA 2023)** before public launch.
