import { useEffect, useRef, useState } from "react";
import { assertInput, emptyTask, MAX_AI_CHARS, parsePlan, PLAN_PROMPT, SAMPLE_PLAN, validatePlan, type Plan, type ParseResult } from "./plan";
import "./import.css";
import { buildGoalDraft, EMPTY_BRIEF, goalExamples, goalWarnings, needsGoalDetails, validateBrief, type GoalBrief } from "./goal";
import type { IntakeField, IntakeQuestion } from "../../supabase/functions/_shared/plan-draft/intake";
import { INTAKE_QUESTIONS, serverGoalRequest, UNKNOWN, type ComposerInput } from "./compose";
import type { GeneratedPlan, PlanDraftAnalysis, PlanGenerationStatus } from "../api";
import { intlLocale, useI18n } from "../i18n";
import { dateTimeFormat } from "../intlCache.js";
import { translate as t } from "./i18n";
import { localizeImportMessage } from "./messages";
import { IMPORT_LIMITS, TASK_ESTIMATE_MINUTES, TASK_PRIORITY } from "../../supabase/functions/_shared/data-contract";

const Icon = {
  arrow: <svg className="pi-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 12h14" /><path d="M13 6l6 6-6 6" /></svg>,
  copy: <svg className="pi-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="9" y="9" width="12" height="12" rx="2.5" /><path d="M5 15V5a2 2 0 0 1 2-2h10" /></svg>,
  check: <svg className="pi-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 12l5 5L20 7" /></svg>,
  plus: <svg className="pi-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 5v14" /><path d="M5 12h14" /></svg>,
  chevron: <svg className="pi-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6" /></svg>,
  file: <svg className="pi-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z" /><path d="M14 3v6h6" /></svg>,
  close: <svg className="pi-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12" /><path d="M18 6L6 18" /></svg>,
  download: <svg className="pi-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 3v12" /><path d="M7 10l5 5 5-5" /><path d="M4 19h16" /></svg>,
  spark: <svg width="44" height="44" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 3l1.8 4.6L18 9.4l-4.2 1.8L12 16l-1.8-4.8L6 9.4l4.2-1.8z" /><path d="M19 15l.8 2 2 .8-2 .8-.8 2-.8-2-2-.8 2-.8z" /></svg>,
  back: <svg className="pi-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M19 12H5" /><path d="M11 6l-6 6 6 6" /></svg>,
  // Same vector as /assets/figma/brand-mark.svg, the mark on the main site.
  // Inlined because the Chrome extension has no access to that asset path.
  logo: <svg width="20" height="20" viewBox="0 0 20 20" fill="none" aria-hidden="true"><path d="M4.16667 2.5H7.08333C8.23333 2.5 9.16667 3.43333 9.16667 4.58333V6.83333C9.16667 8.05 9.725 9.2 10.6833 9.95L11 10.2L10.6833 10.45C9.725 11.2 9.16667 12.35 9.16667 13.5667V15.4167C9.16667 16.5667 8.23333 17.5 7.08333 17.5H4.16667C3.25 17.5 2.5 16.75 2.5 15.8333V4.16667C2.5 3.25 3.25 2.5 4.16667 2.5Z" fill="#18181A" /><path d="M16.25 2.5H13.9167C12.675 2.5 11.6667 3.50833 11.6667 4.75V6.75C11.6667 8.01667 11.0833 9.20833 10.0833 9.98333L9.8 10.2L10.0833 10.4167C11.0833 11.1917 11.6667 12.3833 11.6667 13.65V15.25C11.6667 16.4917 12.675 17.5 13.9167 17.5H16.25C16.9417 17.5 17.5 16.9417 17.5 16.25V3.75C17.5 3.05833 16.9417 2.5 16.25 2.5Z" fill="#18181A" /></svg>,
};

async function writeClipboard(text: string) {
  try { await navigator.clipboard.writeText(text); return true; } catch { /* fall back below */ }
  const area = document.createElement("textarea");
  area.value = text; area.setAttribute("readonly", ""); area.style.position = "fixed"; area.style.opacity = "0";
  document.body.append(area); area.select();
  try { return document.execCommand("copy"); } catch { return false; } finally { area.remove(); }
}

