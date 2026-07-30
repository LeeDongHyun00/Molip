import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";

import {
  configureI18nRuntime,
  intlLocale,
  setI18nRuntimeLocale,
  translate,
} from "./i18nRuntime.js";
import { messages } from "./locales";
import type { SupportedLocale } from "./locales/types";

export type { MessageSegment, MessageValues, SupportedLocale } from "./locales/types";
export { intlLocale, translate };

const STORAGE_KEY = "molip.locale";

export const supportedLocales = [
  { value: "ko", label: "한국어", intl: "ko-KR", og: "ko_KR" },
  { value: "en", label: "English", intl: "en-US", og: "en_US" },
  { value: "ja", label: "日本語", intl: "ja-JP", og: "ja_JP" },
  { value: "zh-CN", label: "简体中文", intl: "zh-CN", og: "zh_CN" },
] as const satisfies readonly {
  value: SupportedLocale;
  label: string;
  intl: string;
  og: string;
}[];

const localeDetails = Object.fromEntries(
  supportedLocales.map((locale) => [locale.value, locale]),
) as Record<SupportedLocale, (typeof supportedLocales)[number]>;

function localeFromLanguageTag(value: string | null | undefined): SupportedLocale | null {
  const normalized = value?.trim().replaceAll("_", "-").toLowerCase();
  if (!normalized) return null;
  if (
    normalized === "zh"
    || normalized.startsWith("zh-cn")
    || normalized.startsWith("zh-sg")
    || normalized.startsWith("zh-hans")
  ) {
    return "zh-CN";
  }
  if (normalized === "ko" || normalized.startsWith("ko-")) return "ko";
  if (normalized === "ja" || normalized.startsWith("ja-")) return "ja";
  if (normalized === "en" || normalized.startsWith("en-")) return "en";
  return null;
}

export function normalizeLocale(
  value: string | null | undefined,
  fallback: SupportedLocale = "ko",
): SupportedLocale {
  return localeFromLanguageTag(value) ?? fallback;
}

export function detectPreferredLocale(): SupportedLocale {
  if (typeof window === "undefined") return "ko";

  const requested = new URLSearchParams(window.location.search).get("lang");
  const fromQuery = localeFromLanguageTag(requested);
  if (fromQuery) return fromQuery;

  try {
    const fromStorage = localeFromLanguageTag(window.localStorage.getItem(STORAGE_KEY));
    if (fromStorage) return fromStorage;
  } catch {
    // Private browsing or hardened storage settings can make localStorage fail.
  }

  for (const language of navigator.languages ?? [navigator.language]) {
    const locale = localeFromLanguageTag(language);
    if (locale) return locale;
  }
  return "ko";
}

let activeLocale: SupportedLocale = detectPreferredLocale();
configureI18nRuntime(messages, activeLocale);

export function formatNumber(
  value: number,
  options?: Intl.NumberFormatOptions,
  locale: SupportedLocale = activeLocale,
): string {
  return new Intl.NumberFormat(intlLocale(locale), options).format(value);
}

function updateDocumentLocale(locale: SupportedLocale) {
  if (typeof document === "undefined") return;
  const details = localeDetails[locale];
  document.documentElement.lang = locale;
  document.documentElement.dir = "ltr";
  document.querySelector<HTMLMetaElement>('meta[property="og:locale"]')
    ?.setAttribute("content", details.og);
}

interface I18nContextValue {
  locale: SupportedLocale;
  intlLocale: string;
  setLocale(locale: SupportedLocale): void;
  t: typeof translate;
}

const defaultContext: I18nContextValue = {
  locale: activeLocale,
  intlLocale: intlLocale(activeLocale),
  setLocale: () => {},
  t: translate,
};

const I18nContext = createContext<I18nContextValue>(defaultContext);

export function I18nProvider({ children }: { children: ReactNode }) {
  const [locale, setLocaleState] = useState<SupportedLocale>(activeLocale);

  const setLocale = useCallback((nextLocale: SupportedLocale) => {
    activeLocale = nextLocale;
    setI18nRuntimeLocale(nextLocale);
    setLocaleState(nextLocale);
    try {
      window.localStorage.setItem(STORAGE_KEY, nextLocale);
    } catch {
      // The account preference remains authoritative when storage is blocked.
    }
    updateDocumentLocale(nextLocale);
  }, []);

  useEffect(() => {
    activeLocale = locale;
    setI18nRuntimeLocale(locale);
    updateDocumentLocale(locale);
  }, [locale]);

  useEffect(() => {
    const syncLocaleFromAnotherTab = (event: StorageEvent) => {
      if (event.key !== STORAGE_KEY) return;
      const nextLocale = localeFromLanguageTag(event.newValue);
      if (!nextLocale || nextLocale === activeLocale) return;
      activeLocale = nextLocale;
      setI18nRuntimeLocale(nextLocale);
      setLocaleState(nextLocale);
      updateDocumentLocale(nextLocale);
    };
    window.addEventListener("storage", syncLocaleFromAnotherTab);
    return () => {
      window.removeEventListener("storage", syncLocaleFromAnotherTab);
    };
  }, []);

  const value = useMemo<I18nContextValue>(() => ({
    locale,
    intlLocale: intlLocale(locale),
    setLocale,
    t: translate,
  }), [locale, setLocale]);

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nContextValue {
  return useContext(I18nContext);
}
