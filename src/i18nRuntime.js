const supportedLocales = new Set(["ko", "en", "ja", "zh-CN"]);
const intlLocales = {
  ko: "ko-KR",
  en: "en-US",
  ja: "ja-JP",
  "zh-CN": "zh-CN",
};

let activeLocale = "ko";
let messages = {
  en: {},
  ja: {},
  "zh-CN": {},
};

export function interpolate(template, values) {
  if (!values) return template;
  return template.replace(/\{([a-zA-Z0-9_]+)\}/g, (match, key) =>
    Object.prototype.hasOwnProperty.call(values, key)
      ? String(values[key])
      : match
  );
}

export function configureI18nRuntime(nextMessages, locale = activeLocale) {
  messages = nextMessages;
  setI18nRuntimeLocale(locale);
}

export function setI18nRuntimeLocale(locale) {
  activeLocale = supportedLocales.has(locale) ? locale : "ko";
}

export function getI18nRuntimeLocale() {
  return activeLocale;
}

export function translate(source, values) {
  const translated = activeLocale === "ko"
    ? source
    : messages[activeLocale]?.[source] ?? source;
  return interpolate(translated, values);
}

export function intlLocale(locale = activeLocale) {
  return intlLocales[locale] ?? intlLocales.ko;
}
