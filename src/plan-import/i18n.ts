import {
  getI18nRuntimeLocale,
  interpolate,
  translate as sharedTranslate,
} from "../i18nRuntime.js";
import type { MessageSegment, MessageValues } from "../locales/types";

/**
 * The /import copy, which only this route shows. ImportPage hands it over
 * (src/locales/planImport.ts) instead of this module importing it, so the
 * extension panel, which renders PlanImporter in Korean, bundles no
 * translation data.
 */
let routeMessages: MessageSegment | null = null;

export function registerImportMessages(messages: MessageSegment): void {
  routeMessages = messages;
}

/**
 * Like the shared `translate`, with the route's own catalog first. Strings
 * other screens also show, such as API errors, still come from the shared
 * catalog; so does every string before the route registers its own.
 */
export function translate(source: string, values?: MessageValues): string {
  const locale = getI18nRuntimeLocale();
  const own = locale === "ko" ? undefined : routeMessages?.[locale]?.[source];
  return own === undefined
    ? sharedTranslate(source, values)
    : interpolate(own, values);
}
