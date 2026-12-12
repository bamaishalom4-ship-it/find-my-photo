export const en = {
  common: {
    loading: "Loading…",
    cancel: "Cancel",
    save: "Save",
    back: "Back",
    delete: "Delete",
    copy: "Copy",
    copied: "Copied",
    retry: "Retry",
    unexpectedError: "Something went wrong. Please try again.",
    unauthorized: "Please sign in to continue.",
    forbidden: "You do not have permission to access this resource.",
    notFound: "We could not find what you were looking for.",
    rateLimited: "Too many attempts. Please wait a moment and try again.",
  },
  nav: {
    dashboard: "Dashboard",
    events: "Events",
    requests: "Requests",
    payouts: "Payouts",
    privacy: "Privacy",
    settings: "Settings",
  },
  landing: {
    eyebrow: "Event photo delivery & sales",
    headline: "Find your event photos in seconds",
    lead: "Guests scan a QR code, take one clear selfie, see watermarked previews, pay with Paystack, and download full-resolution photos — with no account required.",
    photographerCta: "Photographer sign in",
    signupCta: "Create photographer account",
    demoStatusHeading: "Sandbox Status",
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
    subtitle: "Here is how {studioName} is doing this week.",
    newEventButton: "+ New event",
    onboardingTitle: "Get your studio started",
    onboardingCreate: "Create your first event",
    onboardingUpload: "Upload event photos",
    onboardingShare: "Share event link or QR sign",
  },
  events: {
    title: "Events",
    newEventTitle: "New event",
    backToEvents: "← Events",
    createButton: "Create event",
    uploadDropTitle: "Drop photos here or tap to choose",
    uploadDropSubtitle:
      "Resumable uploads. If your connection drops, upload continues where it stopped. JPEG, PNG, WebP, HEIC.",
    uploadOriginalsNote:
      "Originals stay private. Guests only see watermarked previews until they pay. Duplicate photos are skipped automatically.",
    galleryHint: "Tap a photo to mark as a free highlight. Long list? Use bulk actions.",
    deletePhotoTitle: "Delete this photo?",
    deletePhotoConfirmBody:
      "The original, previews and its face entries will be removed. Guests who already paid keep their downloads for the entitlement period. This cannot be undone.",
    faceTermsRequired: "Please accept the data processing terms to enable face search.",
    priceImmutableNote: "Price changes never affect past purchases.",
  },
  privacy: {
    faceSearchPurpose: "Find your photos from this event only",
    selfieRetentionNotice:
      "No account needed. Your selfie never leaves this event gallery and is deleted within 24 hours.",
    signPrivacyNotice:
      "Photos at this event may be searched by face. Selfies are used only inside this event gallery and deleted automatically within 24 hours.",
  },
} as const;

export type TranslationDictionary = typeof en;
