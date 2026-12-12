export const en = {
  common: {
    loading: "Loading…",
    cancel: "Cancel",
    save: "Save",
    back: "Back",
    unexpectedError: "Something went wrong. Please try again.",
    unauthorized: "Please sign in to continue.",
    forbidden: "You do not have permission to access this resource.",
    notFound: "We could not find what you were looking for.",
    rateLimited: "Too many attempts. Please wait a moment and try again.",
  },
  landing: {
    eyebrow: "Event photo delivery & sales",
    headline: "Find your event photos in seconds",
    lead: "Guests scan a QR code, take one clear selfie, see watermarked previews, pay with Paystack, and download full-resolution photos — with no account required.",
    photographerCta: "Photographer sign in",
    signupCta: "Create photographer account",
    demoStatusHeading: "Phase 0 Foundations Ready",
    privacyNote:
      "Privacy first: selfies are only used inside the event gallery you open and are automatically deleted within 24 hours.",
  },
  auth: {
    signupTitle: "Create your studio account",
    signupSubtitle: "Start delivering event photos and tracking sales in minutes.",
    loginTitle: "Sign in to your studio",
    loginSubtitle: "Manage events, uploads, guest requests, and payouts.",
    emailLabel: "Email address",
    passwordLabel: "Password",
    studioNameLabel: "Studio name",
    totpLabel: "Authenticator code (6 digits)",
    totpRequired: "Enter the 6-digit code from your authenticator app.",
    signupButton: "Create account",
    loginButton: "Sign in",
    logoutButton: "Sign out",
    logoutAllButton: "Log out of all devices",
    verifyEmailTitle: "Verify your email",
    verifyEmailSuccess: "Your email is verified. You can now use all studio features.",
    verifyEmailInvalid: "This verification link is invalid or has expired.",
    resetTitle: "Reset your password",
    resetRequestSent:
      "If an account exists for that email, a password reset link has been sent.",
    resetSuccess: "Your password has been updated. Please sign in again.",
    invalidCredentials: "Email or password is incorrect.",
    emailAlreadyUsed: "An account with this email already exists.",
    passwordTooShort: "Password must be at least 10 characters long.",
    unverifiedBanner:
      "Please verify your email address before publishing live events or changing payout details.",
  },
  dashboard: {
    greeting: "Good morning",
    subtitle: "Your studio workspace is ready.",
    phaseNotice:
      "Phase 0 foundations are active. Full event uploads, gallery management, and sharing arrive in Phase 1.",
  },
  privacy: {
    faceSearchPurpose: "Find your photos from this event only",
    selfieRetentionNotice:
      "No account needed. Your selfie never leaves this event gallery and is deleted within 24 hours.",
  },
} as const;

export type TranslationDictionary = typeof en;
