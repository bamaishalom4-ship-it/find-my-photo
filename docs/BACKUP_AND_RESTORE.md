# Backup & Restore Plan (`docs/BACKUP_AND_RESTORE.md`)

This document defines backup procedures, recovery objectives, and restore drills for **Find My Photos** running on Vercel + Neon Postgres + private S3/R2 object storage.

---

## 1. Recovery Objectives

| Data Store | What It Holds | RPO (Max Data Loss) | RTO (Max Recovery Time) |
| --- | --- | --- | --- |
| **PostgreSQL (Neon)** | Users, StudioProfiles, Events, Photo metadata, Purchases, Entitlements, Payouts, Consents, OptOuts, AuditLogs | <= 5 minutes (Neon PITR / continuous WAL) | <= 30 minutes |
| **Private Object Storage (AWS S3 / Cloudflare R2)** | Original full-res photos, watermarked previews, thumbnails | 0 (bucket versioning + 11-nines durability) | <= 15 minutes |
| **Face Collections (AWS Rekognition)** | Per-event face indices (`fmp_event_<eventId>`) | Re-indexable from originals (do **NOT** back up raw biometrics) | <= 60 minutes per active event |
| **Application Secrets** | `SESSION_SECRET`, `ENCRYPTION_KEY`, `DOWNLOAD_SIGNING_SECRET`, `CSRF_SECRET` | Stored in Vercel env + offline password manager | <= 15 minutes |

> **Privacy Rule on Backups:** Guest selfies are processed strictly in memory and are NEVER written to disk, S3, or PostgreSQL. Face embeddings are derived and disposable — never export or snapshot biometric vectors. If a database backup is restored to an earlier point in time, **re-run any hard-deletion or opt-out requests recorded after the restore timestamp** using the non-PII `AuditLog` / support ticket log so deleted guest data never stays resurrected.

---

## 2. Automated Backup Configuration

### A. Neon Postgres
1. **Point-in-Time Recovery (PITR):** Enable Neon's branch history retention (24 hours on Free tier; upgrade to Launch/Scale tier for 7–30 days PITR before public launch).
2. **Nightly Encrypted Logical Dump (before scaling beyond pilot):**
   - Run a scheduled GitHub Actions / off-site job using `pg_dump --format=custom --no-owner` against `DATABASE_URL_UNPOOLED`.
   - Encrypt the dump with `age` or KMS before uploading to a separate backup S3 bucket with a 30-day lifecycle expiration.
3. **Pre-Migration Snapshot:** Always create a Neon branch snapshot (`neon branches create`) before running any Prisma migration on production.

### B. Private S3 / R2 Bucket (`S3_BUCKET_NAME`)
1. Keep **Block Public Access = ON** on both primary and backup buckets.
2. Enable **S3 Versioning** with a lifecycle rule: expire non-current object versions after 30 days (so accidental overwrites are recoverable while respecting retention deletion rules).
3. When hard-deleting a photo or expired gallery (`hardDeletePhoto` / retention job), also ensure lifecycle rules purge delete markers within 30 days so hard-deleted originals do not linger indefinitely.

### C. Encryption Key Backup (`ENCRYPTION_KEY`)
- `ENCRYPTION_KEY` decrypts `User.totpSecretEncrypted`, `Event.pinEncrypted`, and `StudioProfile.payoutDetailsEncrypted`.
- Losing `ENCRYPTION_KEY` makes encrypted payout bank details and TOTP secrets unreadable (recoverable only by asking photographers to re-enter bank details and re-enrol 2FA). Store a copy in an offline encrypted vault with two-person recovery access.

---

## 3. Restore Procedures

### Scenario 1: Accidental DB Corruption or Bad Migration
1. Put the app in maintenance / pause state or freeze deploys on Vercel.
2. In Neon Console (or CLI), create a recovery branch restored to the exact timestamp immediately before the incident (`PITR`).
3. Verify schema and financial integrity on the recovery branch:
   ```sql
   SELECT status, COUNT(*), COALESCE(SUM("amountInt"), 0) FROM "Purchase" GROUP BY status;
   SELECT COUNT(*) FROM "Entitlement" WHERE "revokedAt" IS NULL;
   ```
4. Swap Vercel's `DATABASE_URL` / `DATABASE_URL_UNPOOLED` to the verified recovery branch (or promote it in Neon) and redeploy.
5. Check `AuditLog` / support inbox for any `GUEST_DATA_HARD_DELETED`, `OPT_OUT_REGISTERED`, or `EVENT_FACES_PURGED` events processed after the restore timestamp and replay them immediately.
6. Run the pending-payment reconciliation job (`payments.reconcile_pending`) to catch any Paystack payments settled during the outage.

### Scenario 2: Lost or Corrupted Face Collection
1. For any active event with `faceSearchEnabled=true` and `faceDataPurgedAt IS NULL`:
2. Recreate the collection (`fmp_event_<eventId>`) and re-index `READY` non-hidden photos from private S3 originals via the background worker.
3. Re-apply active `OptOut` suppression entries for that event.

---

## 4. Quarterly Restore Drill Checklist
- [ ] Restore a recent Neon PITR snapshot into an isolated staging branch.
- [ ] Run `npx prisma migrate status` against the restored branch.
- [ ] Verify `/api/health` returns `200 OK` and sample purchase/entitlement totals match production.
- [ ] Delete the temporary staging branch after recording restore time (verify RTO <= 30 min).
