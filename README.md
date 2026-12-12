# Find My Photos

Production-grade event photo delivery and sales web application for event photographers (Nigeria & African markets, NGN default).

> **Status:** Phase 0 (Foundations) complete. All external providers default to safe mock/sandbox modes. No live payments or live face matching are enabled.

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

## Running Tests & Quality Checks

```bash
npm test            # Starts isolated test Postgres, runs migrations + all Vitest unit & integration suites
npm run test:unit   # Fast unit tests only
npm run typecheck   # Strict TypeScript check
npm run lint        # ESLint
npm run audit:deps  # Dependency audit (high/critical)
```

## Environment Variables

See [`.env.example`](.env.example) for the complete documented list. Key rules:
- Secrets are read strictly from environment variables (never hardcoded or committed).
- `SIGNED_URL_TTL_SECONDS` is hard-capped at `600` (10 minutes).
- `PAYSTACK_SECRET_KEY` values starting with `sk_live_` are blocked unless `ALLOW_LIVE_PAYMENTS="true"`.
- `FACE_PROVIDER="aws_rekognition"` is blocked unless `ALLOW_LIVE_FACE_MATCHING="true"`.

## Provider Switching

All third-party integrations sit behind typed interfaces in `src/providers/`:

| Capability | Env Variable | Implementations |
| --- | --- | --- |
| Face matching | `FACE_PROVIDER` | `mock` (default), `aws_rekognition` (requires `ALLOW_LIVE_FACE_MATCHING=true`) |
| Payments | `PAYMENT_PROVIDER` | `mock` (default), `paystack` (test mode by default) |
| Object storage | `STORAGE_PROVIDER` | `local` (private `.data/storage`), `s3` (Cloudflare R2 / AWS S3) |
| Background jobs | `QUEUE_PROVIDER` | `memory` (default), `bullmq` (requires `REDIS_URL`) |
| Messaging / OTP | `MESSAGE_PROVIDER` | `mock` (default; SMS/WhatsApp provider behind Open Decision #4) |

## Architectural & Open Decisions

See [`DECISIONS.md`](DECISIONS.md) for all architecture notes, safe defaults, and Open Decisions awaiting confirmation.
