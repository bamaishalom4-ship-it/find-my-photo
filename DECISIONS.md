# Architecture & Product Decisions (`DECISIONS.md`)

This document records architectural choices, safe defaults for ambiguous requirements, and tracking for all **Open Decisions** defined in the product brief.

---

## 1. Confirmed Stack & Local-First Adjustments

| Layer | Choice | Notes / Reason |
| --- | --- | --- |
| Framework | Next.js 16 (App Router), React 19, TypeScript (strict), Tailwind CSS 3.4 | Matches recommended stack (Next.js 16.5.1 + patched dependencies for 0 high/critical npm audit advisories). |
| Database | PostgreSQL 16 + Prisma 6 | Matches recommended stack. For one-command local development and CI without requiring Docker/system Postgres, `embedded-postgres` runs real PostgreSQL 16 locally (`USE_EMBEDDED_POSTGRES=true`), while `docker-compose.yml` is provided for Docker workflows and managed Postgres is used in staging/prod. |
| Object Storage | `StorageProvider` interface: `S3StorageProvider` (AWS S3 / Cloudflare R2 private bucket) + `LocalStorageProvider` (private `.data/storage` dir) | Originals are never stored under `public/`. Signed URLs expire in `<= 600s` (10 minutes). |
| Face Matching | `FaceProvider` interface: `AwsRekognitionProvider` + `MockFaceProvider` (default in dev/test) | Strictly one collection per event (`fmp_event_<eventId>`). Live matching requires both `FACE_PROVIDER=aws_rekognition` and `ALLOW_LIVE_FACE_MATCHING=true`. |
| Image Processing | `sharp` | Validates magic bytes (rejects SVG/executables), re-encodes uploads, strips EXIF/GPS on guest previews & thumbnails, and burns server-side watermarks onto previews. |
| Background Jobs | `JobQueue` interface: `BullMqJobQueue` (BullMQ + Redis) + `InMemoryJobQueue` (default when `QUEUE_PROVIDER=memory`) | Ensures async out-of-request processing in all environments while allowing one-command local execution without Redis installed. |
| Payments | `PaymentProvider` interface: `PaystackProvider` + `MockPaymentProvider` (default in dev/test) | `PaystackProvider` blocks `sk_live_*` keys unless `ALLOW_LIVE_PAYMENTS=true`. All amounts stored as integers in smallest currency unit (kobo for NGN). |
| Messaging / OTP | `MessageProvider` interface: `ConsoleMockMessageProvider` (dev/test) | Redacted structured logs and in-memory test outbox; ready for Termii/Twilio/WhatsApp Cloud API once decided. |
| Photographer Auth | Custom vetted crypto auth using Node 24 native `crypto.argon2` (`argon2id`), DB-backed opaque sessions (`httpOnly`, `Secure` in prod, `SameSite=Lax`), email verification, password reset, and optional RFC 6238 TOTP 2FA (AES-256-GCM encrypted secret) | Avoids native C++ build failures on Windows while delivering `argon2id` + instant session revocation ("log out of all devices"). |
| Internationalization | Typed dictionary in `src/i18n/en.ts` + `t()` helper | All user-facing strings centralized so Yoruba (`yo`), Hausa (`ha`), Igbo (`ig`), and Nigerian Pidgin (`pcm`) can be added cleanly. |
| Observability | Structured JSON logger (`src/lib/logger.ts`) with recursive PII/secret redaction, pluggable error tracking hook, `/api/health` endpoint | Never logs secrets, tokens, selfies, face IDs, phone numbers, or emails in plain text. |

---

## 2. Money & Currency Representation

- **Smallest currency unit (integer only):** For `NGN`, all amounts are stored in **kobo** (`1 NGN = 100 kobo`), matching Paystack's API natively and preventing floating-point rounding bugs.
  - Default price per photo: `50000` kobo (`₦500`).
  - Default full-gallery cap: `300000` kobo (`₦3,000`).
  - Default processing fee (paid by guest): `5000` kobo (`₦50`).
  - Default platform fee: `10%` of the post-cap photo subtotal, rounded to nearest kobo integer.
- **Immutability of historical purchases:** Pricing fields (`pricePerPhoto`, `galleryCap`, `platformFeePct`, `processingFee`) are snapshotted onto each `Purchase` and `PurchaseItem` at creation time so mid-event price edits never alter past orders.

---

## 3. Safe Defaults for Ambiguous Items

