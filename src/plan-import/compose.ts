import { assessGoal, composeGoal, type IntakeField, type IntakeQuestion } from "../../supabase/functions/_shared/plan-draft/intake";

/** What the goal composer holds. Empty means not answered; "미정" is an explicit "don't know". */
export interface ComposerInput {
  goal: string;
  outcome: string;
  /** Minutes per session from the basic-draft form ("10" … "60", "미정"). */
  minutes: string;
  /** 언제까지: a preset, free text, or "미정". */
  horizon: string;
  /** 쓸 수 있는 시간: an intake option, free text, or "미정". */
  availability: string;
}
export const UNKNOWN = "미정";

/** The intake questions, with their options, independent of any goal text. */
export const INTAKE_QUESTIONS: Record<IntakeField, IntakeQuestion> = Object.fromEntries(
  assessGoal("").questions.map((question) => [question.id, question]),
) as Record<IntakeField, IntakeQuestion>;

/** Composer chips are intake answers given up front. "미정" declines a value. */
export function composerAnswers(input: ComposerInput): Partial<Record<IntakeField, string>> {
  const answers: Partial<Record<IntakeField, string>> = {};
  for (const [field, value] of [["period", input.horizon], ["availability", input.availability]] as const) {
    const text = value.trim();
    if (text) answers[field] = text === UNKNOWN ? "" : text;
  }
  return answers;
}

/**
 * The text sent to the server AI. Fields in `declined` that the composer left
 * blank are sent as 미정 ("답변 반영해 만들기"); other blank fields are left out.
 * `missing` lists conditions the text still lacks and nobody has answered,
 * which the intake step asks about before any generation is spent.
 */
export function serverGoalRequest(input: ComposerInput, declined: IntakeField[] = []): { text: string; missing: IntakeField[] } {
  const answers = composerAnswers(input);
  const lines = [input.goal.trim()];
  if (input.outcome.trim()) lines.push(`원하는 결과: ${input.outcome.trim()}`);
  // The basic-draft time field only fills in when the composer has no answer.
  if (answers.availability === undefined && input.minutes && input.minutes !== UNKNOWN) lines.push(`한 번에 쓸 시간: ${input.minutes}${/^\d+$/.test(input.minutes) ? "분" : ""}`);
  const original = lines.filter(Boolean).join("\n");
  if (!original) return { text: "", missing: [] };
  const text = composeGoal(original, { ...Object.fromEntries(declined.map((field) => [field, ""])), ...answers });
  const missing = assessGoal(text).missing.filter((field) => answers[field] === undefined && !declined.includes(field));
  return { text, missing };
}

/** "2026-01-10" as "1월 10일", the way the review summary shows dates. */
export function shortDate(iso: string | null | undefined): string {
  const match = iso?.match(/^\d{4}-(\d{2})-(\d{2})$/);
  return match ? `${Number(match[1])}월 ${Number(match[2])}일` : "";
}