export interface ImportResult { url: string; label: string }
/** Server-side generation. Absent when the server or the user cannot use it. */
export interface ServerAi {
  status: PlanGenerationStatus | null;
  accept(): Promise<void>;
  generate(goal: string, requestKey: string): Promise<GeneratedPlan>;
  /** Deletes the consent; the route reads the status again afterwards. */
  withdraw?(): Promise<void>;
}
export type ImportMode = "goal" | "import";
const SERVER_GOAL_CHARS = 2400;
const BASIC_GOAL_CHARS = 120;
// Every priority the server accepts, from none to urgent, in order.
const PRIORITIES = Array.from({ length: TASK_PRIORITY.max - TASK_PRIORITY.min + 1 }, (_, index) => TASK_PRIORITY.min + index);
/** "2026-01-10" as a month and day in `locale`, as the review summary shows dates. */
function monthDay(iso: string | null | undefined, locale: string): string {
  if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return "";
  const date = new Date(`${iso}T00:00:00Z`);
  return Number.isNaN(date.getTime()) ? "" : dateTimeFormat(locale, { month: "long", day: "numeric", timeZone: "UTC" }).format(date);
}
interface Props {
  extension?: boolean;
  incoming?: Plan | null;
  onSave: (plan: Plan, requestId: string) => Promise<ImportResult>;
  account?: string;
  login?: () => void;
  authError?: string;
  saveUnavailableReason?: string;
  refreshConnection?: () => void;
  serverAi?: ServerAi;
  /** "import" opens the paste view first, for links that mean "가져오기". */
  initialMode?: ImportMode;
}
interface ChipGroup {
  id: string;
  label: string;
  hint?: string;
  value: string;
  presets: [string, string][];
  onPick: (value: string) => void;
  /** Free-text answer for the same field, shown by the "직접 입력" chip. */
  custom?: { field: IntakeField; placeholder: string; maxLength: number };
  flagged?: boolean;
}
export default function PlanImporter({ extension = false, incoming, onSave, account, login, authError, saveUnavailableReason, refreshConnection, serverAi, initialMode = "goal" }: Props) {
  // The extension has no server AI; never offer it there even if passed.
  const ai = extension ? undefined : serverAi;
  // `t` reads the route's catalog; useI18n only keeps the screen in step with
  // a locale change.
  const { locale: screenLocale } = useI18n();
  // The extension panel loads no translation catalog. It stays Korean
  // throughout instead of mixing in dates formatted for the browser language.
  const locale = extension ? "ko" : screenLocale;
  const shown = (message: string) => localizeImportMessage(message, t);
  const shownPrompt = (question?: IntakeQuestion) => question && t(question.prompt);
  const verdictLabel: Record<PlanDraftAnalysis["feasibility"], string> = { feasible: t("할 수 있어요"), tight: t("빠듯해요"), infeasible: t("기간 안에 어려워요") };
  const minuteOptions: [string, string][] = [["10", t("한 번에 {minutes}분", { minutes: 10 })], ["20", t("한 번에 {minutes}분", { minutes: 20 })], ["30", t("한 번에 {minutes}분", { minutes: 30 })], ["60", t("한 번에 1시간")]];
  // Preset values stay as written: they go to the server AI with the goal.
  const toPresets = (options: string[]): [string, string][] => options.map(option => [option, t(option)]);
  const [mode, setMode] = useState<ImportMode>(initialMode);
  const [goal, setGoal] = useState("");
  const [source, setSource] = useState("");
  const [brief, setBrief] = useState<GoalBrief>({ ...EMPTY_BRIEF });
  const [availability, setAvailability] = useState("");
  const [customOpen, setCustomOpen] = useState<Record<IntakeField, boolean>>({ availability: false, period: false });
  const [altPanel, setAltPanel] = useState<"device" | "basic" | null>(null);
  const [result, setResult] = useState<ParseResult | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [busyKind, setBusyKind] = useState<"server" | "gpu" | null>(null);
  const [saving, setSaving] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [progress, setProgress] = useState<number | undefined>(0);
  const [elapsed, setElapsed] = useState(0);
  const [gpuStatus, setGpuStatus] = useState(() => t("GPU 사용 가능 여부를 확인하고 있습니다"));
  const [gpuAvailable, setGpuAvailable] = useState(false);
  const [allowGpu, setAllowGpu] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [copied, setCopied] = useState(false);
  const [saved, setSaved] = useState<ImportResult | null>(null);
  const [analysis, setAnalysis] = useState<PlanDraftAnalysis | null>(null);
  // Intake questions flag composer fields; the answers are the composer chips.
  const [intakeQuestions, setIntakeQuestions] = useState<IntakeQuestion[]>([]);
  const [intakeAnswered, setIntakeAnswered] = useState(false);
  const [resolvedGoal, setResolvedGoal] = useState<string | null>(null);
  const intake = useRef<HTMLElement>(null);
  const [consentChecked, setConsentChecked] = useState(false);
  const [withdrawing, setWithdrawing] = useState(false);
  const requestId = useRef(crypto.randomUUID());
  // Same input, same key: a retry after a lost response replays the draft on
  // the server instead of using another daily generation.
  const generationKey = useRef(crypto.randomUUID());
  const attempt = useRef(0);
  const saveLock = useRef(false);
  const preview = useRef<HTMLElement>(null);
  const questions = useRef<HTMLDivElement>(null);
  const composer = useRef<HTMLTextAreaElement>(null);
  const pasteInput = useRef<HTMLTextAreaElement>(null);
  const otherTitle = useRef<HTMLHeadingElement>(null);
  useEffect(() => { setConfirmed(false); }, [account]);
  // The review replaces the composer in place; start it from its top instead
  // of wherever the composer happened to be scrolled.
  const reviewing = Boolean(result);
  useEffect(() => { if (reviewing) preview.current?.scrollIntoView({ block: "start" }); }, [reviewing]);
  useEffect(() => {
    if (!busy) return;
    const started = Date.now(); setElapsed(0);
    const timer = window.setInterval(() => setElapsed(Math.floor((Date.now() - started) / 1000)), 1000);
    return () => clearInterval(timer);
  }, [busy]);

  useEffect(() => {
    let active = true;
    void import("./gpu").then(async (gpu) => {
      const reason = await gpu.gpuSupport();
      if (active) { setGpuStatus(reason ?? t("이 기기에서 브라우저 AI를 사용할 수 있습니다")); setGpuAvailable(!reason); }
    }).catch(() => { if (active) setGpuStatus(t("GPU 상태를 확인하지 못했습니다 양식 가져오기를 사용해 주세요")); });
    return () => { active = false; attempt.current++; void import("./gpu").then((gpu) => gpu.stopGpu()); };
  }, []);
  useEffect(() => {
    if (!incoming) return;
    try {
      const plan = validatePlan(incoming);
      setMode("import");
      setSource(JSON.stringify(plan, null, 2)); setResult({ plan, method: "json", warnings: [t("확장 프로그램에서 전달한 초안입니다 내용을 확인한 뒤 저장해 주세요")] });
      requestId.current = crypto.randomUUID(); setConfirmed(false); setSaved(null);
    } catch { setError(t("전달된 계획의 형식이 올바르지 않습니다")); }
  }, [incoming]);

  const locked = busy || saving || Boolean(saved) || submitted;
  const status = ai?.status ?? null;
  const quotaLeft = status?.quota.remaining ?? 0;
  const input: ComposerInput = { goal, outcome: brief.outcome, minutes: brief.minutes, horizon: brief.horizon, availability };
  const text = mode === "goal" ? goal : source;
  /** keepIntake: a composer answer changed while the intake step is open. */
  function resetDraft(keepIntake = false) { if (!keepIntake) setIntakeQuestions([]); setIntakeAnswered(false); setResolvedGoal(null); setResult(null); setAnalysis(null); setConfirmed(false); setSubmitted(false); setSaved(null); setError(""); setNotice(""); requestId.current = crypto.randomUUID(); generationKey.current = crypto.randomUUID(); }
  function switchMode(next: ImportMode) {
    resetDraft(); setMode(next); setAltPanel(null);
    setTimeout(() => (next === "goal" ? composer : pasteInput).current?.focus(), 0);
  }
  function openIntake(fields: IntakeField[]) {
    setIntakeQuestions((["availability", "period"] as const).filter(field => fields.includes(field)).map(field => INTAKE_QUESTIONS[field]));
    setError("");
    setTimeout(() => intake.current?.focus(), 0);
  }
  /** Back to the input with every answer intact. A new key: the next run is a new generation. */
  function backToCompose(fields: IntakeField[] = []) {
    if (locked) return;
    setResult(null); setAnalysis(null); setConfirmed(false); setSubmitted(false); setSaved(null); setError(""); setNotice("");
    setIntakeAnswered(false); setResolvedGoal(null); setIntakeQuestions([]);
    requestId.current = crypto.randomUUID(); generationKey.current = crypto.randomUUID();
    if (mode === "goal" && ai && fields.length) openIntake(fields);
    else setTimeout(() => (mode === "goal" ? composer : pasteInput).current?.focus(), 0);
  }
  async function generateOnServer(choice?: "answers" | "original") {
    if (!ai || locked) return;
    let goalText = choice ? "" : resolvedGoal ?? "";
    let missing: IntakeField[] = [];
    if (!goalText) {
      try {
        // "답변 반영해 만들기": the flagged fields left blank are sent as 미정.
        const request = serverGoalRequest(input, choice === "answers" ? intakeQuestions.map(({ id }) => id) : []);
        goalText = request.text; missing = request.missing;
      } catch (reason) { setError(shown((reason as Error).message)); return; }
    }
    if (!goalText) { setError(t("먼저 목표를 적어 주세요")); composer.current?.focus(); return; }
    if (goalText.length > SERVER_GOAL_CHARS) { setError(t("서버 AI는 한 번에 {count}자까지 계획해요 글을 줄여 주세요", { count: SERVER_GOAL_CHARS.toLocaleString() })); return; }
    if (!choice && !intakeAnswered && missing.length) { openIntake(missing); return; }
    setIntakeAnswered(true); setResolvedGoal(goalText); setIntakeQuestions([]);
    setError(""); setNotice(t("서버 AI가 계획을 만들고 있습니다")); setResult(null); setAnalysis(null); setConfirmed(false); setSaved(null); setProgress(undefined); setBusy(true); setBusyKind("server");
    const current = ++attempt.current;
    try {
      const generated = await ai.generate(goalText, generationKey.current);
      if (current !== attempt.current) return;
      const plan = validatePlan(generated.plan);
      setResult({ plan, method: "server", warnings: generated.analysis.warnings });
      setAnalysis(generated.analysis); requestId.current = crypto.randomUUID();
      setNotice(t("AI가 나눈 할 일에 날짜를 배치했어요 오늘 {count}회 더 만들 수 있어요", { count: generated.quota.remaining }));
      setTimeout(() => preview.current?.focus(), 0);
    } catch (reason) { if (current === attempt.current) { setNotice(""); setError(reason instanceof Error ? shown(reason.message) : t("서버 AI가 계획을 만들지 못했습니다")); } }
    finally { if (current === attempt.current) { setBusy(false); setBusyKind(null); } }
  }
  /** The composer's primary button: consent first when needed, then generate. */
  async function startServer() {
    if (!ai || !status || locked) return;
    if (!status.consent.accepted) {
      if (!consentChecked) { setError(t("서버 AI로 만들려면 먼저 동의해 주세요")); return; }
      // Lock the composer while consent is saved. Otherwise an edit made
      // during a slow save would be shown, while this call still generates
      // (and spends quota on) the goal as it was when the button was pressed.
      setError(""); setNotice(t("동의를 저장하고 있습니다")); setBusy(true); setBusyKind("server");
      try { await ai.accept(); }
      catch (reason) { setError(reason instanceof Error ? shown(reason.message) : t("동의를 저장하지 못했습니다")); return; }
      // Released in the same update that generateOnServer locks again, so the
      // composer never becomes editable in between; its early exits (a
      // missing answer, an over-long goal) leave it unlocked.
      finally { setBusy(false); setBusyKind(null); setNotice(""); }
    }
    await generateOnServer();
  }
  async function withdrawConsent() {
    if (!ai?.withdraw || locked || withdrawing) return;
    setWithdrawing(true); setError(""); setNotice("");
    try {
      await ai.withdraw();
      // The box comes back unticked: agreeing again is a new decision.
      setConsentChecked(false);
      // The withdrawal also deleted the drafts kept on the server, so a
      // generation after agreeing again is a new one; under the old key the
      // server would find a request whose draft is gone.
      generationKey.current = crypto.randomUUID();
      setNotice(t("서버 AI 동의를 철회하고 남아 있던 초안을 지웠어요"));
    } catch { setError(t("동의를 철회하지 못했습니다")); }
    finally { setWithdrawing(false); }
  }
  function regenerate() {
    if (!analysis || locked) return;
    // A new key asks for a new draft; the same key would replay this one.
    generationKey.current = crypto.randomUUID();
    void generateOnServer();
  }
  function updateBrief(change: Partial<GoalBrief>) { resetDraft(true); setBrief(value => ({ ...value, ...change })); }
  function updateAvailability(value: string) { resetDraft(true); setAvailability(value); }
  async function arrange(gpu = false) {
    if (busy || saving) return;
    if (mode === "import" && needsGoalDetails(source)) {
      resetDraft(); setMode("goal"); setGoal(source.trim()); setBrief({ ...EMPTY_BRIEF }); setAvailability(""); setAltPanel(null);
      setNotice(t("아직 할 일이 구체적이지 않은 목표입니다 목표로 계획을 만들어 볼게요 기간과 쓸 수 있는 시간을 알려 주세요"));
      setTimeout(() => composer.current?.focus(), 0); return;
    }
    if (mode === "goal") {
      try { validateBrief(goal, brief); }
      catch (reason) { setError(shown((reason as Error).message)); questions.current?.focus(); return; }
    }
    setError(""); setNotice(""); setProgress(0); if (mode === "import") setResult(null); setConfirmed(false); setSaved(null); setBusy(true); setBusyKind("gpu");
    const current = ++attempt.current;
    try {
      assertInput(text);
      let parsed: ParseResult;
      if (gpu) {
        const engine = await import("./gpu");
        if (current !== attempt.current) return;
        const report = (value: number | undefined, message: string) => { if (attempt.current === current) { setProgress(value); setNotice(message); } };
        parsed = mode === "goal" ? await engine.planGoalWithGpu(goal, brief, report) : await engine.extractWithGpu(source, report);
      } else parsed = parsePlan(source);
      if (current !== attempt.current) return;
      setResult(parsed); requestId.current = crypto.randomUUID(); setNotice(gpu ? t("AI 초안을 만들었습니다 입력한 조건과 비교해 주세요") : t("계획을 정리했습니다"));
      setTimeout(() => preview.current?.focus(), 0);
    } catch (reason) { if (current === attempt.current) { setNotice(""); setError(reason instanceof Error ? shown(reason.message) : t("계획을 정리하지 못했습니다")); } }
    finally { if (current === attempt.current) { setBusy(false); setBusyKind(null); } }
  }
  function basicGoal() {
    if (locked) return;
    try {
      const plan = buildGoalDraft(goal, brief); resetDraft();
      setResult({ plan, method: "outline", warnings: [t("선택한 목표 유형에 맞춘 기본 초안입니다 AI가 생성한 결과가 아닙니다"), ...goalWarnings(brief)] });
      setNotice(t("기본 초안을 만들었습니다 나에게 맞게 수정해 주세요"));
      setTimeout(() => preview.current?.focus(), 0);
    } catch (reason) { setError(shown((reason as Error).message)); questions.current?.focus(); }
  }
  async function cancel() {
    attempt.current++; setBusy(false); setBusyKind(null); setNotice(t("정리를 취소했습니다 입력한 글은 그대로 있습니다"));
    (await import("./gpu")).stopGpu();
  }
  function edit(change: (plan: Plan) => void) {
    if (!result || locked) return;
    const plan = structuredClone(result.plan); change(plan); setResult({ ...result, plan });
    setConfirmed(false); setError(""); requestId.current = crypto.randomUUID();
  }
  async function save() {
    if (!result || !confirmed || saveLock.current || saved) return;
    saveLock.current = true; setSaving(true); setError("");
    try {
      const plan = validatePlan(result.plan);
      setSubmitted(true);
      setSaved(await onSave(plan, requestId.current));
    }
    catch (reason) { setError(reason instanceof Error ? shown(reason.message) : t("저장하지 못했습니다 같은 내용으로 다시 시도해 주세요")); }
    finally { saveLock.current = false; setSaving(false); }
  }
  // A goal written in the composer goes along with the copied prompt, so an
  // outside AI plans for the same goal and conditions. The preview shows it.
  const goalContext = goal.trim() ? JSON.stringify({
    goal: goal.trim(),
    ...(brief.outcome.trim() ? { desired_result: brief.outcome.trim() } : {}),
    ...(brief.horizon.trim() ? { period: brief.horizon.trim() } : {}),
    ...(availability.trim() ? { availability: availability.trim() } : {}),
    ...(brief.minutes ? { minutes_per_session: brief.minutes } : {}),
  }) : "";
  // The prompt is shown and copied, so it follows the screen's language. The
  // parser reads the JSON it asks for in any language.
  const planPrompt = t(PLAN_PROMPT);
  const promptText = goalContext ? `${planPrompt}\n${t("아래 목표와 조건으로 2~3단계, 전체 6개 이하의 작은 행동을 제안해 줘 모르는 개인 사정은 지어내지 마")}\n${goalContext}` : planPrompt;
  async function copyPrompt() {
    if (await writeClipboard(promptText)) { setError(""); setCopied(true); window.setTimeout(() => setCopied(false), 2500); }
    else setError(t("복사 권한이 없습니다 프롬프트를 드래그해서 직접 복사해 주세요"));
  }
  function download() {
    if (!result) return;
    try {
      const plan = validatePlan(result.plan);
      const url = URL.createObjectURL(new Blob([JSON.stringify(plan, null, 2)], { type: "application/json" }));
      const link = document.createElement("a"); link.href = url; link.download = "molip-plan.json"; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (reason) { setError(shown((reason as Error).message)); }
  }
  const stageCount = result?.plan.stages.length ?? 0;
  const tasks = result?.plan.stages.flatMap(stage => stage.tasks) ?? [];
  const taskCount = tasks.length;
  const taskMinutes = tasks.reduce((sum, task) => sum + task.estimate_minutes, 0);
  const step = saved ? 3 : result ? 2 : 1;
  const steps = [mode === "goal" ? t("목표") : t("붙여넣기"), t("확인"), t("저장")];
  const goalMax = ai ? SERVER_GOAL_CHARS : BASIC_GOAL_CHARS;
  const flagged = new Map(intakeQuestions.map(question => [question.id, question]));
  const serverNote = !ai ? "" : !account ? t("로그인하면 서버 AI를 쓸 수 있어요") : !status ? t("사용 가능 여부를 확인하고 있어요") : quotaLeft === 0 ? t("오늘 사용량을 모두 썼어요 내일 다시 쓸 수 있어요") : t("오늘 {count}회 남음", { count: quotaLeft });
  const serverReady = Boolean(ai && account && status && quotaLeft > 0);
  const methodLabel = result?.method === "server" ? "" : result?.method === "gpu" ? (mode === "goal" ? t("이 기기 AI 초안") : t("이 기기 AI로 정리")) : mode === "goal" ? t("기본 초안") : t("가져온 계획");

  function chipGroup(group: ChipGroup) {
    const preset = group.presets.some(([value]) => value === group.value) || group.value === UNKNOWN;
    const field = group.custom?.field;
    const customShown = Boolean(field && (customOpen[field] || (group.value && !preset)));
    const setCustom = (open: boolean) => { if (field) setCustomOpen(current => ({ ...current, [field]: open })); };
    return <div className={`pi-chip-group${group.flagged ? " pi-flagged" : ""}`} role="group" aria-labelledby={`${group.id}-label`} aria-describedby={group.hint ? `${group.id}-hint` : undefined}>
      <p className="pi-chip-label" id={`${group.id}-label`}>{group.label}</p>
      {group.hint && <p className="pi-chip-hint" id={`${group.id}-hint`}>{group.hint}</p>}
      <div className="pi-chips">
        {group.presets.map(([value, label]) => <button type="button" key={value} aria-pressed={group.value === value} disabled={locked} onClick={() => { setCustom(false); group.onPick(group.value === value ? "" : value); }}>{label}</button>)}
        {group.custom && <button type="button" aria-pressed={customShown} disabled={locked} onClick={() => {
          setCustom(!customShown); group.onPick(customShown || preset ? "" : group.value);
          if (!customShown) setTimeout(() => document.getElementById(`${group.id}-input`)?.focus(), 0);
        }}>{Icon.plus}{t("직접 입력")}</button>}
        <button type="button" className="pi-chip-unknown" aria-pressed={group.value === UNKNOWN} disabled={locked} onClick={() => { setCustom(false); group.onPick(group.value === UNKNOWN ? "" : UNKNOWN); }}>{t("아직 모름")}</button>
      </div>
      {group.custom && customShown && <input id={`${group.id}-input`} className="pi-chip-input" aria-label={t("{label} 직접 입력", { label: group.label })} value={group.value === UNKNOWN ? "" : group.value} maxLength={group.custom.maxLength} placeholder={group.custom.placeholder} disabled={locked} onChange={event => group.onPick(event.target.value)} />}
    </div>;
  }
  const periodGroup = chipGroup({
    id: "pi-period", label: t("언제까지"), value: brief.horizon, presets: toPresets(INTAKE_QUESTIONS.period.options),
    onPick: value => updateBrief({ horizon: value }), custom: { field: "period", placeholder: t("예: 12월 20일까지, 10주 동안"), maxLength: 80 },
    flagged: flagged.has("period"), hint: shownPrompt(flagged.get("period")),
  });
  const minutesGroup = (label: string) => chipGroup({ id: "pi-minutes", label, value: brief.minutes, presets: minuteOptions, onPick: value => updateBrief({ minutes: value }) });
  // Details only the basic draft and the in-browser AI need. With the server
  // AI they sit in those panels; without it, in the composer.
  const briefDetails = (withMinutes: boolean) => <div className="pi-questions" ref={questions} tabIndex={-1} aria-label={t("목표 구체화")}>
    <label className="pi-field">{t("완료했을 때 어떤 모습이면 좋을까요")}<textarea value={brief.outcome} disabled={locked} maxLength={400} placeholder={t(goalExamples(goal)[0])} onChange={e => updateBrief({ outcome: e.target.value })} /></label>
    {goalExamples(goal).length > 1 && <div className="pi-suggestions" role="group" aria-label={t("원하는 결과 예시")}>{goalExamples(goal).map(example => <button type="button" key={example} disabled={locked} aria-pressed={brief.outcome === example} onClick={() => updateBrief({ outcome: example })}>{example}</button>)}</div>}
    {withMinutes && minutesGroup(t("한 번에 쓸 수 있는 시간"))}
  </div>;

  const gpuCard = <section className="pi-card pi-gpu" id="pi-gpu-panel" aria-labelledby="pi-gpu-title">
    <div className="pi-section-head"><div><h2 id="pi-gpu-title">{mode === "goal" ? t("이 기기에서만 만들기") : t("자유로운 글도 정리해요")}</h2><p className="pi-lead">{mode === "goal" ? t("목표를 밖으로 보내지 않아요 이 기기의 브라우저 AI가 목표 유형별 예시 행동 가운데 맞는 것을 골라요") : t("표나 자유로운 문장은 이 기기의 브라우저 AI로 양식에 맞춰 정리해요 글은 밖으로 보내지 않아요")}</p></div>{Icon.spark}</div>
    <p className="pi-subtle">{gpuStatus}</p>
    {mode === "goal" && ai && briefDetails(true)}
    <label className="pi-switch"><span><strong>{t("모델을 내려받아 이 기기에서 AI 사용")}</strong><small>{t("처음 한 번 약 0.9 GB를 내려받아요 · Qwen 2.5 1.5B · GPU 메모리 약 1.6 GB")}</small></span><span className="pi-switch-track"><input type="checkbox" checked={allowGpu} disabled={locked || !gpuAvailable} onChange={(e) => setAllowGpu(e.target.checked)} /></span></label>
    {/* WebLLM keeps the model in the Cache API of this origin; clearGpuCache removes it. */}
    <p className="pi-subtle">{t("내려받은 모델은 이 브라우저의 캐시 저장공간에 보관돼요 ‘모델 삭제’를 누르면 지워져요")}</p>
    <div className="pi-actions"><button type="button" className="pi-accent" disabled={locked || !allowGpu || !gpuAvailable || !text.trim()} onClick={() => void arrange(true)}>{mode === "goal" ? t("이 기기에서 만들기") : t("브라우저 AI로 정리")}</button><button type="button" disabled={locked} onClick={async () => { try { await (await import("./gpu")).clearGpuCache(); setNotice(t("이 도구의 AI 모델 캐시를 삭제했어요")); } catch { setError(t("모델 캐시를 삭제하지 못했어요")); } }}>{t("모델 삭제")}</button><span className="pi-right">{t("AI 입력은 최대 {count}자 · 기기에 따라 준비 시간이 길 수 있어요", { count: MAX_AI_CHARS.toLocaleString() })}</span></div>
    {busy && busyKind === "gpu" && <><div className="pi-progress"><progress value={progress} max={1} aria-label={progress === undefined ? t("AI 초안 생성 중") : t("AI 모델 준비 진행률")} /><button type="button" className="pi-small" onClick={() => void cancel()}>{t("취소")}</button></div><p className="pi-subtle">{t("{seconds}초 경과 · 초안 생성 중 응답이 45초 이상 멈추면 종료해요", { seconds: elapsed })}</p></>}
  </section>;

  const composeView = <>
    <section className="pi-card pi-composer" aria-label={t("목표 입력")}>
      <label className="pi-composer-label" htmlFor="pi-goal">{t("이루고 싶은 것")}</label>
      <textarea id="pi-goal" ref={composer} className="pi-goal" rows={3} value={goal} disabled={locked} maxLength={goalMax} placeholder={ai ? t("예: 8주 동안 영어 회화를 늘리고 싶어") : t("예: 갓생살기, 이사 준비하기, 포트폴리오 만들기")} onChange={(e) => { resetDraft(); setGoal(e.target.value); }} />
      {goal.length > goalMax * 0.8 && <p className="pi-input-meta"><span>{t("{count}/{max}자", { count: goal.length.toLocaleString(), max: goalMax.toLocaleString() })}</span></p>}
      {!ai && briefDetails(false)}
      {periodGroup}
      {ai ? chipGroup({
        id: "pi-availability", label: t("쓸 수 있는 시간"), value: availability, presets: toPresets(INTAKE_QUESTIONS.availability.options),
        onPick: updateAvailability, custom: { field: "availability", placeholder: t("예: 평일 저녁 40분, 토요일 오전 2시간"), maxLength: 400 },
        flagged: flagged.has("availability"), hint: shownPrompt(flagged.get("availability")),
      }) : minutesGroup(t("한 번에 쓸 수 있는 시간"))}
      <button type="button" className="pi-jump" onClick={() => otherTitle.current?.focus()}>{t("이미 만든 계획 붙여넣기 · 다른 방법")}</button>
      <div className="pi-compose-foot">
        {!ai ? <div className="pi-compose-actions">
          <span className="pi-quota">{t("AI 없이 목표 유형에 맞는 예시 행동으로 채워요 날짜는 정하지 않아요")}</span>
          <button type="button" className="pi-accent pi-cta" disabled={locked || !goal.trim()} onClick={basicGoal}>{t("기본 초안 만들기")}{Icon.arrow}</button>
        </div>
        : intakeQuestions.length > 0 ? <section className="pi-intake" ref={intake} tabIndex={-1} aria-label={t("계획 사전 확인")}>
          <p className="pi-intake-title">{intakeQuestions.length > 1 ? t("쓸 수 있는 시간과 기간을 알려 주면 날짜를 더 정확히 계산해요") : intakeQuestions[0].id === "availability" ? t("쓸 수 있는 시간을 알려 주면 날짜를 더 정확히 계산해요") : t("기간을 알려 주면 날짜를 더 정확히 계산해요")}</p>
          <p className="pi-subtle">{t("위에서 고르거나 직접 적어 주세요 답변에는 하루 사용량이 들지 않아요 답하지 않으면 AI가 값을 가정할 수 있어요")}</p>
          <div className="pi-compose-actions"><button type="button" disabled={locked || !serverReady} onClick={() => void generateOnServer("original")}>{t("이대로 만들기")}</button><button type="button" className="pi-accent pi-cta" disabled={locked || !serverReady} onClick={() => void generateOnServer("answers")}>{t("답변 반영해 만들기")}{Icon.arrow}</button></div>
        </section>
        : <>
          {status && !status.consent.accepted && <div className="pi-consent">
            <label className="pi-check"><input type="checkbox" checked={consentChecked} disabled={locked} onChange={(e) => setConsentChecked(e.target.checked)} /><span>{t("적은 목표를 미국 Anthropic의 Claude로 보내 초안을 만드는 데 동의해요. 원문은 저장하지 않아요.")}</span></label>
            <details className="pi-consent-more"><summary>{t("자세히")}</summary><p className="pi-subtle">{t("버튼을 누를 때만 그 목표를 보내요 몰입은 목표 원문을 저장하지 않고, 만든 초안은 같은 요청을 다시 받을 수 있도록 24시간만 보관해요 동의하지 않아도 아래 다른 방법은 그대로 쓸 수 있어요 건강, 재무 같은 민감한 정보는 적지 않는 것을 권해요")} <a href="/privacy" target="_blank" rel="noreferrer">{t("개인정보 처리방침")}</a></p></details>
          </div>}
          {status?.consent.accepted && ai?.withdraw && <div className="pi-consent-withdraw">
            <button type="button" className="pi-small" disabled={locked || withdrawing} onClick={() => void withdrawConsent()}>{t("서버 AI 동의 철회")}</button>
          </div>}
          <div className="pi-compose-actions">
            <span className="pi-quota">{busyKind === "server" ? t("만드는 중 · {seconds}초", { seconds: elapsed }) : serverNote}</span>
            <button type="button" className="pi-accent pi-cta" disabled={locked || !goal.trim() || !serverReady || Boolean(status && !status.consent.accepted && !consentChecked)} onClick={() => void startServer()}>{busyKind === "server" ? t("만드는 중…") : t("계획 만들기")}{busyKind !== "server" && Icon.arrow}</button>
          </div>
        </>}
      </div>
    </section>
    <section className="pi-other" aria-labelledby="pi-other-title">
      <h2 id="pi-other-title" ref={otherTitle} tabIndex={-1}>{t("다른 방법으로 시작하기")}</h2>
      <button type="button" className="pi-row" disabled={locked} onClick={() => switchMode("import")}><span><strong>{t("이미 만든 계획 붙여넣기")}</strong><small>{t("AI 답변, 메모, 체크리스트를 그대로 가져와요 JSON 파일도 열 수 있어요")}</small></span>{Icon.arrow}</button>
      <button type="button" className="pi-row" aria-expanded={altPanel === "device"} aria-controls="pi-gpu-panel" disabled={busy} onClick={() => setAltPanel(open => open === "device" ? null : "device")}><span><strong>{t("이 기기에서만 만들기")}</strong><small>{t("목표를 밖으로 보내지 않아요. 처음 한 번 약 0.9GB를 내려받아요")}</small></span>{Icon.chevron}</button>
      {altPanel === "device" && gpuCard}
      {ai && <button type="button" className="pi-row" aria-expanded={altPanel === "basic"} aria-controls="pi-basic-panel" disabled={busy} onClick={() => setAltPanel(open => open === "basic" ? null : "basic")}><span><strong>{t("AI 없이 기본 초안으로 시작")}</strong><small>{t("목표 유형에 맞는 예시 행동으로 빈 틀을 채워요")}</small></span>{Icon.chevron}</button>}
      {ai && altPanel === "basic" && <section className="pi-card" id="pi-basic-panel" aria-labelledby="pi-basic-title">
        <div className="pi-section-head"><div><h2 id="pi-basic-title">{t("AI 없이 기본 초안으로 시작")}</h2><p className="pi-lead">{t("AI가 만든 결과가 아니에요 목표 유형별 예시 행동으로 채우고, 날짜는 정하지 않아요")}</p></div></div>
        {briefDetails(true)}
        <div className="pi-actions"><button type="button" className="pi-primary" disabled={locked || !goal.trim()} onClick={basicGoal}>{t("기본 초안 만들기")}{Icon.arrow}</button></div>
      </section>}
    </section>
  </>;

  const pasteView = <>
    <section className="pi-card" aria-labelledby="pi-prompt-title">
      <div className="pi-section-head">
        <div><h2 id="pi-prompt-title">{t("AI를 통해 계획을 만들고 있나요")}</h2>{goalContext && <p className="pi-lead">{t("적어 둔 목표와 조건이 프롬프트에 함께 들어가요")}</p>}</div>
        <button type="button" className="pi-accent" disabled={locked} onClick={() => void copyPrompt()}>{copied ? <>{Icon.check}{t("복사했어요")}</> : <>{Icon.copy}{t("프롬프트 복사")}</>}</button>
      </div>
      <button type="button" className="pi-prompt-preview" disabled={locked} aria-label={t("프롬프트 복사")} onClick={() => void copyPrompt()}><span>{promptText}</span><small>{copied ? <>{Icon.check}{t("복사했어요")}</> : <>{Icon.copy}{t("클릭해서 복사")}</>}</small></button>
    </section>
    <section className="pi-card" aria-labelledby="pi-source-title">
      <div className="pi-section-head"><div><h2 id="pi-source-title">{t("계획 붙여넣기")}</h2><p className="pi-lead">{t("마크다운, 자유로운 문장, Molip JSON 모두 괜찮아요")}</p></div><button type="button" className="pi-small" disabled={locked} onClick={() => { resetDraft(); setSource(SAMPLE_PLAN); }}>{t("예제로 시작")}</button></div>
      <label className="pi-sr" htmlFor="pi-source">{t("원본 계획")}</label><textarea id="pi-source" ref={pasteInput} className="pi-source" value={source} disabled={locked} placeholder={t("# 나의 계획\n## 첫 번째 단계\n- 해야 할 일\n\n또는 AI의 답변을 그대로 붙여넣으세요")} onChange={(e) => { resetDraft(); setSource(e.target.value); }} />
      <div className="pi-input-meta"><span>{t("{count}자", { count: source.length.toLocaleString() })}</span><label className="pi-file">{Icon.file}{t("JSON 파일 열기")}<input type="file" accept=".json,application/json" disabled={locked} onChange={async (event) => { const file = event.target.files?.[0]; event.target.value = ""; if (!file) return; if (file.size > 48000) { setError(t("48 KB 이내 파일을 선택해 주세요")); return; } resetDraft(); setMode("import"); setSource(await file.text()); }} /></label></div>
      <div className="pi-actions"><button type="button" className="pi-primary" disabled={locked || !source.trim()} onClick={() => void arrange()}>{t("양식으로 정리")}{Icon.arrow}</button></div>
      <details className="pi-help"><summary>{t("어떤 양식을 지원하나요")}{Icon.plus}</summary><p>{t("# 프로젝트, ## 단계, - 할 일 형태와 Molip JSON을 바로 읽어요 표나 자유로운 문장은 아래 브라우저 AI로 정리해 주세요")}</p></details>
    </section>
    {gpuCard}
  </>;

  const reviewView = result && <section className="pi-review" ref={preview} tabIndex={-1} aria-label={t("가져올 계획")}>
    <aside className="pi-review-side" aria-label={t("계획 요약")}>
      <div className="pi-card pi-summary">
        <p className={`pi-verdict pi-verdict-${analysis?.feasibility ?? "draft"}`}>{analysis ? <>{analysis.feasibility === "feasible" && Icon.check}{verdictLabel[analysis.feasibility]}</> : methodLabel}</p>
        <h1 id="pi-preview-title">{result.plan.project.name.trim() || t("이름 없는 계획")}</h1>
        <dl className="pi-facts">
          {analysis ? <>
            <div><dt>{t("기간")}</dt><dd>{analysis.window_end_date ? t("{date}까지", { date: monthDay(analysis.window_end_date, intlLocale(locale)) }) : t("정하지 않음")}</dd></div>
            <div><dt>{t("예상 마무리")}</dt><dd>{monthDay(analysis.projected_end_date, intlLocale(locale)) || t("계산하지 않음")}</dd></div>
            <div><dt>{t("쓸 수 있는 시간")}</dt><dd>{analysis.weekly_capacity_minutes ? t("주 {minutes}분", { minutes: analysis.weekly_capacity_minutes.toLocaleString() }) : t("알 수 없음")}</dd></div>
            <div><dt>{t("할 일 합계")}</dt><dd>{t("{count}개 · {minutes}분", { count: taskCount, minutes: taskMinutes.toLocaleString() })}</dd></div>
          </> : <>
            <div><dt>{t("단계")}</dt><dd>{t("{count}개", { count: stageCount })}</dd></div>
            <div><dt>{t("할 일")}</dt><dd>{t("{count}개", { count: taskCount })}</dd></div>
          </>}
        </dl>
        {analysis ? <>
          <p className="pi-summary-note">{analysis.availability_summary ?? t("쓸 수 있는 시간을 알 수 없어 날짜를 정하지 않았어요")}</p>
          {analysis.feasibility_basis === "scope" && <p className="pi-summary-note">{t("쓸 수 있는 시간을 몰라 목표 범위만 보고 판단했어요")}</p>}
        </> : <p className="pi-summary-note">{t("단계와 할 일을 바로 고칠 수 있고, 날짜는 자동으로 확정하지 않아요")}</p>}
      </div>
      <div className={`pi-side-card${result.warnings.length || analysis?.missing_inputs.length ? " pi-side-warn" : ""}`}>
        {result.warnings.map((warning) => <p key={warning}>{shown(warning)}</p>)}
        {analysis?.missing_inputs.map(field => <p key={field}>{field === "availability" ? t("쓸 수 있는 시간을 알 수 없어 가정으로 계산했어요") : t("기간을 알 수 없어 기간 없이 계산했어요")}</p>)}
        <button type="button" className="pi-link" disabled={locked} onClick={() => backToCompose(analysis?.missing_inputs)}>{mode === "goal" ? t("조건 바꿔서 다시 만들기") : t("붙여넣은 글 고치기")}</button>
        {analysis && <p className="pi-subtle">{t("입력한 목표와 답은 그대로 남아요 다시 만들면 하루 사용량 1회를 사용해요")}</p>}
      </div>
      {analysis && (analysis.scope.reason || analysis.questions.length + analysis.rules.length + analysis.safety_notes.length + analysis.assumptions.length > 0) && <div className="pi-side-card">
        {analysis.scope.reason && <p className="pi-subtle">{analysis.scope.reason}</p>}
        {([[t("AI가 가정한 것"), analysis.assumptions], [t("확인할 질문"), analysis.questions], [t("운영 규칙"), analysis.rules], [t("안전 안내"), analysis.safety_notes]] as const).map(([label, items]) => items.length ? <div key={label}><h3>{label}</h3><ul>{items.map((item) => <li key={item}>{item}</li>)}</ul></div> : null)}
      </div>}
    </aside>
    <div className="pi-review-main">
      <section className="pi-card pi-preview" aria-labelledby="pi-plan-title">
        <div className="pi-section-head"><div><h2 id="pi-plan-title">{t("단계와 할 일")}</h2><p className="pi-lead">{result.method === "server" ? t("AI가 나눈 할 일에 몰입이 날짜를 배치했어요 저장 전에 모두 바꿀 수 있어요") : t("저장 전에 이름, 메모, 일정을 모두 고칠 수 있어요")}</p></div><span className="pi-badge pi-badge-accent">{t("{stages}단계 · {tasks}개 할 일", { stages: stageCount, tasks: taskCount })}</span></div>
        <label className="pi-field pi-project-name">{t("프로젝트 이름")}<input value={result.plan.project.name} maxLength={IMPORT_LIMITS.projectName} disabled={locked} onChange={(e) => edit((plan) => { plan.project.name = e.target.value; })} /></label>
        {result.plan.stages.map((stage, si) => <section className="pi-stage" key={si}>
          <div className="pi-stage-head"><span className="pi-stage-tag">STAGE {si + 1}</span><input aria-label={t("단계 {stage} 이름", { stage: si + 1 })} value={stage.title} maxLength={IMPORT_LIMITS.stageTitle} disabled={locked} onChange={(e) => edit((plan) => { plan.stages[si].title = e.target.value; })} /></div>
          {stage.tasks.map((task, ti) => <div className="pi-task" key={ti}><div className="pi-task-title"><span aria-hidden="true"></span><input aria-label={t("단계 {stage} 할 일 {task}", { stage: si + 1, task: ti + 1 })} value={task.title} maxLength={IMPORT_LIMITS.taskTitle} disabled={locked} onChange={(e) => edit((plan) => { plan.stages[si].tasks[ti].title = e.target.value; })} />{task.scheduled_date && <span className="pi-task-meta">{monthDay(task.scheduled_date, intlLocale(locale))}{task.estimate_minutes ? ` · ${t("{minutes}분", { minutes: task.estimate_minutes })}` : ""}</span>}<button type="button" aria-label={t("할 일 {task} 제거", { task: ti + 1 })} disabled={locked || stage.tasks.length <= 1} onClick={() => edit((plan) => { plan.stages[si].tasks.splice(ti, 1); })}>{Icon.close}</button></div><details><summary>{Icon.chevron}{t("메모 · 일정")}{task.notes ? ` · ${t("메모 있음")}` : ""}</summary><label className="pi-field">{t("메모")}<textarea value={task.notes} maxLength={IMPORT_LIMITS.taskNotes} disabled={locked} onChange={(e) => edit((plan) => { plan.stages[si].tasks[ti].notes = e.target.value; })} /></label><div className="pi-grid"><label className="pi-field">{t("예정일")}<input type="date" value={task.scheduled_date ?? ""} disabled={locked} onChange={(e) => edit((plan) => { plan.stages[si].tasks[ti].scheduled_date = e.target.value || null; })} /></label><label className="pi-field">{t("소요 시간(분) · 미정은 0")}<input type="number" min={TASK_ESTIMATE_MINUTES.min} max={TASK_ESTIMATE_MINUTES.max} value={task.estimate_minutes} disabled={locked} onChange={(e) => edit((plan) => { plan.stages[si].tasks[ti].estimate_minutes = Number(e.target.value); })} /></label></div><label className="pi-field">{t("우선순위")}<select value={task.priority} disabled={locked} onChange={(e) => edit((plan) => { plan.stages[si].tasks[ti].priority = Number(e.target.value); })}>{PRIORITIES.map((v) => <option value={v} key={v}>{v === 2 ? t("2 · 기본") : v}</option>)}</select></label></details></div>)}
          <div className="pi-actions"><button type="button" className="pi-small" disabled={locked || stage.tasks.length >= IMPORT_LIMITS.tasksPerStage || taskCount >= IMPORT_LIMITS.tasks} onClick={() => edit((plan) => { plan.stages[si].tasks.push(emptyTask(t("새 할 일"))); })}>{Icon.plus}{t("할 일 추가")}</button></div>
          <details><summary>{Icon.chevron}{t("단계 설명과 기간")}</summary><label className="pi-field">{t("설명")}<textarea value={stage.description} disabled={locked} maxLength={IMPORT_LIMITS.stageDescription} onChange={(e) => edit((plan) => { plan.stages[si].description = e.target.value; })} /></label><div className="pi-grid"><label className="pi-field">{t("시작일")}<input type="date" value={stage.start_date ?? ""} disabled={locked} onChange={(e) => edit((plan) => { plan.stages[si].start_date = e.target.value || null; })} /></label><label className="pi-field">{t("종료일")}<input type="date" value={stage.target_date ?? ""} disabled={locked} onChange={(e) => edit((plan) => { plan.stages[si].target_date = e.target.value || null; })} /></label></div></details>
        </section>)}
        <div className="pi-actions"><button type="button" className="pi-small" disabled={busy || saving} onClick={download}>{Icon.download}{t("JSON 내려받기")}</button></div>
      </section>
      {!extension && authError && <p className="pi-account-note" role="status">{authError}</p>}
      {submitted && !saved && !saving && <p className="pi-warning">{t("저장 결과를 확인할 때까지 초안을 유지해요 같은 내용으로 다시 시도해 주세요 수정본이 필요하면 JSON을 내려받을 수 있어요")}</p>}
      {saveUnavailableReason && <div className="pi-warning" role="status"><p>{saveUnavailableReason}</p>{refreshConnection && <button type="button" onClick={refreshConnection}>{t("저장 연결 다시 확인")}</button>}</div>}
    </div>
    <div className="pi-savebar" role="region" aria-label={t("저장")}>
      {saved ? <div className="pi-success" role="status"><p>{extension ? t("Molip 확인 화면을 열었어요 그곳에서 저장을 완료해 주세요") : t("새 로드맵을 저장했어요")}</p><a href={saved.url} target={extension ? "_blank" : undefined} rel="noreferrer">{saved.label}{Icon.arrow}</a><button type="button" className="pi-small" onClick={() => { resetDraft(); setSource(""); setGoal(""); }}>{t("다른 계획 가져오기")}</button></div>
      : <>
        <div className="pi-savebar-note">
          {!extension && (account ? <div className="pi-account"><span aria-hidden="true">{account.slice(0, 1)}</span><div><small>{t("저장할 계정")}</small><strong>{account}</strong></div></div>
            : <div className="pi-account"><p>{t("미리보기는 로그인 없이 쓸 수 있어요 저장하려면 Molip에 로그인해 주세요")}</p><button type="button" className="pi-small" onClick={login}>{t("로그인 / 계정 확인")}</button></div>)}
          <p className="pi-subtle">{extension ? t("Molip 확인 화면에서 저장을 마쳐요 그 전까지 Molip에는 아무것도 추가되지 않아요") : t("저장하기 전까지 Molip에는 아무것도 추가되지 않아요")}</p>
          <label className="pi-check"><input type="checkbox" checked={confirmed} disabled={busy || saving || Boolean(saved)} onChange={(e) => setConfirmed(e.target.checked)} />{t("내용을 확인했고 새 로드맵으로 가져옵니다")}</label>
        </div>
        <div className="pi-savebar-actions">
          {analysis && ai && <button type="button" disabled={locked || !serverReady} onClick={regenerate}>{t("다시 만들기")} <span className="pi-quiet">· {serverNote}</span></button>}
          <button type="button" className="pi-primary" disabled={busy || saving || Boolean(saved) || Boolean(saveUnavailableReason) || !confirmed || (!extension && !account)} onClick={() => void save()}>{saving ? t("처리 중…") : extension ? t("Molip에서 저장하기") : t("새 로드맵으로 저장")}{!saving && Icon.arrow}</button>
        </div>
      </>}
    </div>
  </section>;

  return <main className={`plan-import ${extension ? "plan-import-panel" : ""}`}>
    <header className="pi-header"><div>
      <a className="pi-brand" href={extension ? "https://www.molip.app" : "/"} target={extension ? "_blank" : undefined} rel="noreferrer"><span aria-hidden="true">{Icon.logo}</span><span>{t("몰입")}{locale === "ko" && <> <em>Molip</em></>}</span></a>
      <ol className="pi-steps" aria-label={t("진행 단계")}>{steps.map((label, index) => <li key={label} className={index + 1 < step ? "done" : index + 1 === step ? "active" : ""} aria-current={index + 1 === step ? "step" : undefined}><span aria-hidden="true">{index + 1 < step ? Icon.check : index + 1}</span>{label}{index + 1 < step && <span className="pi-sr"> {t("완료")}</span>}</li>)}</ol>
      <p className="pi-steps-compact"><span className="pi-steps-bars" aria-hidden="true">{steps.map((label, index) => <span key={label} className={index < step ? "on" : ""} />)}</span><span className="pi-sr">{t("진행 단계 3단계 중 {step}단계", { step })} </span><span aria-hidden="true">{step}/3 </span>{steps[step - 1]}</p>
      {!extension && <a className="pi-header-link" href="/">{t("내 로드맵으로")}</a>}
    </div></header>
    <div className={`pi-shell${result ? " pi-shell-wide" : ""}`}>
      {!result && (mode === "goal"
        ? <section className="pi-intro"><h1>{t("목표를 적으면 계획이 됩니다")}</h1><p>{ai ? t("단계와 할 일은 AI가 나누고, 날짜와 가능 여부는 몰입이 계산해요. 저장 전에 모두 고칠 수 있어요.") : t("목표와 조건을 고르면 예시 행동으로 시작용 초안을 만들어요. 날짜는 정하지 않고, 저장 전에 모두 고칠 수 있어요.")}</p></section>
        : <section className="pi-intro"><button type="button" className="pi-back" disabled={locked} onClick={() => switchMode("goal")}>{Icon.back}{t("목표로 계획 만들기")}</button><h1>{t("이미 만든 계획 가져오기")}</h1><p>{t("AI가 만든 글, 메모, 체크리스트")}<br />{t("어디서 만든 계획이든 Molip의 할 일로 가져와요")}</p></section>)}
      <div className="pi-feedback" aria-live="polite">{notice && <p role="status">{notice}</p>}{error && <p className="pi-error" role="alert">{error}</p>}</div>
      {reviewView || (mode === "goal" ? composeView : pasteView)}
      {!result && saveUnavailableReason && <p className="pi-warning pi-save-note" role="status">{saveUnavailableReason}</p>}
      <footer className="pi-footer">{ai ? t("서버 AI로 만들 때만 적은 목표를 Anthropic의 Claude로 보내요 원문은 서버에 저장하지 않아요") : t("정리와 초안은 이 기기에서 처리해요")}<br />{t("저장을 선택하면 정리한 계획만 Molip으로 전달돼요")}</footer>
    </div>
  </main>;
}
