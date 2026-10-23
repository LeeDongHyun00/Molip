import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import {
  configureI18nRuntime,
  getI18nRuntimeLocale,
  intlLocale,
  setI18nRuntimeLocale,
  translate,
} from "./i18nRuntime.js";
import { numberFormat } from "./intlCache.js";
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
setI18nRuntimeLocale(activeLocale);

let translationsLoaded = false;
let translationsFlight: Promise<void> | null = null;

/**
 * Loads the en/ja/zh-CN catalog as its own chunk. Korean renders directly from
 * the source strings, so Korean visitors never download translation data.
 * A failed load is not cached, so the next locale change retries it.
 */
export function loadTranslations(): Promise<void> {
  if (translationsLoaded) return Promise.resolve();
  translationsFlight ??= import("./locales")
    .then(({ messages }) => {
      configureI18nRuntime(messages, getI18nRuntimeLocale());
      translationsLoaded = true;
    })
    .finally(() => {
      translationsFlight = null;
    });
  return translationsFlight;
}

function translationsReady(locale: SupportedLocale): boolean {
  return locale === "ko" || translationsLoaded;
}

/** Resolves once `locale` can render translated text (immediately for ko). */
export function prepareLocale(
  locale: SupportedLocale = activeLocale,
): Promise<void> {
  return translationsReady(locale) ? Promise.resolve() : loadTranslations();
}

export function formatNumber(
  value: number,
  options?: Intl.NumberFormatOptions,
  locale: SupportedLocale = activeLocale,
): string {
  return numberFormat(intlLocale(locale), options).format(value);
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
  const requestedLocale = useRef<SupportedLocale>(activeLocale);

  const applyLocale = useCallback((nextLocale: SupportedLocale) => {
    activeLocale = nextLocale;
    setI18nRuntimeLocale(nextLocale);
    setLocaleState(nextLocale);
    updateDocumentLocale(nextLocale);
  }, []);

  // Switch only after the catalog is available so the UI never renders a mix
  // of languages. When several switches overlap, the latest request wins.
  const switchLocale = useCallback((nextLocale: SupportedLocale) => {
    requestedLocale.current = nextLocale;
    if (translationsReady(nextLocale)) {
      applyLocale(nextLocale);
      return;
    }
    const applyIfLatest = () => {
      if (requestedLocale.current === nextLocale) applyLocale(nextLocale);
    };
    loadTranslations().then(applyIfLatest, (error: unknown) => {
      console.error(error);
      // Untranslated strings fall back to Korean; keep the chosen locale so
      // dates, numbers, and the saved preference still follow it.
      applyIfLatest();
    });
  }, [applyLocale]);

  const setLocale = useCallback((nextLocale: SupportedLocale) => {
    try {
      window.localStorage.setItem(STORAGE_KEY, nextLocale);
    } catch {
      // The account preference remains authoritative when storage is blocked.
    }
    switchLocale(nextLocale);
  }, [switchLocale]);

  useEffect(() => {
    activeLocale = locale;
    setI18nRuntimeLocale(locale);
    updateDocumentLocale(locale);
  }, [locale]);

  useEffect(() => {
    const syncLocaleFromAnotherTab = (event: StorageEvent) => {
      if (event.key !== STORAGE_KEY) return;
      const nextLocale = localeFromLanguageTag(event.newValue);
      if (!nextLocale || nextLocale === requestedLocale.current) return;
      switchLocale(nextLocale);
    };
    window.addEventListener("storage", syncLocaleFromAnotherTab);
    return () => {
      window.removeEventListener("storage", syncLocaleFromAnotherTab);
    };
  }, [switchLocale]);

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
