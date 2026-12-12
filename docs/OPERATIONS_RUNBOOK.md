# Operations Runbook (`docs/OPERATIONS_RUNBOOK.md`)

Actionable step-by-step playbooks for day-to-day operations and incident response on **Find My Photos**.

---

## 1. Incident Playbooks

### A. Urgent Privacy Takedown / Opt-Out Escalation
**Trigger:** A guest reports a photo (especially involving a child or non-consenting attendee), or an admin alert flags a privacy request >48h old.
1. Sign in as an `ADMIN` user and open `/admin` (or ask the photographer to open `/dashboard/requests`).
2. Click **Hide photo** on the reported issue — this sets `Photo.isHidden = true` immediately across all guest search results and highlight tabs.
3. If the guest wants complete face-search suppression for the event, share the event's opt-out page (`/e/<slug>/opt-out`) or confirm their `OptOut` record is active.
4. If the photographer agrees to permanent removal, delete the photo via the Event Gallery tab (`hardDeletePhoto` removes S3 files, DB records, and provider face entries while preserving existing paid entitlements).
5. Confirm the issue status is `RESOLVED` and verify the non-PII `AuditLog` recorded the action.

### B. Paystack Webhook Delayed or Missed ("Guest Paid But Photos Still Locked")
**Trigger:** Guest reports bank debit / Paystack receipt, but their order still shows `PENDING`.
1. Look up the purchase reference (`FMP-...`) in the Event **Sales** tab or database.
2. Verify transaction status directly in the Paystack Dashboard using the exact `reference`.
3. Trigger server-side verification (`POST /api/guest/events/<slug>/payments/verify` with `{ reference }`) or run the reconciliation job (`payments.reconcile_pending`). Both verify directly against Paystack API and grant entitlements idempotently — never manually toggle `status = 'PAID'` in SQL without confirming provider settlement.
4. If Paystack confirms `failed` or `abandoned`, advise the guest their bank will auto-reverse any pending hold and they can safely retry checkout.

### C. Face Matching Provider Outage / AWS Rekognition Throttling
**Trigger:** Guests see *"Photo matching is temporarily busy. Please tap Try again."* (`503 PROVIDER_UNAVAILABLE`) or `rekognition_retry` logs spike.
1. Check AWS Service Health Dashboard for `AWS_REKOGNITION_REGION` (`eu-west-1` default) and verify AWS Rekognition TPS quota.
2. Guest sessions and consents are preserved — no data is lost.
3. If the outage lasts >15 minutes during a live event, photographers can temporarily enable `FREE_HIGHLIGHTS` so guests can browse key group photos while matching recovers, or guests can use **"Ask the photographer to find me"**.
4. Request a Rekognition TPS quota increase from AWS Support before large (>5,000 photo / >500 concurrent guest) events.

### D. Leaked Event Link or Event PIN
**Trigger:** Photographer reports an event link or PIN was shared outside the intended guest list.
1. Open `/dashboard/events/<eventId>?tab=share`.
2. For `PIN` events: click **New PIN** (`POST /api/events/<eventId>/pin`) to immediately rotate the PIN for all new entries.
3. For stronger control: switch the event access mode to `APPROVAL` (`PATCH /api/events/<eventId>`) so every new guest requires manual photographer approval, or temporarily set status to `CLOSED`.

### E. Refund or Chargeback Dispute
**Trigger:** Guest requests a refund or Paystack notifies of a dispute/chargeback.
1. Open `/dashboard/events/<eventId>?tab=sales`.
2. Locate the purchase row and click **Refund** -> confirm in modal.
3. Verify `Purchase.status = 'REFUNDED'`, associated `Entitlement.revokedAt` is set (download links immediately stop working), and the Event Sales net total & Payout available balance automatically deduct the refunded amount.

### F. Secret Rotation (`SESSION_SECRET`, `CSRF_SECRET`, `DOWNLOAD_SIGNING_SECRET`, `CRON_SECRET`)
1. Generate a fresh 64-char hex secret (`node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`).
2. Update the variable in Vercel Production Environment Variables and redeploy.
   - Rotating `DOWNLOAD_SIGNING_SECRET` invalidates in-flight `<=10 min` download links (guests with valid entitlements regenerate new links automatically).
   - Rotating `ENCRYPTION_KEY` requires a dedicated re-encryption script for `totpSecretEncrypted`, `pinEncrypted`, and `payoutDetailsEncrypted` before swapping the key.

---

## 2. Production Cutover Checklist (Requires Explicit Owner Approval)

Do **NOT** execute any of these steps without explicit approval from the project owner:

1. [ ] Lawyer review completed on `docs/LEGAL_PRIVACY_AND_TERMS_DRAFT.md` and final text updated in `src/app/privacy/page.tsx` and printable QR sign (`src/app/api/events/[eventId]/sign/route.ts`).
2. [ ] All 5 Open Decisions in `DECISIONS.md` confirmed (Face vendor/region, Payout mode/KYC, Pricing/fee, SMS/WhatsApp provider, Children default).
3. [ ] AWS Rekognition sandbox smoke test passed with consenting test faces:
   ```powershell
   npm.cmd run verify:providers -- --consenting-faces .\path\to\consenting-faces
   ```
4. [ ] Paystack TEST mode end-to-end checkout + webhook + refund verified; then Paystack LIVE keys + webhook URL (`https://<domain>/api/webhooks/paystack`) configured with `ALLOW_LIVE_PAYMENTS=true`.
5. [ ] `STORAGE_PROVIDER=s3` verified with private S3/R2 bucket (`Block Public Access = ON`, versioning enabled).
6. [ ] Production `CRON_SECRET` set and daily/hourly retention schedule enabled on `/api/cron/retention`.
7. [ ] Upstash Redis rate-limiter / Vercel WAF rate limits enabled before scaling past the 1-photographer pilot.
8. [ ] Neon Postgres PITR & backup policy verified.
