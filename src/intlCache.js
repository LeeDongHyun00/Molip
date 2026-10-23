// Constructing Intl formatters is expensive (ICU data lookup), and task rows
// and calendar cells format dates on every render. Reuse one formatter per
// locale and option set. The option sets are fixed in code; only time zones
// vary per user, so the cap is a safety net rather than an LRU.
const MAX_ENTRIES = 256;
const dateTimeFormats = new Map();
const numberFormats = new Map();

function cached(cache, Formatter, locale, options) {
  const key = `${locale ?? ""}\u0000${options ? JSON.stringify(options) : ""}`;
  let formatter = cache.get(key);
  if (!formatter) {
    // Invalid locales or time zones throw here and are never cached.
    formatter = new Formatter(locale, options);
    if (cache.size >= MAX_ENTRIES) cache.clear();
    cache.set(key, formatter);
  }
  return formatter;
}

/**
 * @param {string | undefined} [locale]
 * @param {Intl.DateTimeFormatOptions} [options]
 */
export function dateTimeFormat(locale, options) {
  return cached(dateTimeFormats, Intl.DateTimeFormat, locale, options);
}

/**
 * @param {string | undefined} [locale]
 * @param {Intl.NumberFormatOptions} [options]
 */
export function numberFormat(locale, options) {
  return cached(numberFormats, Intl.NumberFormat, locale, options);
}
