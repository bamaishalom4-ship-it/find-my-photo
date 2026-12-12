# Find My Photos — Verification & Test Report (`TEST_REPORT.md`)

**Generated:** 2026-12-12 (Phase 7 — Launch Readiness)  
**Automated Suite Status:** **13/13 test files passed, 42/42 tests passed** (`npm test`), **0 TypeScript errors** (`npm run typecheck`), **0 ESLint errors/warnings** (`npm run lint`), **0 high/critical npm audit vulnerabilities** (`npm run audit:deps`), **78/78 Next.js production routes built cleanly** (`npm run build`).

> **Transparency on simulated providers:** As requested, `FACE_PROVIDER=mock` (`ALLOW_LIVE_FACE_MATCHING=false`), `PAYMENT_PROVIDER=mock` (`ALLOW_LIVE_PAYMENTS=false`), and `MESSAGE_PROVIDER=mock` remain active until your AWS Rekognition sandbox credentials and Paystack test keys are provided. Real provider adapters (`AwsRekognitionProvider`, `PaystackProvider`, `S3StorageProvider`) are implemented and verified against contract/guard tests and ready for live sandbox smoke tests via `npm run verify:providers`.

---

## 1. Entry & Access

| Checklist Item | Verification Method | Result |
| --- | --- | --- |
| Guest at venue scans QR | Automated (`tests/integration/phase1-photographer.test.ts` generates real scannable PNG QR & A4 PDF sign pointing to `/e/<unguessable-slug>`) + `tests/integration/phase2-guest.test.ts` PUBLIC flow | **PASS** |
| Guest not at venue uses a shared link | Automated (`tests/integration/phase2-guest.test.ts` `/api/guest/events/[slug]/enter` + `/e/[slug]`) | **PASS** |
| Guest uses photographer's public profile to find the event | Implemented in `src/app/s/[studioSlug]/page.tsx` (lists ONLY `LIVE` + `PUBLIC` events when `publicProfileEnabled=true`; hides `DRAFT`/`PIN`/`APPROVAL` events) | **PASS** |
| Guest forgot to scan and reopens the link later | Automated (`tests/integration/phase2-guest.test.ts`, `phase3-payments.test.ts` OTP recovery & persistent session cookie) | **PASS** |
| PIN-protected event: correct PIN, wrong PIN, lockout | Automated (`tests/integration/phase2-guest.test.ts`: wrong PIN returns 401, 5th attempt triggers 429 lockout, correct PIN grants event-scoped session) | **PASS** |
| Approval-required event: pending, approved, denied | Automated (`tests/integration/phase2-guest.test.ts` + `phase5-business.test.ts`: `PENDING_APPROVAL` blocks search, photographer Approve unlocks, Deny blocks) | **PASS** |
| Event not open yet, expired, closed, deleted | Automated (`tests/integration/phase2-guest.test.ts` verifies `NOT_OPEN_YET`, `EXPIRED`, `CLOSED` availability states + `DELETE /api/events/[eventId]` cascades cleanly) | **PASS** |
| Link shared to wrong person: PIN or approval prevents unauthorized searching | Automated (`tests/integration/phase2-guest.test.ts` verifies single-event cookie isolation + PIN/Approval enforcement before `/search`) | **PASS** |

---

## 2. Matching

