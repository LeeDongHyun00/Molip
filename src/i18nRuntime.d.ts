import type {
  MessageValues,
  SupportedLocale,
} from "./locales/types";

type RuntimeMessages = Record<
  Exclude<SupportedLocale, "ko">,
  Record<string, string>
>;

export function configureI18nRuntime(
  messages: RuntimeMessages,
  locale?: SupportedLocale,
): void;
export function setI18nRuntimeLocale(locale: SupportedLocale): void;
export function getI18nRuntimeLocale(): SupportedLocale;
export function interpolate(template: string, values?: MessageValues): string;
export function translate(source: string, values?: MessageValues): string;
export function intlLocale(locale?: SupportedLocale): string;