1. **Email verification before login:** Newly signed-up photographers can sign in to view a verification prompt or verify immediately via token; sensitive actions (creating live events, payouts) require `emailVerifiedAt != null`. In Phase 0, `/api/auth/signup` generates a single-use SHA-256-hashed verification token expiring in 24 hours.
2. **Session hashing:** Both photographer sessions and guest sessions store only the SHA-256 hash of the random 32-byte cookie token in PostgreSQL, so a database snapshot cannot be replayed to hijack sessions.
3. **CSRF protection:** State-changing API routes (`POST`, `PUT`, `PATCH`, `DELETE`) verify same-origin `Origin`/`Referer` headers against `APP_URL` and validate an HMAC-bound CSRF cookie/header token for browser-originated requests (exempting signed server-to-server webhooks such as Paystack webhooks, which verify HMAC signatures instead).
4. **Refund access rule:** Default behaviour on `REFUNDED` purchases is to revoke associated `Entitlement` rows (`revokedAt = now()`) and write a non-PII `AuditLog` entry.
5. **Unguessable identifiers:** All entity IDs use UUIDv4 (`@default(uuid())`) and public event slugs use 21-character cryptographic `nanoid` tokens—never sequential integers.

---

## 4. Open Decisions (Implemented Behind Config/Interfaces — Pending Your Confirmation)

| # | Open Decision | Current Config / Interface | Safe Default Used |
| --- | --- | --- | --- |
| 1 | **Face recognition vendor & data residency** (AWS Rekognition vs self-hosted) | `FACE_PROVIDER` (`mock` \| `aws_rekognition`) + `FaceProvider` interface + `AWS_REKOGNITION_REGION` | `mock` in dev/test; `AwsRekognitionProvider` defaults to `eu-west-1` and stays disabled unless `ALLOW_LIVE_FACE_MATCHING=true`. |
| 2 | **Photographer payout mechanism & KYC** (Paystack transfers/subaccounts vs manual weekly payout) | `PAYOUT_PROVIDER_MODE` (`manual_weekly` \| `paystack_subaccount` \| `paystack_transfer`) | `manual_weekly` (records verified bank details encrypted at rest and calculates periodic payout ledgers without executing live transfers). |
| 3 | **Final pricing & platform fee** | `DEFAULT_PRICE_PER_PHOTO_MINOR`, `DEFAULT_GALLERY_CAP_MINOR`, `DEFAULT_PLATFORM_FEE_PCT`, `DEFAULT_PROCESSING_FEE_MINOR` + per-event overrides | `₦500`/photo, `₦3,000` cap, `10%` platform fee, `₦50` processing fee. |
| 4 | **SMS/WhatsApp provider for OTP & reminders** | `MESSAGE_PROVIDER` (`mock` \| `termii` \| `twilio` \| `whatsapp_cloud`) + `MessageProvider` interface | `mock` (console redacted log + in-memory test outbox + standard `wa.me` share links). |
| 5 | **Children's faces searchable by default** | `DEFAULT_CHILDREN_SEARCHABLE` + per-event `Event.childrenSearchable` boolean | `false` (OFF by default). When turned on per event, requires explicit parent/guardian consent line. Age estimation limits are documented explicitly in the UI, `SECURITY_NOTES.md`, and `docs/LEGAL_PRIVACY_AND_TERMS_DRAFT.md`. |

---

## 5. Phase 7 Launch Readiness Artifacts

- Threat model & residual risks: [`SECURITY_NOTES.md`](SECURITY_NOTES.md)
- Complete scenario test report: [`TEST_REPORT.md`](TEST_REPORT.md)
- Backup & restore plan: [`docs/BACKUP_AND_RESTORE.md`](docs/BACKUP_AND_RESTORE.md)
- Monitoring & alerts guide: [`docs/MONITORING_AND_ALERTS.md`](docs/MONITORING_AND_ALERTS.md)
- Incident playbooks & production cutover checklist: [`docs/OPERATIONS_RUNBOOK.md`](docs/OPERATIONS_RUNBOOK.md)
- Legal privacy & terms drafts (for lawyer review): [`docs/LEGAL_PRIVACY_AND_TERMS_DRAFT.md`](docs/LEGAL_PRIVACY_AND_TERMS_DRAFT.md)
- 1-photographer pilot plan: [`docs/PILOT_PLAN.md`](docs/PILOT_PLAN.md)
