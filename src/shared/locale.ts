export type Locale = 'zh' | 'en';

export const SUPPORTED_LOCALES: readonly Locale[] = ['zh', 'en'] as const;
export const DEFAULT_LOCALE: Locale = 'zh';
export const LOCALE_STORAGE_KEY = 'pqc-radar:locale';

/**
 * Normalizes a BCP-47 language tag (e.g. "zh-CN", "zh-Hant-TW", "en-US")
 * to a supported app locale, or returns null if unsupported.
 */
export function normalizeLocale(raw: string | null | undefined): Locale | null {
  if (!raw) return null;
  const tag = raw.trim().toLowerCase().replace(/_/g, '-');
  if (!tag) return null;
  const primary = tag.split('-')[0];
  if (primary === 'zh') return 'zh';
  if (primary === 'en') return 'en';
  return null;
}

/**
 * Matches the user's ordered browser language preferences against supported locales.
 * Iterates `languages` in priority order, then `fallbackLanguage`.
 * Falls back to `defaultLocale` (English by default for international visitors)
 * when none of the browser languages is explicitly supported.
 */
export function matchBrowserLocale(
  languages?: readonly string[] | null,
  fallbackLanguage?: string | null,
  defaultLocale: Locale = 'en'
): Locale {
  if (languages && languages.length > 0) {
    for (const candidate of languages) {
      const matched = normalizeLocale(candidate);
      if (matched) return matched;
    }
  }
  const fallbackMatched = normalizeLocale(fallbackLanguage);
  if (fallbackMatched) return fallbackMatched;
  return defaultLocale;
}

export function htmlLangFor(locale: Locale): string {
  return locale === 'zh' ? 'zh-CN' : 'en';
}
