import { redirect } from "next/navigation";
import { PayoutsClient } from "@/components/photographer/PayoutsClient";
import { getAppConfig } from "@/config/app";
import { getPhotographerPayoutSummary } from "@/lib/analytics";
import { getServerSession } from "@/lib/auth";

export const dynamic = "force-dynamic";

export default async function PayoutsPage() {
  const session = await getServerSession();
  if (!session) redirect("/login");

  const summary = await getPhotographerPayoutSummary(session.userId);
  const config = getAppConfig();

  return (
    <PayoutsClient
      initialSummary={summary}
      payoutProviderMode={config.openDecisions.payoutProviderMode}
    />
  );
}
