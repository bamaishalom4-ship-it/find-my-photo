import { CSRF_COOKIE, CSRF_HEADER } from "@/config/app";

export function readClientCookie(name: string): string | null {
  if (typeof document === "undefined") return null;
  for (const part of document.cookie.split(";")) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    if (part.slice(0, idx).trim() === name) {
      return decodeURIComponent(part.slice(idx + 1).trim());
    }
  }
  return null;
}

export function getCsrfHeaders(extra?: Record<string, string>): Record<string, string> {
  const csrf = readClientCookie(CSRF_COOKIE);
  return {
    ...(extra ?? {}),
    ...(csrf ? { [CSRF_HEADER]: csrf } : {}),
  };
}
