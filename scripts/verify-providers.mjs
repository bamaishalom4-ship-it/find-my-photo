#!/usr/bin/env node
/**
 * Sandbox provider verification script (Phase 6).
 *
 * Usage:
 *   npm run verify:providers
 *   node scripts/verify-providers.mjs --consenting-faces ./path/to/test-faces
 *
 * Safely verifies configured providers in SANDBOX/TEST mode only:
 * - Refuses sk_live_* Paystack keys unless ALLOW_LIVE_PAYMENTS=true.
 * - Refuses live Rekognition unless ALLOW_LIVE_FACE_MATCHING=true.
 * - If AWS Rekognition credentials + --consenting-faces <dir> are supplied, creates a temporary
 *   sandbox collection, indexes up to 5 consenting test images, runs a selfie match, and cleans up.
 */
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import {
  CreateCollectionCommand,
  DeleteCollectionCommand,
  IndexFacesCommand,
  RekognitionClient,
  SearchFacesByImageCommand,
} from "@aws-sdk/client-rekognition";

function loadDotEnv(filePath) {
  if (!fs.existsSync(filePath)) return;
  const content = fs.readFileSync(filePath, "utf8");
  for (const line of content.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq === -1) continue;
    const key = trimmed.slice(0, eq).trim();
    let val = trimmed.slice(eq + 1).trim();
    if (val.startsWith('"')) {
      const endQuote = val.indexOf('"', 1);
      val = endQuote !== -1 ? val.slice(1, endQuote) : val.slice(1);
    } else if (val.startsWith("'")) {
      const endQuote = val.indexOf("'", 1);
      val = endQuote !== -1 ? val.slice(1, endQuote) : val.slice(1);
    } else {
      const hashIdx = val.indexOf("#");
      if (hashIdx !== -1) val = val.slice(0, hashIdx).trim();
    }
    if (!(key in process.env)) {
      process.env[key] = val;
    }
  }
}

loadDotEnv(path.resolve(process.cwd(), ".env"));

const args = process.argv.slice(2);
const facesFlagIdx = args.indexOf("--consenting-faces");
const consentingFacesDir = facesFlagIdx !== -1 ? args[facesFlagIdx + 1] : null;

async function verifyPaystackSandbox() {
  const provider = process.env.PAYMENT_PROVIDER || "mock";
  const secretKey = process.env.PAYSTACK_SECRET_KEY || "";
  const allowLive = process.env.ALLOW_LIVE_PAYMENTS === "true";

  console.log(`[Payment] PAYMENT_PROVIDER=${provider} (ALLOW_LIVE_PAYMENTS=${allowLive})`);
  if (provider !== "paystack") {
    console.log("  -> Running in MockPaymentProvider mode (Paystack test keys not required yet).");
    return;
  }
  if (!secretKey) {
    throw new Error("PAYMENT_PROVIDER=paystack requires PAYSTACK_SECRET_KEY.");
  }
  if (secretKey.startsWith("sk_live_") && !allowLive) {
    throw new Error("SAFETY BLOCK: sk_live_* key detected while ALLOW_LIVE_PAYMENTS=false.");
  }
  if (!secretKey.startsWith("sk_test_") && !allowLive) {
    throw new Error("Expected a Paystack sk_test_* sandbox key.");
  }

  const res = await fetch("https://api.paystack.co/bank?country=nigeria&perPage=1", {
    headers: { Authorization: `Bearer ${secretKey}` },
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) {
    throw new Error(`Paystack sandbox ping failed with HTTP ${res.status}`);
  }
  console.log("  -> Paystack TEST API connectivity verified.");
}

async function verifyRekognitionSandbox() {
  const provider = process.env.FACE_PROVIDER || "mock";
  const allowLive = process.env.ALLOW_LIVE_FACE_MATCHING === "true";
  const region = process.env.AWS_REKOGNITION_REGION || "eu-west-1";

  console.log(
    `[Face] FACE_PROVIDER=${provider} (ALLOW_LIVE_FACE_MATCHING=${allowLive}, region=${region})`
  );
  if (provider !== "aws_rekognition") {
    console.log("  -> Running in MockFaceProvider mode (AWS Rekognition credentials pending).");
    return;
  }
  if (!allowLive) {
    throw new Error(
      "SAFETY BLOCK: FACE_PROVIDER=aws_rekognition requires ALLOW_LIVE_FACE_MATCHING=true."
    );
  }

  const client = new RekognitionClient({
    region,
    credentials:
      process.env.AWS_REKOGNITION_ACCESS_KEY_ID &&
      process.env.AWS_REKOGNITION_SECRET_ACCESS_KEY
        ? {
            accessKeyId: process.env.AWS_REKOGNITION_ACCESS_KEY_ID,
            secretAccessKey: process.env.AWS_REKOGNITION_SECRET_ACCESS_KEY,
          }
        : undefined,
  });

  const collectionId = `fmp_sandbox_smoke_${crypto.randomBytes(6).toString("hex")}`;
  console.log(`  -> Creating temporary sandbox collection ${collectionId}...`);
  await client.send(new CreateCollectionCommand({ CollectionId: collectionId }));

  try {
    if (consentingFacesDir) {
      const files = fs
        .readdirSync(consentingFacesDir)
        .filter((f) => /\.(jpe?g|png)$/i.test(f))
        .slice(0, 5);
      if (files.length === 0) {
        console.log("  -> No JPEG/PNG files found in --consenting-faces directory.");
      } else {
        for (const file of files) {
          const bytes = fs.readFileSync(path.join(consentingFacesDir, file));
          const indexed = await client.send(
            new IndexFacesCommand({
              CollectionId: collectionId,
              ExternalImageId: file.replace(/[^a-zA-Z0-9_.\-:]/g, "_"),
              Image: { Bytes: bytes },
              DetectionAttributes: ["ALL"],
            })
          );
          console.log(
            `  -> Indexed ${file}: ${(indexed.FaceRecords ?? []).length} face(s) detected.`
          );
        }

        const probeBytes = fs.readFileSync(path.join(consentingFacesDir, files[0]));
        const search = await client.send(
          new SearchFacesByImageCommand({
            CollectionId: collectionId,
            Image: { Bytes: probeBytes },
            FaceMatchThreshold: Number(process.env.FACE_MATCH_MIN_CONFIDENCE || 85),
            MaxFaces: 20,
          })
        );
        console.log(
          `  -> Search probe (${files[0]}) returned ${(search.FaceMatches ?? []).length} match(es).`
        );
      }
    } else {
      console.log(
        "  -> Collection creation succeeded. Pass --consenting-faces <dir> to run end-to-end face matching."
      );
    }
  } finally {
    await client.send(new DeleteCollectionCommand({ CollectionId: collectionId }));
    console.log(`  -> Cleaned up temporary sandbox collection ${collectionId}.`);
  }
}

async function main() {
  console.log("=== Find My Photos — Sandbox Provider Verification ===");
  await verifyPaystackSandbox();
  await verifyRekognitionSandbox();
  console.log("All configured sandbox provider checks passed.");
}

main().catch((err) => {
  console.error("Provider verification failed:", err.message || err);
  process.exit(1);
});
