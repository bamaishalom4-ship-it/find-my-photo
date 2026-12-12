import { z } from "zod";

const booleanString = z
  .enum(["true", "false"])
  .default("false")
  .transform((v) => v === "true");

const envSchema = z
  .object({
    NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
    NEXT_PUBLIC_APP_NAME: z.string().min(1).default("Find My Photos"),
    APP_URL: z.string().url().default("http://localhost:3000"),
    DEFAULT_CURRENCY: z.string().length(3).default("NGN"),
    PRIVACY_POLICY_VERSION: z.string().min(1).default("v1.0"),
    DATA_REQUEST_EMAIL: z.string().email().default("privacy@findmyphotos.example"),

    DATABASE_URL: z
      .string()
      .min(1)
      .default(
        "postgresql://postgres:postgres@127.0.0.1:5439/find_my_photos?schema=public"
      ),
    USE_EMBEDDED_POSTGRES: booleanString,
    EMBEDDED_POSTGRES_PORT: z.coerce.number().int().min(1024).max(65535).default(5439),

    SESSION_SECRET: z
      .string()
      .min(32)
      .default("dev_only_replace_with_64_hex_chars_session_secret_0000000000000000"),
    ENCRYPTION_KEY: z
      .string()
      .regex(/^[0-9a-fA-F]{64}$/, "ENCRYPTION_KEY must be a 64-character hex string (32 bytes)")
      .default("0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"),
    DOWNLOAD_SIGNING_SECRET: z
      .string()
      .min(32)
      .default("dev_only_replace_with_64_hex_chars_download_secret_00000000000000"),
    CSRF_SECRET: z
      .string()
      .min(32)
      .default("dev_only_replace_with_64_hex_chars_csrf_secret_000000000000000000"),
    CRON_SECRET: z
      .string()
      .min(16)
      .default("dev_only_cron_secret_replace_in_prod"),

    DEFAULT_PRICE_PER_PHOTO_MINOR: z.coerce.number().int().min(0).default(50000),
    DEFAULT_GALLERY_CAP_MINOR: z.coerce.number().int().min(0).default(300000),
    DEFAULT_PLATFORM_FEE_PCT: z.coerce.number().int().min(0).max(50).default(10),
    DEFAULT_PROCESSING_FEE_MINOR: z.coerce.number().int().min(0).default(5000),
    DEFAULT_GALLERY_RETENTION_DAYS: z.coerce.number().int().min(1).max(3650).default(90),
    SELFIE_RETENTION_HOURS: z.coerce.number().int().min(1).max(720).default(24),
    EVENT_FACE_RETENTION_DAYS: z.coerce.number().int().min(1).max(365).default(30),

    PAYOUT_PROVIDER_MODE: z
      .enum(["manual_weekly", "paystack_subaccount", "paystack_transfer"])
      .default("manual_weekly"),
    DEFAULT_CHILDREN_SEARCHABLE: booleanString,

    STORAGE_PROVIDER: z.enum(["local", "s3"]).default("local"),
    LOCAL_STORAGE_DIR: z.string().min(1).default(".data/storage"),
    SIGNED_URL_TTL_SECONDS: z.coerce
      .number()
      .int()
      .min(30)
      .max(600, "SIGNED_URL_TTL_SECONDS must not exceed 600 seconds (10 minutes)")
      .default(600),
    S3_BUCKET: z.string().optional().default(""),
    S3_BUCKET_NAME: z.string().optional().default(""),
    S3_REGION: z.string().optional().default("auto"),
    AWS_REGION: z.string().optional().default(""),
    S3_ENDPOINT: z.string().optional().default(""),
    S3_ACCESS_KEY_ID: z.string().optional().default(""),
    S3_SECRET_ACCESS_KEY: z.string().optional().default(""),

    FACE_PROVIDER: z.enum(["mock", "aws_rekognition"]).default("mock"),
    ALLOW_LIVE_FACE_MATCHING: booleanString,
    AWS_REKOGNITION_REGION: z.string().default("eu-west-1"),
    AWS_REKOGNITION_ACCESS_KEY_ID: z.string().optional().default(""),
    AWS_REKOGNITION_SECRET_ACCESS_KEY: z.string().optional().default(""),
    FACE_MATCH_MIN_CONFIDENCE: z.coerce.number().min(50).max(100).default(88),

    PAYMENT_PROVIDER: z.enum(["mock", "paystack"]).default("mock"),
    ALLOW_LIVE_PAYMENTS: booleanString,
    PAYSTACK_SECRET_KEY: z.string().default("sk_test_replace_me"),
    PAYSTACK_PUBLIC_KEY: z.string().default("pk_test_replace_me"),
    PAYSTACK_WEBHOOK_SECRET: z.string().default("whsec_test_replace_me"),

    MESSAGE_PROVIDER: z
      .enum(["mock", "termii", "twilio", "whatsapp_cloud"])
      .default("mock"),
    MESSAGE_SENDER_ID: z.string().default("FindMyPhotos"),

    QUEUE_PROVIDER: z.enum(["memory", "bullmq"]).default("memory"),
    REDIS_URL: z.string().default("redis://127.0.0.1:6379"),

    LOG_LEVEL: z.enum(["debug", "info", "warn", "error"]).default("info"),
    ERROR_TRACKING_DSN: z.string().optional().default(""),
  })
  .superRefine((data, ctx) => {
    if (data.PAYSTACK_SECRET_KEY.startsWith("sk_live_") && !data.ALLOW_LIVE_PAYMENTS) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["PAYSTACK_SECRET_KEY"],
        message:
          "Live Paystack keys (sk_live_*) are blocked unless ALLOW_LIVE_PAYMENTS=true.",
      });
    }

    if (data.FACE_PROVIDER === "aws_rekognition" && !data.ALLOW_LIVE_FACE_MATCHING) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["FACE_PROVIDER"],
        message:
          "Live AWS Rekognition face matching is blocked unless ALLOW_LIVE_FACE_MATCHING=true.",
      });
    }

    if (data.STORAGE_PROVIDER === "s3" && !data.S3_BUCKET && !data.S3_BUCKET_NAME) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["S3_BUCKET"],
        message: "S3_BUCKET (or S3_BUCKET_NAME) is required when STORAGE_PROVIDER=s3.",
      });
    }

    if (data.NODE_ENV === "production") {
      if (data.SESSION_SECRET.startsWith("dev_only_")) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["SESSION_SECRET"],
          message: "SESSION_SECRET must be changed from the dev default in production.",
        });
      }
      if (data.DOWNLOAD_SIGNING_SECRET.startsWith("dev_only_")) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["DOWNLOAD_SIGNING_SECRET"],
          message: "DOWNLOAD_SIGNING_SECRET must be changed in production.",
        });
      }
      if (data.CSRF_SECRET.startsWith("dev_only_")) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["CSRF_SECRET"],
          message: "CSRF_SECRET must be changed in production.",
        });
      }
    }
  });

export type AppEnv = z.infer<typeof envSchema>;

let cachedEnv: AppEnv | null = null;

export function getEnv(source: NodeJS.ProcessEnv = process.env): AppEnv {
  if (source === process.env && cachedEnv) {
    return cachedEnv;
  }
  const parsed = envSchema.safeParse(source);
  if (!parsed.success) {
    const details = parsed.error.issues
      .map((i) => `${i.path.join(".")}: ${i.message}`)
      .join("; ");
    throw new Error(`Invalid environment configuration: ${details}`);
  }
  if (source === process.env) {
    cachedEnv = parsed.data;
  }
  return parsed.data;
}

export function resetEnvCache(): void {
  cachedEnv = null;
}
