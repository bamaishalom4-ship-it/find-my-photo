const CURRENCY_SYMBOLS: Record<string, string> = {
  NGN: "₦",
  USD: "$",
  GBP: "£",
  EUR: "€",
  GHS: "GH₵",
  KES: "KSh ",
  ZAR: "R",
};

/**
 * Formats an integer amount in the smallest currency unit (e.g. kobo for NGN)
 * with currency symbol and thousands separators. Never uses floating-point arithmetic
 * for monetary calculations; divides strictly for display.
 */
export function formatMinorCurrency(amountMinor: number, currency = "NGN"): string {
  if (!Number.isInteger(amountMinor)) {
    throw new Error("Currency amounts must be integers in the smallest currency unit.");
  }
  const symbol = CURRENCY_SYMBOLS[currency.toUpperCase()] ?? `${currency.toUpperCase()} `;
  const sign = amountMinor < 0 ? "-" : "";
  const abs = Math.abs(amountMinor);
  const major = Math.floor(abs / 100);
  const minor = abs % 100;
  const majorFormatted = major.toLocaleString("en-NG");
  if (minor === 0) {
    return `${sign}${symbol}${majorFormatted}`;
  }
  return `${sign}${symbol}${majorFormatted}.${String(minor).padStart(2, "0")}`;
}
