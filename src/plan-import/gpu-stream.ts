import { translate as t } from "../i18nRuntime.js";

export interface TextChunk { choices: { delta: { content?: string | null }; finish_reason?: string | null }[] }

export async function deadline<T>(promise: Promise<T>, ms: number, message: string, signal: AbortSignal): Promise<T> {
  if (signal.aborted) throw signal.reason;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let cancel = () => {};
  try {
    return await Promise.race([promise, new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(message)), ms);
      cancel = () => reject(signal.reason);
      signal.addEventListener("abort", cancel, { once: true });
    })]);
  } finally { clearTimeout(timer); signal.removeEventListener("abort", cancel); }
}

export async function collectText(stream: AsyncIterable<TextChunk>, progress: (characters: number) => void, signal: AbortSignal, idleMs = 45_000): Promise<string> {
  const iterator = stream[Symbol.asyncIterator]();
  let text = "", finish: string | null | undefined;
  while (true) {
    const next = await deadline(iterator.next(), idleMs, t("AI 응답이 멈췄습니다. 다시 시도하거나 계획 요청문을 다른 AI에서 사용해 주세요."), signal);
    if (next.done) break;
    const choice = next.value.choices[0];
    text += choice?.delta.content ?? "";
    if (text.length > 16_000) throw Error(t("AI 초안이 너무 길어졌습니다. 더 작은 목표로 다시 시도해 주세요."));
    finish = choice?.finish_reason ?? finish;
    progress(text.length);
  }
  if (finish !== "stop" || !text.trim()) throw Error(t("AI가 초안을 끝까지 만들지 못했습니다. 내용을 줄여 다시 시도해 주세요."));
  return text;
}
