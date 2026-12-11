// A leaf without imports, because error reporting imports it too and any import
// here could lead back there and close a cycle. All callers share this object,
// so a g or y flag would carry lastIndex from one test() into the next.
export const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
