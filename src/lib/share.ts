import { getAppConfig } from "@/config/app";
import { getMessageProvider } from "@/providers";

export function buildEventUrl(slug: string): string {
  const base = getAppConfig().appUrl.replace(/\/+$/, "");
  return `${base}/e/${slug}`;
}

export function buildWhatsAppEventMessage(params: {
  title: string;
  url: string;
  pin?: string | null;
}): string {
  const lines = [
    `Hello! Find your photos from ${params.title}.`,
    "1. Open the link",
    "2. Take a quick selfie",
    "3. Pick the photos you want",
  ];
  if (params.pin) {
    lines.push(`PIN: ${params.pin}`);
  }
  lines.push("", params.url);
  return lines.join("\n");
}

export function buildEventWhatsAppShareUrl(params: {
  title: string;
  url: string;
  pin?: string | null;
}): string {
  const msg = buildWhatsAppEventMessage(params);
  return getMessageProvider().buildWhatsAppShareUrl(msg);
}
