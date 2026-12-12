import fs from "node:fs";
import path from "node:path";
import net from "node:net";
import { spawnSync } from "node:child_process";
import EmbeddedPostgres from "embedded-postgres";

export function isPortOpen(port, host = "127.0.0.1") {
  return new Promise((resolve) => {
    const socket = net.createConnection({ port, host });
    socket.once("connect", () => {
      socket.destroy();
      resolve(true);
    });
    socket.once("error", () => {
      socket.destroy();
      resolve(false);
    });
  });
}

function findPgCtlBinary() {
  const candidates = [
    path.resolve(
      process.cwd(),
      "node_modules",
      "@embedded-postgres",
      "windows-x64",
      "native",
      "bin",
      "pg_ctl.exe"
    ),
    path.resolve(
      process.cwd(),
      "node_modules",
      "@embedded-postgres",
      "linux-x64",
      "native",
      "bin",
      "pg_ctl"
    ),
    path.resolve(
      process.cwd(),
      "node_modules",
      "@embedded-postgres",
      "darwin-arm64",
      "native",
      "bin",
      "pg_ctl"
    ),
    path.resolve(
      process.cwd(),
      "node_modules",
      "@embedded-postgres",
      "darwin-x64",
      "native",
      "bin",
      "pg_ctl"
    ),
  ];
  return candidates.find((p) => fs.existsSync(p)) ?? null;
}

export async function stopEmbeddedPostgres(handle) {
  if (!handle || !handle.pg) return;
  const pgCtl = findPgCtlBinary();
  if (pgCtl && handle.dataDir) {
    spawnSync(pgCtl, ["-D", handle.dataDir, "stop", "-m", "immediate"], {
      stdio: "ignore",
      timeout: 10000,
    });
  }
  if (handle.pg.process && !handle.pg.process.killed) {
    try {
      handle.pg.process.kill("SIGTERM");
    } catch {
      try {
        handle.pg.process.kill();
      } catch {
        // already stopped
      }
    }
  }
  handle.pg.process = undefined;
  // Wait briefly for OS file handles to release
  await new Promise((r) => setTimeout(r, 300));
  if (handle.persistent === false && handle.dataDir) {
    fs.rmSync(handle.dataDir, { recursive: true, force: true });
  }
}

export async function startEmbeddedPostgres({
  dataDir = path.resolve(process.cwd(), ".data/pg"),
  port = Number(process.env.EMBEDDED_POSTGRES_PORT || 5439),
  dbName = "find_my_photos",
  persistent = true,
} = {}) {
  if (await isPortOpen(port)) {
    return { pg: null, alreadyRunning: true, port, dbName, dataDir, persistent };
  }

  fs.mkdirSync(path.dirname(dataDir), { recursive: true });

  const pg = new EmbeddedPostgres({
    databaseDir: dataDir,
    user: "postgres",
    password: "postgres",
    port,
    persistent,
    onLog: () => {},
    onError: (msg) => {
      const text = String(msg);
      if (text.toLowerCase().includes("fatal") || text.toLowerCase().includes("error")) {
        console.error("[embedded-postgres]", text.trim());
      }
    },
  });

  const pgVersionFile = path.join(dataDir, "PG_VERSION");
  if (!fs.existsSync(pgVersionFile)) {
    await pg.initialise();
  }

  await pg.start();

  try {
    await pg.createDatabase(dbName);
  } catch (err) {
    const msg = String(err?.message ?? err);
    if (!msg.toLowerCase().includes("already exists")) {
      throw err;
    }
  }

  return { pg, alreadyRunning: false, port, dbName, dataDir, persistent };
}

if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(import.meta.filename)
) {
  const port = Number(process.env.EMBEDDED_POSTGRES_PORT || 5439);
  const handle = await startEmbeddedPostgres({ port });
  if (handle.alreadyRunning) {
    console.log(`PostgreSQL is already listening on 127.0.0.1:${port}`);
    process.exit(0);
  }
  console.log(`Embedded PostgreSQL running on 127.0.0.1:${port} (db: find_my_photos)`);
  const shutdown = async () => {
    await stopEmbeddedPostgres(handle);
    process.exit(0);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}
