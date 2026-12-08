import { appMessages } from "./app";
import { consentVersionMessages } from "./consentVersion";
import { coreMessages } from "./core";
import { introExampleMessages } from "./introExamples";
import { legalRevisionNoticeMessages } from "./legalRevisionNotice";
import { roadmapMessages } from "./roadmap";
import { taskMessages } from "./tasks";
import type { MessageSegment, SupportedLocale } from "./types";

interface NamedMessageSegment {
  name: string;
  messages: MessageSegment;
}

// Legal-page copy is excluded on purpose: LegalPage imports its own catalog so
// the long policy text ships only with the legal route.
const segments: NamedMessageSegment[] = [
  { name: "core", messages: coreMessages },
  { name: "app", messages: appMessages },
  { name: "intro-examples", messages: introExampleMessages },
  { name: "tasks", messages: taskMessages },
  { name: "roadmap", messages: roadmapMessages },
  { name: "legal-revision-notice", messages: legalRevisionNoticeMessages },
  { name: "consent-version", messages: consentVersionMessages },
];

type MessageCatalog = Record<
  Exclude<SupportedLocale, "ko">,
  Record<string, string>
>;

const translatedLocales = ["en", "ja", "zh-CN"] as const;

export function mergeMessageSegments(
  input: readonly NamedMessageSegment[],
): MessageCatalog {
  const merged: MessageCatalog = {
    en: {},
    ja: {},
    "zh-CN": {},
  };
  const owners: Record<(typeof translatedLocales)[number], Map<string, string>> = {
    en: new Map(),
    ja: new Map(),
    "zh-CN": new Map(),
  };

  for (const segment of input) {
    for (const locale of translatedLocales) {
      for (const [key, value] of Object.entries(segment.messages[locale])) {
        const existing = merged[locale][key];
        if (existing !== undefined && existing !== value) {
          const owner = owners[locale].get(key) ?? "unknown";
          throw new Error(
            `Conflicting ${locale} translation for "${key}" in `
              + `${owner} and ${segment.name}`,
          );
        }
        if (existing === undefined) {
          merged[locale][key] = value;
          owners[locale].set(key, segment.name);
        }
      }
    }
  }
  return merged;
}

export const messages: MessageCatalog = mergeMessageSegments(segments);
