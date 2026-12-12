import fs from "node:fs";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { startEmbeddedPostgres, stopEmbeddedPostgres } from "./db-local.mjs";

const rootDir = process.cwd();
const envPath = path.join(rootDir, ".env");
const envExamplePath = path.join(rootDir, ".env.example");

if (!fs.existsSync(envPath) && fs.existsSync(envExamplePath)) {
  fs.copyFileSync(envExamplePath, envPath);
  console.log("Created .env from .env.example for local development.");
}

if (fs.existsSync(envPath)) {
  const lines = fs.readFileSync(envPath, "utf8").split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq === -1) continue;
    const key = trimmed.slice(0, eq).trim();
    let value = trimmed.slice(eq + 1).trim();
    if (value.startsWith('"')) {
      const endQuote = value.indexOf('"', 1);
      if (endQuote !== -1) value = value.slice(1, endQuote);
    } else {
      const hashIdx = value.indexOf("#");
      if (hashIdx !== -1) value = value.slice(0, hashIdx).trim();
    }
    if (!(key in process.env)) {
      process.env[key] = value;
    }
  }
}

const useEmbedded = process.env.USE_EMBEDDED_POSTGRES !== "false";
const port = Number(process.env.EMBEDDED_POSTGRES_PORT || 5439);
let dbHandle = null;

if (useEmbedded) {
  console.log(`Starting local PostgreSQL on 127.0.0.1:${port}...`);
  dbHandle = await startEmbeddedPostgres({ port });
}

const prismaCli = path.join(rootDir, "node_modules", "prisma", "build", "index.js");
const tsxCli = path.join(rootDir, "node_modules", "tsx", "dist", "cli.mjs");
const nextCli = path.join(rootDir, "node_modules", "next", "dist", "bin", "next");

function runStep(scriptPath, args, label) {
  console.log(`Running: ${label}...`);
  const result = spawnSync(process.execPath, [scriptPath, ...args], {
    stdio: "inherit",
    env: process.env,
    shell: false,
  });
  if (result.status !== 0) {
    throw new Error(`${label} failed with exit code ${result.status}`);
  }
}

try {
  runStep(prismaCli, ["generate"], "prisma generate");
  runStep(prismaCli, ["migrate", "deploy"], "prisma migrate deploy");
  runStep(tsxCli, ["prisma/seed.ts"], "database seed");
} catch (err) {
  await stopEmbeddedPostgres(dbHandle);
  console.error(err);
  process.exit(1);
}

console.log("Starting Next.js dev server...");
const nextProc = spawn(process.execPath, [nextCli, "dev", "--webpack"], {
  stdio: "inherit",
  env: process.env,
  shell: false,
});

const shutdown = async (code = 0) => {
  if (!nextProc.killed) {
    nextProc.kill();
  }
  await stopEmbeddedPostgres(dbHandle);
  process.exit(code);
};

nextProc.on("exit", (code) => void shutdown(code ?? 0));
process.on("SIGINT", () => void shutdown(0));
process.on("SIGTERM", () => void shutdown(0));
