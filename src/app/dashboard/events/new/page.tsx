import { NewEventForm } from "@/components/photographer/NewEventForm";
import { getAppConfig } from "@/config/app";

export const dynamic = "force-dynamic";

export default function NewEventPage() {
  const config = getAppConfig();
  return (
    <NewEventForm
      defaultPriceNaira={Math.round(config.pricingDefaults.pricePerPhotoMinor / 100)}
      defaultCapNaira={Math.round(config.pricingDefaults.galleryCapMinor / 100)}
      platformFeePct={config.pricingDefaults.platformFeePct}
      processingFeeMinor={config.pricingDefaults.processingFeeMinor}
      currency={config.currency}
    />
  );
}
