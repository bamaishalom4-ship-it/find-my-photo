import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { startEmbeddedPostgres, stopEmbeddedPostgres } from "./db-local.mjs";

const rootDir = process.cwd();
const prismaCli = path.join(rootDir, "node_modules", "prisma", "build", "index.js");
const vitestCli = path.join(rootDir, "node_modules", "vitest", "vitest.mjs");

const testPort = Number(process.env.TEST_POSTGRES_PORT || 5441);
const useExternalDb = Boolean(process.env.TEST_DATABASE_URL);
const testDataDir = path.join(rootDir, ".data", "pg-test");
const testStorageDir = path.join(rootDir, ".data", "storage-test");

let dbHandle = null;

const testEnv = {
  ...process.env,
  NODE_ENV: "test",
  APP_URL: "http://localhost:3000",
  DATABASE_URL:
    process.env.TEST_DATABASE_URL ||
    `postgresql://postgres:postgres@127.0.0.1:${testPort}/find_my_photos_test?schema=public`,
  USE_EMBEDDED_POSTGRES: useExternalDb ? "false" : "true",
  LOCAL_STORAGE_DIR: testStorageDir,
  STORAGE_PROVIDER: "local",
  FACE_PROVIDER: "mock",
  PAYMENT_PROVIDER: "mock",
  MESSAGE_PROVIDER: "mock",
  QUEUE_PROVIDER: "memory",
  ALLOW_LIVE_PAYMENTS: "false",
  ALLOW_LIVE_FACE_MATCHING: "false",
  LOG_LEVEL: "error",
};

function runNodeCli(scriptPath, args, label) {
  const res = spawnSync(process.execPath, [scriptPath, ...args], {
    stdio: "inherit",
    env: testEnv,
    shell: false,
  });
  if (res.status !== 0) {
    throw new Error(`${label} failed with exit code ${res.status}`);
  }
}

let exitCode = 0;

try {
  fs.rmSync(testStorageDir, { recursive: true, force: true });
  if (!useExternalDb) {
    fs.rmSync(testDataDir, { recursive: true, force: true });
    dbHandle = await startEmbeddedPostgres({
      dataDir: testDataDir,
      port: testPort,
      dbName: "find_my_photos_test",
      persistent: false,
    });
  }

  runNodeCli(prismaCli, ["generate"], "prisma generate");
  runNodeCli(prismaCli, ["migrate", "deploy"], "prisma migrate deploy (test DB)");
  runNodeCli(vitestCli, ["run", ...process.argv.slice(2)], "vitest run");
} catch (err) {
  console.error(err?.message ?? err);
  exitCode = 1;
} finally {
  await stopEmbeddedPostgres(dbHandle);
  fs.rmSync(testStorageDir, { recursive: true, force: true });
}

process.exit(exitCode);
