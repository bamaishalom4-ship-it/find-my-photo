import { redirect } from "next/navigation";
import { getServerSession } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { formatMinorCurrency } from "@/lib/money";

export const dynamic = "force-dynamic";

export default async function PayoutsPage() {
  const session = await getServerSession();
  if (!session) redirect("/login");

  const [paidNet, payouts, studio] = await Promise.all([
    prisma.purchase.aggregate({
      where: { event: { ownerId: session.userId }, status: "PAID" },
      _sum: { netInt: true },
    }),
    prisma.payout.findMany({
      where: { ownerId: session.userId },
      orderBy: { createdAt: "desc" },
      take: 20,
    }),
    prisma.studioProfile.findUnique({ where: { userId: session.userId } }),
  ]);

  const paidOutMinor = payouts
    .filter((p) => p.status === "PAID")
    .reduce((sum, p) => sum + p.netInt, 0);
  const availableMinor = Math.max(0, (paidNet._sum.netInt ?? 0) - paidOutMinor);

  return (
    <div>
      <div className="mb-5">
        <h1 className="text-[28px]">Payouts</h1>
        <p className="mt-1 text-sm text-mute">Net earnings after platform fees.</p>
      </div>

      <div className="mb-5 grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div className="surface-card p-4">
          <div className="text-xs text-mute">Available</div>
          <div className="mt-1 font-serif text-[26px] font-semibold">
            {formatMinorCurrency(availableMinor)}
          </div>
        </div>
        <div className="surface-card p-4">
          <div className="text-xs text-mute">Pending (clearing)</div>
          <div className="mt-1 font-serif text-[26px] font-semibold">
            {formatMinorCurrency(0)}
          </div>
        </div>
        <div className="surface-card p-4">
          <div className="text-xs text-mute">Paid out all time</div>
          <div className="mt-1 font-serif text-[26px] font-semibold">
            {formatMinorCurrency(paidOutMinor)}
          </div>
        </div>
      </div>

      <div className="surface-card p-5">
        <h2 className="text-base">Payout method</h2>
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-sm">
          <div>
            <div className="font-semibold">
              {studio?.payoutBankName
                ? `${studio.payoutBankName} ${studio.payoutAccountMasked ?? ""}`
                : "No payout account configured yet"}
            </div>
            <div className="text-xs text-mute">
              {studio?.payoutAccountName
                ? `${studio.payoutAccountName} · ${studio.payoutVerified ? "verified" : "unverified"}`
                : "Payout account verification and statements arrive in Phase 5."}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