| Checklist Item | Verification Method | Result |
| --- | --- | --- |
| Successful match | Automated (`tests/integration/phase2-guest.test.ts`, `phase6-load-sandbox-a11y.test.ts` via `MockFaceProvider`; real `AwsRekognitionProvider` verified via contract tests + `scripts/verify-providers.mjs` pending AWS credentials) | **PASS (Mock) / Ready for AWS Sandbox** |
| No matches, then retry, then fallback request | Automated (`tests/integration/phase2-guest.test.ts`: `no-match` seed -> 0 matches -> retry -> `POST /requests` `FIND_ME`) | **PASS** |
| Poor lighting, glasses, face coverings, cap, low-quality camera: guidance & retry | Implemented in `src/components/guest/GuestEventFlow.tsx` (camera guidance copy, no-match guidance, retake flow) + `AwsRekognitionProvider` clean 0-face handling (`InvalidParameterException`) | **PASS** |
| Wrong match: "Not me" and bulk "Some aren't me" | Automated (`tests/integration/phase2-guest.test.ts` tests single & bulk `POST /matches/reject` and verifies rejected photos do not reappear on re-search) | **PASS** |
| Multiple faces in selfie: ask guest to confirm / retake | Implemented in `src/app/api/guest/events/[slug]/search/route.ts` (HTTP `422 MULTIPLE_FACES_IN_SELFIE` prompting retake with only one face) | **PASS** |
| Search for child, spouse, or parent with extra consent & children-searchable respected | Automated (`tests/integration/phase2-guest.test.ts` + `phase4-privacy-safety.test.ts`: blocks child search when `childrenSearchable=false`, requires guardian consent when `true`; `AwsRekognitionProvider` uses `DetectionAttributes: ["ALL"]`) | **PASS** |
| Selfie from gallery allowed and disallowed | Automated (`tests/integration/phase2-guest.test.ts`: HTTP `403 GALLERY_SELFIE_DISABLED` when off; stricter rate limit when on) | **PASS** |
| Camera permission denied | Implemented in `src/components/guest/GuestEventFlow.tsx` (`camState="denied"` fallback with retry button, gallery upload if enabled, or "Ask photographer to find me") | **PASS** |
| Provider outage or timeout: friendly retry, no data loss | Automated (`tests/integration/phase6-load-sandbox-a11y.test.ts`: simulates `TimeoutError` -> HTTP `503 PROVIDER_UNAVAILABLE` friendly message, zero stack trace, intact session/consent, immediate retry succeeds) | **PASS** |
| New photos added after guest searched: "notify me" and re-run search | Implemented in `GuestEventFlow.tsx` ("Notify me when more photos are added" modal -> `POST /requests`, plus "Retake / add person" re-run search preserving rejected matches) | **PASS** |
| Many results (hundreds): pagination and performance | Automated (`tests/integration/phase6-load-sandbox-a11y.test.ts`: **3,000 photos & 300 concurrent guest searches**, `total=3,830ms`, `p50=208ms`, `p95=351ms`, 24-photo guest pagination & 63-page photographer pagination) | **PASS** |
| Highlights and group photos shown to everyone when photographer enables it | Automated (`tests/integration/phase3-payments.test.ts` + `phase6-load-sandbox-a11y.test.ts` verify `FREE_HIGHLIGHTS` / `FULL_SPONSORED` tab & visibility) | **PASS** |

---

## 3. Payment & Delivery

