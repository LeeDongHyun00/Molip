export type SupportedLocale = "ko" | "en" | "ja" | "zh-CN";

export type MessageValues = Record<string, string | number>;

export type MessageSegment = Record<
  Exclude<SupportedLocale, "ko">,
  Record<string, string>
>;
