import { translate as t } from "./i18n";

// Shared by the workspace and the lazily loaded auth screens so a rejection
// that is not an Error reads the same, translated fallback on both.
export function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return t("알 수 없는 오류가 발생했습니다.");
}
