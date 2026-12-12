import { NextResponse } from "next/server";
import { getAppConfig } from "@/config/app";
import { prisma } from "@/lib/db";
import { getProviderSummary } from "@/providers";

export async function GET() {
  const config = getAppConfig();
  let dbStatus: "ok" | "error" = "ok";

  try {
    await prisma.$queryRaw`SELECT 1`;
  } catch {
    dbStatus = "error";
  }

  const statusCode = dbStatus === "ok" ? 200 : 503;

  return NextResponse.json(
    {
      status: dbStatus === "ok" ? "ok" : "degraded",
      appName: config.appName,
      timestamp: new Date().toISOString(),
      database: dbStatus,
      providers: getProviderSummary(),
      policyVersion: config.privacyPolicyVersion,
    },
    { status: statusCode }
  );
}