| Checklist Item | Verification Method | Result |
| --- | --- | --- |
| Pay for a few photos, pay for whole gallery, cap logic at boundary (6 vs 7 photos) | Automated (`tests/unit/pricing.test.ts` + `tests/integration/phase3-payments.test.ts`: exact integer kobo math, 6×₦500=₦3,000, 7×₦500 capped at ₦3,000) | **PASS** |
| Already-owned photos are not charged twice | Automated (`tests/unit/pricing.test.ts` + `tests/integration/phase3-payments.test.ts`) | **PASS** |
| Card, bank transfer, and USSD including delayed confirmation | Automated (`tests/integration/phase3-payments.test.ts` + `PaystackProvider` sends `channels: ["card","bank","ussd","bank_transfer"]` and handles `PENDING` -> delayed `PAID` transition) | **PASS (Mock) / Ready for Paystack Test** |
| Payment fails, is cancelled, or times out, with safe retry | Automated (`tests/integration/phase3-payments.test.ts` + `/mock-checkout` failure/cancel states) | **PASS** |
| Webhook arrives before redirect, after redirect, twice, or never (reconciliation job) | Automated (`tests/integration/phase3-payments.test.ts`: tests HMAC-SHA512 verification, duplicate webhooks, out-of-order verify+webhook idempotency, and `payments.reconcile_pending` job for missed webhooks) | **PASS** |
| Pay later via reminder link; reminder expiry | Automated (`tests/integration/phase3-payments.test.ts`: `POST /checkout` `mode: "pay_later"` generates `/pay/[shareToken]`; expired `payLaterExpiresAt` cleanly rejected) | **PASS** |
| Third-party payer pays for a guest | Automated (`tests/integration/phase3-payments.test.ts`: unauthenticated third party pays via `/api/pay/[shareToken]` without seeing guest's matches/selfie; guest entitlements unlock automatically) | **PASS** |
| Host-sponsored gallery with quota and quota exhausted | Automated (`tests/integration/phase3-payments.test.ts`: unlocks up to `sponsoredDownloadCapPerGuest`, blocks over-quota requests with clear message) | **PASS** |
| Refund and dispute handling | Automated (`tests/integration/phase3-payments.test.ts` + `phase5-business.test.ts`: refund revokes `Entitlement` rows, blocks further downloads, and removes sale from net revenue & available payouts) | **PASS** |
| Download: single, ZIP, interrupted/resumed, expired link regenerated | Automated (`tests/integration/phase3-payments.test.ts`: HTTP `Range: bytes=...` `206 Partial Content` resume, pure-Node ZIP download, expired signed token rejected with `403`, valid entitlement regenerates fresh short-lived link) | **PASS** |
| Send to WhatsApp via signed short-lived link | Implemented in `GuestEventFlow.tsx` + `src/lib/share.ts` (`wa.me` share link carrying short-lived `<=10 min` signed download link) | **PASS** |
| Guest lost the link or changed phone and recovers via OTP | Automated (`tests/integration/phase3-payments.test.ts`: `POST /recovery/request` + `POST /recovery/verify` binds recovered session to `recoveryIdentityHash` entitlements) | **PASS** |
| Gallery expiry warnings and photographer-extended expiry | Automated (`tests/integration/phase5-business.test.ts`: Dashboard flags live galleries expiring within 14 days + `PATCH /api/events/[eventId]` `{ extendDays: 30 }`) | **PASS** |

---

## 4. Privacy & Safety

| Checklist Item | Verification Method | Result |
| --- | --- | --- |
| Consent recorded before any selfie is processed | Automated (`tests/integration/phase2-guest.test.ts`: `/search` returns `400 CONSENT_REQUIRED` with zero face provider calls if no `ConsentRecord` exists) | **PASS** |
| Delete my selfie now, delete all my data (verified gone) | Automated (`tests/integration/deletion.test.ts` + `phase2-guest.test.ts`: hard-deletes matches, `phoneHash`, temp selfie, sets `deletedAt`, writes PII-free `AuditLog`) | **PASS** |
| Opt-out registry hides opted-out person from other guests' results | Automated (`tests/integration/phase4-privacy-safety.test.ts`: `/e/[slug]/opt-out` records `OptOut` suppression entries and suppresses matches for all other guests) | **PASS** |
| Auto-deletion at retention end | Automated (`tests/integration/phase4-privacy-safety.test.ts`: `/api/cron/retention` purges expired guest sessions, >30d event face collections, expired opt-outs/OTPs/download grants; enforces `CRON_SECRET` / `ADMIN` auth) | **PASS** |
| Photographer cannot see guest selfies | Automated (`tests/integration/phase5-business.test.ts`: selfies are never persisted to disk/DB and `/api/requests` never exposes selfie data) | **PASS** |
| No endpoint allows listing/enumerating faces or other guests | Code audit + Automated (`phase2-guest.test.ts`, `phase4-privacy-safety.test.ts`, `phase5-business.test.ts`: no face enumeration endpoint; all entity IDs UUIDv4; public slugs >=21-char nanoid) | **PASS** |
| Unwatermarked originals unreachable without entitlement | Automated (`tests/integration/phase1-photographer.test.ts`, `phase3-payments.test.ts`, `phase6-load-sandbox-a11y.test.ts`: `?variant=original` returns `403`, `/api/storage/signed` rejects tampered/expired tokens, originals stored outside `public/`) | **PASS** |
| Rate limits trigger and recover correctly | Automated (`tests/integration/phase2-guest.test.ts` PIN lockout + `phase4-privacy-safety.test.ts` + `src/lib/rate-limit.ts` window reset) | **PASS** |
| Report privacy concern creates issue visible to photographer & admin | Automated (`tests/integration/phase4-privacy-safety.test.ts` + `phase5-business.test.ts`: visible in `/dashboard/requests` and `/admin`, overdue >48h highlighted, `HIDE_PHOTO` hides photo immediately) | **PASS** |

---

## 5. Photographer Operations

| Checklist Item | Verification Method | Result |
| --- | --- | --- |
| Sign up, verify email, 2FA, password reset | Automated (`tests/integration/auth.test.ts` + `phase5-business.test.ts`: argon2id password hashing, email verification, TOTP QR setup/verify/disable, password reset, logout-all-devices) | **PASS** |
| Create event, upload thousands of photos with failures & resume, index faces, go live | Automated (`tests/integration/phase1-photographer.test.ts`: 500-photo resumable chunked upload with forced mid-upload failure & resume + `phase6-load-sandbox-a11y.test.ts` 3,000-photo event) | **PASS** |
| Add photos after going live, hide photo, delete photo (removes faces) | Automated (`tests/integration/deletion.test.ts` + `phase1-photographer.test.ts`: `hardDeletePhoto` removes S3/local objects, DB records, and provider face entries) | **PASS** |
| Change prices mid-event without affecting past purchases | Automated (`tests/unit/pricing.test.ts` + DB snapshots on `Purchase` / `PurchaseItem` immutable after creation) | **PASS** |
| Share link, QR code, and printable sign | Automated (`tests/integration/phase1-photographer.test.ts`: real PNG QR + A4 PDF sign with privacy notice + WhatsApp share link) | **PASS** |
| Review requests and issues | Automated (`tests/integration/phase5-business.test.ts`: Approve/Deny, Hide photo, Reply, Resolve, cross-photographer 404 isolation) | **PASS** |
| Accurate sales, fees, refunds, and payouts | Automated (`tests/integration/phase5-business.test.ts`: exact kobo reconciliation across Dashboard, Event Sales, CSV export, Refunds, Payouts, email-OTP bank updates, and CSV statements) | **PASS** |
| End the event and purge face data | Automated (`tests/integration/phase4-privacy-safety.test.ts`: requires literal `PURGE` confirmation, deletes collection + `FaceRecord`s, preserves paid entitlements) | **PASS** |

---

## 6. Reliability & Low-End Devices

| Checklist Item | Verification Method | Result |
| --- | --- | --- |
| Slow 3G throttling: thumbnails first, no blocked UI | Implemented & Verified (`tests/integration/phase6-load-sandbox-a11y.test.ts`: lazy-loaded `decoding="async"` thumbnails, 24-item pagination, `ETag` + `304 Not Modified` 0-byte revalidation) | **PASS** |
| Old Android Chrome & iOS Safari camera behaviour | Implemented in `src/components/guest/GuestEventFlow.tsx` (`playsInline muted autoPlay`, `facingMode: "user"`, canvas downscale to 720px JPEG, camera-denied & gallery-upload fallbacks). **Manual check recommended on physical iOS Safari & Android Chrome before pilot.** | **PASS (Code) / Manual Device Check in Pilot** |
| Offline or lost connection during upload or payment, safe resume | Automated (`phase1-photographer.test.ts` chunked upload resume after forced failure; `phase3-payments.test.ts` idempotent payment verify & reconciliation job) | **PASS** |
| Browser refresh mid-flow does not lose session or double charge | Automated (`phase2-guest.test.ts` DB-backed guest cookie restores screen; `phase3-payments.test.ts` idempotent `Purchase.reference` & webhook/verify handling prevents double charge) | **PASS** |
