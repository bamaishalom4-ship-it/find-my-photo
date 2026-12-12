import { en, type TranslationDictionary } from "./en";

export type SupportedLocale = "en" | "yo" | "ha" | "ig" | "pcm";

const dictionaries: Partial<Record<SupportedLocale, TranslationDictionary>> = {
  en,
};

export function getDictionary(locale: SupportedLocale = "en"): TranslationDictionary {
  return dictionaries[locale] ?? en;
}

type DotPaths<T, Prefix extends string = ""> = {
  [K in keyof T & string]: T[K] extends string
    ? `${Prefix}${K}`
    : DotPaths<T[K], `${Prefix}${K}.`>;
}[keyof T & string];

export type TranslationKey = DotPaths<TranslationDictionary>;

export function t(
  key: TranslationKey,
  vars?: Record<string, string | number>,
  locale: SupportedLocale = "en"
): string {
  const dict = getDictionary(locale);
  const parts = key.split(".");
  let current: unknown = dict;
  for (const part of parts) {
    if (current && typeof current === "object" && part in current) {
      current = (current as Record<string, unknown>)[part];
    } else {
      return key;
    }
  }
  let value = typeof current === "string" ? current : key;
  if (vars) {
    for (const [k, v] of Object.entries(vars)) {
      value = value.replaceAll(`{${k}}`, String(v));
    }
  }
  return value;
}
