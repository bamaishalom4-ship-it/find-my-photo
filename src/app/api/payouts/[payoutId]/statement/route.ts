import { NextResponse } from "next/server";
import { toCsvLine } from "@/lib/analytics";
import { requirePhotographer } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { AppError, handleApiError } from "@/lib/errors";

export async function GET(
  request: Request,
  context: { params: Promise<{ payoutId: string }> }
) {
  try {
    const session = await requirePhotographer(request);
    const { payoutId } = await context.params;

    const payout = await prisma.payout.findFirst({
      where: {
        id: payoutId,
        ownerId: session.userId,
      },
    });

    if (!payout) {
      throw new AppError(404, "PAYOUT_NOT_FOUND", "Payout statement not found.");
    }

    const periodPurchases = await prisma.purchase.findMany({
      where: {
        event: { ownerId: session.userId },
        status: "PAID",
        paidAt: {
          gte: payout.periodStart,
          lte: payout.periodEnd,
        },
      },
      orderBy: { paidAt: "asc" },
      include: {
        event: { select: { title: true } },
      },
    });

    const lines: string[] = [
      toCsvLine(["Payout Statement", payout.reference]),
      toCsvLine(["Period Start (UTC)", payout.periodStart.toISOString()]),
      toCsvLine(["Period End (UTC)", payout.periodEnd.toISOString()]),
      toCsvLine(["Status", payout.status]),
      toCsvLine(["Paid At (UTC)", payout.paidAt ? payout.paidAt.toISOString() : ""]),
      toCsvLine(["Currency", payout.currency]),
      toCsvLine(["Gross (minor)", payout.grossInt]),
      toCsvLine(["Platform Fee (minor)", payout.platformFeeInt]),
      toCsvLine(["Net Payout (minor)", payout.netInt]),
      "",
      toCsvLine([
        "Purchase Reference",
        "Event",
        "Paid At (UTC)",
        "Gross (minor)",
        "Platform Fee (minor)",
        "Net (minor)",
        "Status",
      ]),
      ...periodPurchases.map((p) =>
        toCsvLine([
          p.reference,
          p.event.title,
          (p.paidAt ?? p.createdAt).toISOString(),
          p.amountInt,
          p.platformFeeInt,
          p.netInt,
          p.status,
        ])
      ),
    ];

    const csv = lines.join("\r\n") + "\r\n";
    const safeRef = payout.reference.replace(/[^a-zA-Z0-9_-]+/g, "_");

    return new NextResponse(csv, {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="payout-statement-${safeRef}.csv"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    return handleApiError(error, "GET /api/payouts/[payoutId]/statement");
  }
}
