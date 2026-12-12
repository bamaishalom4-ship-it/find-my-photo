import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";

const cwd = process.cwd();
const tmpEnv = path.join(cwd, ".data", ".env.neon.tmp");
fs.mkdirSync(path.dirname(tmpEnv), { recursive: true });

try {
  const pull = spawnSync(
    "vercel.cmd",
    ["env", "pull", ".data/.env.neon.tmp", "--environment=development", "--yes"],
    { cwd, encoding: "utf8", shell: process.platform === "win32" }
  );
  if (pull.status !== 0) {
    console.error("Failed pulling Neon env from Vercel:", pull.stderr || pull.stdout);
    process.exit(1);
  }

  const envMap = {};
  for (const line of fs.readFileSync(tmpEnv, "utf8").split(/\r?\n/)) {
    const idx = line.indexOf("=");
    if (idx <= 0 || line.startsWith("#")) continue;
    const key = line.slice(0, idx).trim();
    let val = line.slice(idx + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    envMap[key] = val;
  }

  const dbUrl =
    envMap.DATABASE_URL_UNPOOLED ||
    envMap.POSTGRES_URL_NON_POOLING ||
    envMap.DATABASE_URL;

  if (!dbUrl) {
    console.error("No Neon database URL found in Vercel project env.");
    process.exit(1);
  }

  const prismaCli = path.join(cwd, "node_modules", "prisma", "build", "index.js");
  const mig = spawnSync(process.execPath, [prismaCli, "migrate", "deploy"], {
    cwd,
    stdio: "inherit",
    env: { ...process.env, DATABASE_URL: dbUrl },
  });

  if (mig.status !== 0) {
    process.exit(mig.status || 1);
  }
  console.log("Neon Prisma migrations applied cleanly.");
} finally {
  fs.rmSync(tmpEnv, { force: true });
}
