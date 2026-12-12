import { notFound } from "next/navigation";
import { SharedPayClient } from "@/components/guest/SharedPayClient";
import { getAppConfig } from "@/config/app";
import { prisma } from "@/lib/db";

export const dynamic = "force-dynamic";

export default async function SharedPayPage({
  params,
}: {
  params: Promise<{ shareToken: string }>;
}) {
  const { shareToken } = await params;

  const purchase = await prisma.purchase.findUnique({
    where: { shareToken },
    include: {
      event: {
        select: {
          title: true,
          slug: true,
          owner: { select: { studioProfile: { select: { displayName: true } } } },
        },
      },
      _count: { select: { items: true } },
    },
  });

  if (!purchase) {
    notFound();
  }

  const expired = Boolean(
    purchase.status === "PENDING" &&
      purchase.payLaterExpiresAt &&
      purchase.payLaterExpiresAt <= new Date()
  );

  return (
    <SharedPayClient
      initial={{
        shareToken,
        purchase: {
          reference: purchase.reference,
          status: expired ? "EXPIRED" : purchase.status,
          payerType: purchase.payerType,
          itemCount: purchase._count.items,
          amountInt: purchase.amountInt,
          feeInt: purchase.feeInt,
          totalChargedInt: purchase.totalChargedInt,
          currency: purchase.currency,
          expiresAtIso: purchase.payLaterExpiresAt?.toISOString() ?? null,
        },
        event: {
          title: purchase.event.title,
          slug: purchase.event.slug,
          studioName:
            purchase.event.owner.studioProfile?.displayName ?? getAppConfig().appName,
        },
      }}
    />
  );
}
