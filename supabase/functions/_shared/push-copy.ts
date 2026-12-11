/**
 * The text of a reminder notification. The Edge Function cannot read the web
 * catalogs in src/locales, so the few strings a reminder needs live here,
 * keyed by their Korean text like the web catalogs. api_test.ts checks that
 * every locale has every key with the same placeholders.
 */

import type { SupportedLocale } from "./validation.ts";

export const PUSH_MESSAGE_KEYS = [
  "몰입",
  "{time}에 시작해요",
  "지금 시작할 시간이에요",
  "{time}에 시작하는 할 일이 있어요",
  "지금 시작하는 할 일이 있어요",
] as const;

export type PushMessageKey = (typeof PUSH_MESSAGE_KEYS)[number];

export const pushMessages: Record<
  Exclude<SupportedLocale, "ko">,
  Record<PushMessageKey, string>
> = {
  en: {
    "몰입": "Molip",
    "{time}에 시작해요": "Starts at {time}",
    "지금 시작할 시간이에요": "Time to start",
    "{time}에 시작하는 할 일이 있어요": "You have a task starting at {time}",
    "지금 시작하는 할 일이 있어요": "A task is starting now",
  },
  ja: {
    "몰입": "Molip",
    "{time}에 시작해요": "{time}に開始",
    "지금 시작할 시간이에요": "開始の時間です",
    "{time}에 시작하는 할 일이 있어요": "{time}に始まるタスクがあります",
    "지금 시작하는 할 일이 있어요": "今から始まるタスクがあります",
  },
  "zh-CN": {
    "몰입": "Molip",
    "{time}에 시작해요": "{time} 开始",
    "지금 시작할 시간이에요": "该开始了",
    "{time}에 시작하는 할 일이 있어요": "有一项任务将在 {time} 开始",
    "지금 시작하는 할 일이 있어요": "有一项任务现在开始",
  },
};

export function pushMessage(
  locale: SupportedLocale,
  key: PushMessageKey,
  values: Record<string, string> = {},
): string {
  const template = locale === "ko" ? key : pushMessages[locale][key];
  return template.replace(
    /\{([a-zA-Z0-9_]+)\}/g,
    (placeholder, name: string) => values[name] ?? placeholder,
  );
}

/** One reminder as the database describes it (internal dispatch contract). */
export interface ReminderCopyInput {
  task_id: string;
  locale: SupportedLocale;
  time_zone: string;
  /** Null when the user hides task titles in notifications. */
  title: string | null;
  starts_at: string;
  offset_minutes: number;
}

/** The decrypted payload public/sw.js shows. */
export interface ReminderNotification {
  v: 1;
  title: string;
  body: string;
  tag: string;
  url: string;
  lang: SupportedLocale;
}

/** The task's start time on the user's clock, in the user's language. */
export function startTimeText(
  startsAt: string,
  locale: SupportedLocale,
  timeZone: string,
): string {
  const date = new Date(startsAt);
  const options = { hour: "numeric", minute: "2-digit" } as const;
  try {
    return new Intl.DateTimeFormat(locale, { ...options, timeZone }).format(
      date,
    );
  } catch {
    // The database computes a zone it does not know as UTC. A few names it
    // knows are unknown to Intl (such as posixrules), so they do the same.
    return new Intl.DateTimeFormat(locale, { ...options, timeZone: "UTC" })
      .format(date);
  }
}

export function reminderNotification(
  input: ReminderCopyInput,
): ReminderNotification {
  const { locale } = input;
  const startsNow = input.offset_minutes === 0;
  const time = () => ({
    time: startTimeText(input.starts_at, locale, input.time_zone),
  });
  return {
    v: 1,
    title: input.title ?? pushMessage(locale, "몰입"),
    body: input.title === null
      ? startsNow
        ? pushMessage(locale, "지금 시작하는 할 일이 있어요")
        : pushMessage(locale, "{time}에 시작하는 할 일이 있어요", time())
      : startsNow
      ? pushMessage(locale, "지금 시작할 시간이에요")
      : pushMessage(locale, "{time}에 시작해요", time()),
    // A later reminder for the same task replaces the earlier notification.
    tag: `task-${input.task_id}`,
    url: "/today",
    lang: locale,
  };
}
