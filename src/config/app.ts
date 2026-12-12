import { getEnv } from "./env";

/**
 * Single source of truth for product name and configurable platform defaults.
 * Working name can be changed in one place (or via NEXT_PUBLIC_APP_NAME).
 */
export const APP_NAME = process.env.NEXT_PUBLIC_APP_NAME || "Find My Photos";

export const PHOTOGRAPHER_SESSION_COOKIE = "fmp_photographer_session";
export const GUEST_SESSION_COOKIE = "fmp_guest_session";
export const CSRF_COOKIE = "fmp_csrf_token";
export const CSRF_HEADER = "x-csrf-token";

export const SESSION_TTL_DAYS = 7;
export const EMAIL_VERIFY_TTL_HOURS = 24;
export const PASSWORD_RESET_TTL_HOURS = 2;
export const MAX_SIGNED_URL_TTL_SECONDS = 600; // 10 minutes hard security cap
export const MAX_UPLOAD_BYTES = 25 * 1024 * 1024; // 25 MB per image

export function getAppConfig() {
  const env = getEnv();
  return {
    appName: env.NEXT_PUBLIC_APP_NAME || APP_NAME,
    appUrl: env.APP_URL,
    currency: env.DEFAULT_CURRENCY,
    privacyPolicyVersion: env.PRIVACY_POLICY_VERSION,
    dataRequestEmail: env.DATA_REQUEST_EMAIL,
    pricingDefaults: {
      pricePerPhotoMinor: env.DEFAULT_PRICE_PER_PHOTO_MINOR,
      galleryCapMinor: env.DEFAULT_GALLERY_CAP_MINOR,
      platformFeePct: env.DEFAULT_PLATFORM_FEE_PCT,
      processingFeeMinor: env.DEFAULT_PROCESSING_FEE_MINOR,
    },
    retention: {
      galleryDays: env.DEFAULT_GALLERY_RETENTION_DAYS,
      selfieHours: env.SELFIE_RETENTION_HOURS,
      eventFaceDays: env.EVENT_FACE_RETENTION_DAYS,
    },
    openDecisions: {
      faceProvider: env.FACE_PROVIDER,
      payoutProviderMode: env.PAYOUT_PROVIDER_MODE,
      messageProvider: env.MESSAGE_PROVIDER,
      defaultChildrenSearchable: env.DEFAULT_CHILDREN_SEARCHABLE,
    },
  } as const;
}
