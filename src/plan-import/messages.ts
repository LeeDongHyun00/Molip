import type { MessageValues } from "../locales/types";

type Translate = (source: string, values?: MessageValues) => string;

// plan.ts, goal.ts and the shared intake rules keep their Korean sentences:
// the same modules build model input and parser rules that tests pin. Their
// sentences that reach /import are translated where they are shown instead.
// These ones carry values, so the catalog cannot look them up as they are.
const SENTENCES_WITH_VALUES = [
  "{label}: 1~{max}자 이내로 입력해 주세요.",
  "숫자는 0~{max} 사이의 정수여야 합니다.",
  "원문의 숫자 또는 날짜({numbers})가 초안에 보이지 않습니다. 수량·기한을 원문과 비교해 보완해 주세요.",
  "AI가 계획 앞뒤에 덧붙인 설명 {count}줄은 할 일로 가져오지 않았습니다.",
  "직접 입력한 조건: {outcome} / 기간: {period} / 한 번에 쓸 시간: {minutes}",
  "목표는 {max}자 이내로 적어 주세요",
];

const PLACEHOLDER = /\\\{([a-zA-Z0-9_]+)\\\}/g;
const patterns = SENTENCES_WITH_VALUES.map((source) => {
  const names: string[] = [];
  const escaped = source.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const pattern = escaped.replace(PLACEHOLDER, (_, name: string) => {
    names.push(name);
    return "(.+?)";
  });
  return { source, names, pattern: new RegExp(`^${pattern}$`, "s") };
});

/** A value inside such a sentence: a field name, a preset or "{n}분". */
function shownValue(value: string, t: Translate): string {
  const minutes = /^(\d+)분$/.exec(value);
  return minutes ? t("{minutes}분", { minutes: minutes[1] }) : t(value);
}

/**
 * The sentence in the screen's language. Text that is not in the catalog,
 * such as a server message that is already translated, comes back as it is.
 */
export function localizeImportMessage(message: string, t: Translate): string {
  const direct = t(message);
  if (direct !== message) return direct;
  for (const { source, names, pattern } of patterns) {
    const match = pattern.exec(message);
    if (!match) continue;
    const values: MessageValues = {};
    names.forEach((name, index) => {
      values[name] = shownValue(match[index + 1], t);
    });
    return t(source, values);
  }
  return direct;
}
