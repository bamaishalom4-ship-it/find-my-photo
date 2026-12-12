# Find My Photos

Production-grade event photo delivery and sales web application for event photographers (Nigeria & African markets, NGN default, Paystack + WhatsApp-first sharing).

> **Status:** **Phases 0–7 complete (Launch Readiness).** All automated checks pass (42/42 tests, 0 TypeScript/ESLint errors, 0 high/critical npm audit advisories, 78 routes built). External providers currently default to safe mock/sandbox modes (`FACE_PROVIDER=mock`, `PAYMENT_PROVIDER=mock`, `MESSAGE_PROVIDER=mock`) until live credentials and production cutover are explicitly approved.

---

## Quick Start (One Command)

Prerequisites: **Node.js 24+** (`npm` included). No external PostgreSQL or Redis installation is required for local development.

```bash
npm install
npm run dev
```

On Windows PowerShell where script execution policies restrict `npm.ps1`, use `npm.cmd`:

```powershell
npm.cmd install
npm.cmd run dev
```

`npm run dev` automatically:
1. Creates `.env` from `.env.example` if missing.
2. Starts a local embedded PostgreSQL 16 database on `127.0.0.1:5439`.
3. Generates Prisma Client and applies SQL migrations (`prisma migrate deploy`).
4. Seeds the database with the `beta_free` plan, demo studio (`Lumen Studio`), and a demo event with 6 generated placeholder JPEG photos (private originals + EXIF-stripped watermarked previews & thumbnails).
5. Launches Next.js at `http://localhost:3000`.

### Demo Seed Account (Development Only)
- Email: `demo@lumenstudio.example`
- Password: `DemoPassword123!`

### Using Docker Instead of Embedded PostgreSQL (Optional)

```bash
docker compose up -d
# Set USE_EMBEDDED_POSTGRES="false" and DATABASE_URL to port 5432 in .env
npm run db:migrate
npm run db:seed
npm run dev:next
```

---

## Running Tests, Verification & Quality Checks

```bash
npm test                                                       # Starts isolated test Postgres, runs migrations + all 42 unit/integration/load tests
npm run test:unit                                              # Fast unit tests only
npm run typecheck                                              # Strict TypeScript check
npm run lint                                                   # ESLint
npm run build                                                  # Production build (prisma generate + next build --webpack)
npm run audit:deps                                             # Dependency audit (high/critical)
npm run verify:providers                                       # Sandbox provider smoke check
node scripts/verify-providers.mjs --consenting-faces ./faces   # End-to-end AWS Rekognition sandbox smoke test with consenting faces
```

---

## Environment Variables & Safety Switches

See [`.env.example`](.env.example) for the complete documented list. Key rules:
- Secrets are read strictly from environment variables (never hardcoded or committed).
- `SIGNED_URL_TTL_SECONDS` is hard-capped at `600` (10 minutes).
- `PAYSTACK_SECRET_KEY` values starting with `sk_live_` are blocked unless `ALLOW_LIVE_PAYMENTS="true"`.
- `FACE_PROVIDER="aws_rekognition"` is blocked unless `ALLOW_LIVE_FACE_MATCHING="true"`.
- `CRON_SECRET` protects `POST /api/cron/retention`.

---

## Provider Switching & What Is Still Simulated

All third-party integrations sit behind typed interfaces in `src/providers/`:

| Capability | Env Variable | Implementations | Current Default |
| --- | --- | --- | --- |
| Face matching | `FACE_PROVIDER` | `mock`, `aws_rekognition` (requires `ALLOW_LIVE_FACE_MATCHING=true`) | **Simulated (`mock`)** — ready for AWS Rekognition sandbox credentials |
| Payments | `PAYMENT_PROVIDER` | `mock`, `paystack` (requires `ALLOW_LIVE_PAYMENTS=true` for `sk_live_*`) | **Simulated (`mock`)** — ready for Paystack test/live keys |
| Object storage | `STORAGE_PROVIDER` | `local` (private `.data/storage`), `s3` (AWS S3 / Cloudflare R2 private bucket) | `local` in dev; `s3` adapter ready |
| Background jobs | `QUEUE_PROVIDER` | `memory`, `bullmq` (requires `REDIS_URL`) | `memory` in dev; `bullmq` ready for worker deployment |
| Messaging / OTP | `MESSAGE_PROVIDER` | `mock` (in-memory outbox + redacted logs + `wa.me` share links) | **Simulated (`mock`)** — SMS/WhatsApp provider behind Open Decision #4 |

---

## Documentation Index

- [`TEST_REPORT.md`](TEST_REPORT.md) — Full scenario coverage checklist & verification results (42/42 automated tests + 3,000-photo/300-guest load benchmark)
- [`SECURITY_NOTES.md`](SECURITY_NOTES.md) — Threat model, security controls, and known residual risks
- [`DECISIONS.md`](DECISIONS.md) — Architecture choices, safe defaults, and Open Decisions
- [`docs/BACKUP_AND_RESTORE.md`](docs/BACKUP_AND_RESTORE.md) — Neon PITR, S3 versioning, RPO/RTO, and restore drills
- [`docs/MONITORING_AND_ALERTS.md`](docs/MONITORING_AND_ALERTS.md) — Health signals, alert rules, and operational SQL checks
- [`docs/OPERATIONS_RUNBOOK.md`](docs/OPERATIONS_RUNBOOK.md) — Incident playbooks & production cutover checklist
- [`docs/LEGAL_PRIVACY_AND_TERMS_DRAFT.md`](docs/LEGAL_PRIVACY_AND_TERMS_DRAFT.md) — NDPA-aware Privacy Policy, DPA, Venue QR Notice & Terms drafts for lawyer review
- [`docs/PILOT_PLAN.md`](docs/PILOT_PLAN.md) — 1-photographer real-world pilot plan & go/no-go gate
