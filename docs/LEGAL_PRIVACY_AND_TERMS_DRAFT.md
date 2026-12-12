# Legal Drafts for Lawyer Review (`docs/LEGAL_PRIVACY_AND_TERMS_DRAFT.md`)

> **IMPORTANT NOTICE — DRAFT FOR LAWYER REVIEW ONLY**  
> The templates below are plain-language product drafts prepared for review by qualified legal counsel (specifically under the **Nigeria Data Protection Act (NDPA 2023)**, Nigeria Data Protection Commission (NDPC) guidance on biometric data, and applicable consumer/payment regulations). Do **not** publish as final legal terms until reviewed and approved by a lawyer.

---

## Draft 1: Guest & Public Privacy Notice (`/privacy`)

**Policy Version:** `v1.2-draft`  
**Data Controller / Platform Operator:** `[Insert Legal Company Name & Registered Address]`  
**Data Protection Contact:** `[DATA_REQUEST_EMAIL — e.g. privacy@yourdomain.com]`

### 1. What this service does
Find My Photos helps event guests find and purchase photos of themselves from a specific event photographed by an independent photographer or studio.

### 2. What data we process and why
- **Your selfie (biometric data — optional, explicit consent only):** When you choose to take a selfie to find your photos, we compare your selfie against faces detected in **that single event only**. We **never** store your raw selfie image to disk or database, we **never** show your selfie to the photographer or other guests, and we **never** search across different events or train AI models with your photos.
- **Event photo matches & session cookie:** We store an event-scoped session cookie and your matched photo IDs so you can browse, reject wrong matches ("Not me"), and download unlocked photos.
- **Phone number or email (only when you choose recovery, pay-later, or requests):** Stored as a cryptographic hash for purchase recovery and used solely to deliver your download links, receipts, or request replies.
- **Payment records:** Payments are processed by our licensed payment provider (Paystack). We store transaction references, amounts, and unlocked photo entitlements — never your full card details.

### 3. Children's photos
- Face search for children is **turned off by default**.
- If an event organizer/photographer enables it, a parent or legal guardian must tick an additional guardian consent box before searching. Automated age estimation is approximate; any parent or guardian can immediately request photo hiding or opt out at `/e/<event-slug>/opt-out`.

### 4. How long we keep your data
- **Guest selfies:** Processed in memory only and discarded immediately after matching; temporary session matching data is deleted automatically within **24 hours** (or immediately when you tap **"Delete my selfie & data now"**).
- **Event face search data:** Automatically purged **30 days after the event date**, or earlier when the photographer ends the event.
- **Event photos:** Kept for the gallery retention period chosen by the photographer (typically 30, 90, or 180 days), then archived or deleted.
- **Purchase & financial records:** Kept as required by tax, accounting, and dispute-resolution law. Deleting your selfie or purging face data does **not** revoke paid photo downloads during the gallery period.

### 5. Your rights (NDPA 2023)
You have the right to:
1. **Withdraw consent & delete your data immediately** via "Delete my selfie & data now" on the event page.
2. **Opt out of face search** for an event via `/e/<event-slug>/opt-out` so your face is hidden from other guests' searches.
3. **Request photo hiding or removal** via "Report a privacy concern" or by emailing `[DATA_REQUEST_EMAIL]`.
4. **Access, correct, or lodge a complaint** with our Data Protection Officer (`[DATA_REQUEST_EMAIL]`) or the **Nigeria Data Protection Commission (NDPC)**.

### 6. Sub-processors & International Transfers (Lawyer to confirm regions)
- Hosting & compute: Vercel
- Database: Neon Postgres (`eu-west-2` / London)
- Private object storage: `[AWS S3 / Cloudflare R2 — confirm region]`
- Face matching (when enabled): `[AWS Rekognition — eu-west-1 default — confirm NDPA cross-border transfer basis]`
- Payments: Paystack (Nigeria)

---

## Draft 2: Photographer Data Processing Terms (Required Before Enabling Face Search)

Before turning on **"Let guests find photos with a selfie"** on any event, the photographer/studio confirms:
1. **Authority & Event Notice:** You have permission from the event host/client to deliver photos through Find My Photos and will display the provided **printable QR sign with the privacy notice** (or share the notice digitally) so attendees know face search is optional and how to opt out.
2. **Lawful Content:** You own or hold a valid license to upload all event photos and will not upload unlawful, abusive, or non-consensual intimate imagery.
3. **Prompt Privacy Action:** You will review guest privacy concerns ("Hide photo" / takedown requests) promptly and in all cases within **48 hours**. Platform administrators may hide reported photos that remain unresolved past 48 hours.
4. **No Misuse of Biometric Features:** You will not use the service for surveillance, law enforcement, or cross-event tracking.
5. **Children's Setting:** You acknowledge that children's face search is OFF by default and that enabling it requires your confirmation that event hosts/guardians have been informed.

---

## Draft 3: Venue Printable QR Sign Notice (Included on PDF Sign)

> **Find your photos from `[Event Title]`**  
> Scan the QR code to view your photos from `[Studio Name]`.  
>  
> **Privacy notice:** Selfie face search is optional and only searches photos from this event. Your selfie is never saved or shown to the photographer, and face data is deleted automatically within 24 hours (and all event face data within 30 days).  
> **Prefer not to be searchable?** Visit `[Event URL]/opt-out` or let the photographer know.

---

## Draft 4: Platform Terms of Service (Summary Clauses for Lawyer Drafting)

1. **Photographer Copyright:** Photographers retain 100% copyright over uploaded images. Guests receive a personal, non-commercial license to download and share unlocked photos (unless the photographer states otherwise).
2. **Pricing & Platform Fees:** Photographers set per-photo prices and full-gallery caps in NGN. Price changes apply only to future purchases and never alter completed orders. Platform fee (`10%` default) is deducted from photographer net earnings; payment processing fee (`₦50` default) is shown transparently to guests before payment.
3. **Refunds & Chargebacks:** Photographers or platform admins may refund a purchase; refunded purchases automatically revoke associated download entitlements and are deducted from unsettled payout balances.
4. **Payouts & Verification:** Weekly payouts settle after a 48-hour clearing window to the studio's verified bank account. Updating bank details requires email OTP verification and re-verification before payout release.
5. **Account Security & Termination:** Photographers are responsible for safeguarding credentials and enabling 2FA. We may suspend accounts that violate privacy rules, copyright, or anti-fraud policies.
6. **Governing Law:** Laws of the Federal Republic of Nigeria (confirm jurisdiction & dispute resolution clause with counsel).
