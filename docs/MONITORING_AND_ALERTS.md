# Monitoring, Metrics & Alerts Guide (`docs/MONITORING_AND_ALERTS.md`)

This guide defines the health signals, log structure, and alert thresholds for operating **Find My Photos** safely in pilot and production.

---

## 1. Built-In Observability Endpoints & Signals

| Signal | Source | Expected Baseline |
| --- | --- | --- |
| **Application & DB Health** | `GET /api/health` | HTTP `200`, `{ ok: true, database: "ok", providers: { ... } }` |
| **Structured JSON Logs** | `src/lib/logger.ts` (Vercel Runtime Logs) | PII-redacted JSON lines (`ts`, `level`, `event`, non-PII metadata). Zero raw emails, phones, selfies, tokens, or stack traces exposed to users. |
| **Retention Cron Heartbeat** | `POST /api/cron/retention` (hourly or daily via Vercel Schedules / Cron with `Authorization: Bearer $CRON_SECRET`) | HTTP `200`, `{ ok: true, report: { expiredGuestSessionsDeleted, expiredEventsPurged, ... } }` |
| **Admin Moderation & Audit Console** | `/admin` (`GET /api/admin/issues`, `GET /api/admin/audit`) | Open privacy issues aged `> 48 hours` automatically flagged red (`isOverdue: true`). |

---

## 2. Recommended Alert Rules (Configure Before Public Launch)

### Critical Alerts (Page / WhatsApp / Immediate Email)
1. **Health Check Failure:** `/api/health` returns non-200 or times out for 2 consecutive 1-minute probes.
2. **5xx Error Spike:** > 2% HTTP 5xx responses over a 5-minute window on `/api/guest/*` or `/api/webhooks/paystack`.
3. **Paystack Webhook Failure or Signature Errors:** Any burst of `401` / `500` on `POST /api/webhooks/paystack` (> 3 failures in 10 minutes).
4. **Retention Job Missed:** `POST /api/cron/retention` has not logged a successful run in > 26 hours (compliance risk for 24h selfie / 30d face-data auto-deletion).
5. **Overdue Privacy Request (>48h):** Any `ReportedIssue` with `type = "PRIVACY"` and `status = "OPEN"` older than 48 hours.

### Warning Alerts (Daily Digest / Slack / Email)
1. **Face Provider Outage / Throttling:** Log event `face_provider_search_failed` or `rekognition_retry` > 10 occurrences in 10 minutes.
2. **Stale Pending Purchases:** `Purchase` rows in `PENDING` state older than 30 minutes (triggers manual check of `payments.reconcile_pending`).
3. **Rate-Limit Lockout Spike:** Surge in HTTP `429` on PIN entry or selfie search (possible brute-force or gallery-scraping attempt).
4. **Storage / DB Cost Guardrails:**
   - Neon storage approaching 80% of plan quota.
   - AWS S3 / Rekognition monthly budget alert (set AWS Budgets alarm at \$25 / \$50 / \$100).

---

## 3. Key Operational Queries (Read-Only)

Run against Neon Postgres during event days or weekly reviews:

```sql
-- 1. Check overdue (>48h) open privacy concerns
SELECT id, "eventId", "createdAt"
FROM "ReportedIssue"
WHERE type = 'PRIVACY' AND status = 'OPEN'
  AND "createdAt" < NOW() - INTERVAL '48 hours';

-- 2. Check stale pending purchases (>30 minutes)
SELECT id, reference, "eventId", "amountInt", "createdAt"
FROM "Purchase"
WHERE status = 'PENDING'
  AND "createdAt" < NOW() - INTERVAL '30 minutes';

-- 3. Check events past face-retention window (30 days after event date) not yet purged
SELECT id, title, date, "faceDataPurgedAt"
FROM "Event"
WHERE "faceSearchEnabled" = true
  AND "faceDataPurgedAt" IS NULL
  AND date < NOW() - INTERVAL '30 days';
```

---

## 4. Vercel & Cron Setup Checklist (When Ready for Production)
- [ ] Set `CRON_SECRET` in Vercel Production environment variables.
- [ ] Configure a daily/hourly schedule hitting `POST https://<prod-domain>/api/cron/retention` with `Authorization: Bearer <CRON_SECRET>`.
- [ ] Point external uptime monitor (e.g. Better Stack / UptimeRobot / Checkly) at `GET https://<prod-domain>/api/health`.
- [ ] Enable Vercel Log Drains or Error Monitoring once moving beyond the 1-photographer pilot.
