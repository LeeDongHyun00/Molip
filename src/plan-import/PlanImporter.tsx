import { useEffect, useRef, useState } from "react";
import { assertInput, emptyTask, MAX_AI_CHARS, parsePlan, PLAN_PROMPT, SAMPLE_PLAN, validatePlan, type Plan, type ParseResult } from "./plan";
import "./import.css";
import { buildGoalDraft, EMPTY_BRIEF, goalExamples, goalInput, goalWarnings, needsGoalDetails, validateBrief, type GoalBrief } from "./goal";
import { assessGoal, composeGoal, type IntakeField, type IntakeQuestion } from "../../supabase/functions/_shared/plan-draft/intake";
import type { GeneratedPlan, PlanDraftAnalysis, PlanGenerationStatus } from "../api";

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
  logo: <svg width="16" height="14" viewBox="0 0 16 14" aria-hidden="true"><rect x="0" y="0" width="4" height="14" rx="1.2" fill="#161713" /><rect x="12" y="0" width="4" height="14" rx="1.2" fill="#161713" /><rect x="4" y="5" width="8" height="4" rx="1" fill="#161713" /></svg>,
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
}
const SERVER_GOAL_CHARS = 2400;
const VERDICT_LABEL: Record<PlanDraftAnalysis["feasibility"], string> = { feasible: "할 수 있어요", tight: "빠듯해요", infeasible: "기간 안에 어려워요" };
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
}
export default function PlanImporter({ extension = false, incoming, onSave, account, login, authError, saveUnavailableReason, refreshConnection, serverAi }: Props) {
  const [source, setSource] = useState("");
  const [mode, setMode] = useState<"import" | "goal">("import");
  const [brief, setBrief] = useState<GoalBrief>({ ...EMPTY_BRIEF });
  const [result, setResult] = useState<ParseResult | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [progress, setProgress] = useState<number | undefined>(0);
  const [elapsed, setElapsed] = useState(0);
  const [gpuStatus, setGpuStatus] = useState("GPU 사용 가능 여부를 확인하고 있습니다");
  const [gpuAvailable, setGpuAvailable] = useState(false);
  const [allowGpu, setAllowGpu] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [copied, setCopied] = useState(false);
  const [saved, setSaved] = useState<ImportResult | null>(null);
  const [analysis, setAnalysis] = useState<PlanDraftAnalysis | null>(null);
  const [intakeQuestions, setIntakeQuestions] = useState<IntakeQuestion[]>([]);
  const [intakeAnswers, setIntakeAnswers] = useState<Partial<Record<IntakeField, string>>>({});
  const [intakeAnswered, setIntakeAnswered] = useState(false);
  const [resolvedGoal, setResolvedGoal] = useState<string | null>(null);
  const intake = useRef<HTMLElement>(null);
  const [consentChecked, setConsentChecked] = useState(false);
  const requestId = useRef(crypto.randomUUID());
  // Same input, same key: a retry after a lost response replays the draft on
  // the server instead of using another daily generation.
  const generationKey = useRef(crypto.randomUUID());
  const attempt = useRef(0);
  const saveLock = useRef(false);
  const preview = useRef<HTMLElement>(null);
  const questions = useRef<HTMLElement>(null);
  useEffect(() => { setConfirmed(false); }, [account]);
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
      if (active) { setGpuStatus(reason ?? "이 기기에서 브라우저 AI를 사용할 수 있습니다"); setGpuAvailable(!reason); }
    }).catch(() => { if (active) setGpuStatus("GPU 상태를 확인하지 못했습니다 양식 가져오기를 사용해 주세요"); });
    return () => { active = false; attempt.current++; void import("./gpu").then((gpu) => gpu.stopGpu()); };
  }, []);
  useEffect(() => {
    if (!incoming) return;
    try {
      const plan = validatePlan(incoming);
      setMode("import");
      setSource(JSON.stringify(plan, null, 2)); setResult({ plan, method: "json", warnings: ["확장 프로그램에서 전달한 초안입니다 내용을 확인한 뒤 저장해 주세요"] });
      requestId.current = crypto.randomUUID(); setConfirmed(false); setSaved(null);
    } catch { setError("전달된 계획의 형식이 올바르지 않습니다"); }
  }, [incoming]);

  const locked = busy || saving || Boolean(saved) || submitted;
  function resetDraft() { setIntakeQuestions([]); setIntakeAnswers({}); setIntakeAnswered(false); setResolvedGoal(null); setResult(null); setAnalysis(null); setConfirmed(false); setSubmitted(false); setSaved(null); setError(""); setNotice(""); requestId.current = crypto.randomUUID(); generationKey.current = crypto.randomUUID(); }
  function serverGoalText() {
    if (mode !== "goal") return source.trim();
    const answers = [["원하는 결과", brief.outcome], ["기간", brief.horizon], ["한 번에 쓸 시간", brief.minutes ? `${brief.minutes}${/^\d+$/.test(brief.minutes) ? "분" : ""}` : ""]]
      .filter(([, value]) => value.trim()).map(([label, value]) => `${label}: ${value.trim()}`);
    return [source.trim(), ...answers].join("\n");
  }
  function openIntake(fields?: IntakeField[]) {
    setIntakeQuestions(assessGoal(serverGoalText()).questions.filter(question => !fields || fields.includes(question.id)));
    setError("");
    setTimeout(() => intake.current?.focus(), 0);
  }
  async function generateOnServer(choice?: "answers" | "original") {
    if (!serverAi || locked) return;
    const original = serverGoalText();
    let goalText = choice === "original" ? original : resolvedGoal ?? original;
    if (choice === "answers") {
      try {
        // Blank fields explicitly decline a value, just like the unknown pick.
        goalText = composeGoal(original, { ...intakeAnswers, ...Object.fromEntries(intakeQuestions.map(({ id }) => [id, intakeAnswers[id] ?? ""])) });
      } catch (reason) { setError((reason as Error).message); return; }
    }
    if (!goalText) { setError("먼저 목표를 적어 주세요"); return; }
    if (goalText.length > SERVER_GOAL_CHARS) { setError(`서버 AI는 한 번에 ${SERVER_GOAL_CHARS.toLocaleString()}자까지 계획해요 글을 줄여 주세요`); return; }
    if (!choice && !intakeAnswered && assessGoal(goalText).missing.length) { openIntake(); return; }
    setIntakeAnswered(true); setResolvedGoal(goalText); setIntakeQuestions([]);
    setError(""); setNotice("서버 AI가 계획을 만들고 있습니다"); setResult(null); setAnalysis(null); setConfirmed(false); setSaved(null); setProgress(undefined); setBusy(true);
    const current = ++attempt.current;
    try {
      const generated = await serverAi.generate(goalText, generationKey.current);
      if (current !== attempt.current) return;
      const plan = validatePlan(generated.plan);
      setResult({ plan, method: "server", warnings: generated.analysis.warnings });
      setAnalysis(generated.analysis); requestId.current = crypto.randomUUID();
      setNotice(`AI가 나눈 할 일에 날짜를 배치했어요 오늘 ${generated.quota.remaining}회 더 만들 수 있어요`);
      setTimeout(() => preview.current?.focus(), 0);
    } catch (reason) { if (current === attempt.current) { setNotice(""); setError(reason instanceof Error ? reason.message : "서버 AI가 계획을 만들지 못했습니다"); } }
    finally { if (current === attempt.current) setBusy(false); }
  }
  async function acceptServerAi() {
    if (!serverAi || !consentChecked) return;
    try { setError(""); await serverAi.accept(); setNotice("동의했어요 이제 서버 AI로 계획을 만들 수 있어요"); }
    catch (reason) { setError(reason instanceof Error ? reason.message : "동의를 저장하지 못했습니다"); }
  }
  function updateBrief(change: Partial<GoalBrief>) { resetDraft(); setBrief(value => ({ ...value, ...change })); }
  async function arrange(gpu = false) {
    if (busy || saving) return;
    if (mode === "import" && needsGoalDetails(source)) {
      resetDraft(); setMode("goal"); setBrief({ ...EMPTY_BRIEF });
      setNotice("아직 할 일이 구체적이지 않은 목표입니다 세 가지 조건을 먼저 알려 주세요");
      setTimeout(() => questions.current?.focus(), 0); return;
    }
    if (mode === "goal") {
      try { validateBrief(source, brief); }
      catch (reason) { setError((reason as Error).message); questions.current?.focus(); return; }
    }
    setError(""); setNotice(""); setProgress(0); if (mode === "import") setResult(null); setConfirmed(false); setSaved(null); setBusy(true);
    const current = ++attempt.current;
    try {
      assertInput(source);
      let parsed: ParseResult;
      if (gpu) {
        const engine = await import("./gpu");
        if (current !== attempt.current) return;
        const report = (value: number | undefined, message: string) => { if (attempt.current === current) { setProgress(value); setNotice(message); } };
        parsed = mode === "goal" ? await engine.planGoalWithGpu(source, brief, report) : await engine.extractWithGpu(source, report);
      } else parsed = parsePlan(source);
      if (current !== attempt.current) return;
      setResult(parsed); requestId.current = crypto.randomUUID(); setNotice(gpu ? "AI 초안을 만들었습니다 입력한 조건과 비교해 주세요" : "계획을 정리했습니다");
      setTimeout(() => preview.current?.focus(), 0);
    } catch (reason) { if (current === attempt.current) { setNotice(""); setError(reason instanceof Error ? reason.message : "계획을 정리하지 못했습니다"); } }
    finally { if (current === attempt.current) setBusy(false); }
  }
  function basicGoal() {
    try {
      const plan = buildGoalDraft(source, brief); resetDraft();
      setResult({ plan, method: "outline", warnings: ["선택한 목표 유형에 맞춘 기본 초안입니다 AI가 생성한 결과가 아닙니다", ...goalWarnings(brief)] });
      setNotice("기본 초안을 만들었습니다 나에게 맞게 수정해 주세요");
      setTimeout(() => preview.current?.focus(), 0);
    } catch (reason) { setError((reason as Error).message); }
  }
  async function cancel() {
    attempt.current++; setBusy(false); setNotice("정리를 취소했습니다 입력한 글은 그대로 있습니다");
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
    catch (reason) { setError(reason instanceof Error ? reason.message : "저장하지 못했습니다 같은 내용으로 다시 시도해 주세요"); }
    finally { saveLock.current = false; setSaving(false); }
  }
  async function copyPrompt() {
    let prompt = PLAN_PROMPT;
    if (mode === "goal") {
      try { prompt = `${PLAN_PROMPT}\n아래 목표와 조건으로 2~3단계, 전체 6개 이하의 작은 행동을 제안해 줘 모르는 개인 사정은 지어내지 마\n${goalInput(source, brief)}`; }
      catch (reason) { setError((reason as Error).message); return; }
    }
    if (await writeClipboard(prompt)) { setError(""); setCopied(true); window.setTimeout(() => setCopied(false), 2500); }
    else setError("복사 권한이 없습니다 프롬프트를 드래그해서 직접 복사해 주세요");
  }
  function download() {
    if (!result) return;
    try {
      const plan = validatePlan(result.plan);
      const url = URL.createObjectURL(new Blob([JSON.stringify(plan, null, 2)], { type: "application/json" }));
      const link = document.createElement("a"); link.href = url; link.download = "molip-plan.json"; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (reason) { setError((reason as Error).message); }
  }
  const stageCount = result?.plan.stages.length ?? 0;
  const taskCount = result?.plan.stages.reduce((n, stage) => n + stage.tasks.length, 0) ?? 0;
  const promptText = `${PLAN_PROMPT}${mode === "goal" ? `\n나의 목표: ${source}\n원하는 결과: ${brief.outcome}\n기간: ${brief.horizon}\n한 번에 쓸 시간: ${brief.minutes}` : ""}`;
  return <main className={`plan-import ${extension ? "plan-import-panel" : ""}`}>
    <header className="pi-header"><div>
      <a className="pi-brand" href={extension ? "https://www.molip.app" : "/"} target={extension ? "_blank" : undefined} rel="noreferrer"><span aria-hidden="true">{Icon.logo}</span><span>몰입 <em>Molip</em></span></a>
      <span className="pi-badge">가져오기 · 실험실</span>
    </div></header>
    <div className="pi-shell">
    <section className="pi-intro"><h1>AI 로드맵 제작 페이지</h1><p>AI가 만든 글, 메모, 체크리스트<br />어디서 만든 계획이든 Molip의 할 일로 가져와요</p></section>
    <div className="pi-modes" role="group" aria-label="계획 시작 방법">{(["import", "goal"] as const).map(value => <button key={value} aria-pressed={mode === value} disabled={locked} onClick={() => { resetDraft(); setMode(value); }}>{value === "import" ? "계획 가져오기" : "목표로 계획 세우기"}</button>)}</div>
    <ol className="pi-flow" aria-label="진행 순서">
      <li className={!result ? "active" : "done"}><span aria-hidden="true">{result ? Icon.check : "1"}</span>{mode === "goal" ? "목표 구체화" : "붙여넣기"}</li>
      <li className={result && !saved ? "active" : saved ? "done" : ""}><span aria-hidden="true">{saved ? Icon.check : "2"}</span>확인하기</li>
      <li className={saved ? "active" : ""}><span aria-hidden="true">3</span>가져오기</li>
    </ol>
    {saveUnavailableReason && <p className="pi-warning" role="status">{saveUnavailableReason}</p>}
    <section className="pi-card" aria-labelledby="pi-prompt-title">
      <div className="pi-section-head">
        <div><h2 id="pi-prompt-title">AI를 통해 계획을 만들고 있나요</h2></div>
        <button className="pi-accent" disabled={locked} onClick={() => void copyPrompt()}>{copied ? <>{Icon.check}복사했어요</> : <>{Icon.copy}프롬프트 복사</>}</button>
      </div>
      <button type="button" className="pi-prompt-preview" disabled={locked} aria-label="프롬프트 복사" onClick={() => void copyPrompt()}><span>{promptText}</span><small>{copied ? <>{Icon.check}복사했어요</> : <>{Icon.copy}클릭해서 복사</>}</small></button>
    </section>
    <section className="pi-card" aria-labelledby="pi-source-title">
      <div className="pi-section-head"><div><h2 id="pi-source-title">{mode === "goal" ? "어떤 목표를 이루고 싶나요" : "계획 붙여넣기"}</h2><p className="pi-lead">{mode === "goal" ? "막연한 목표도 괜찮아요 작은 행동으로 바꿔 드려요" : "마크다운, 자유로운 문장, Molip JSON 모두 괜찮아요"}</p></div><button className="pi-small" disabled={locked} onClick={() => { resetDraft(); setMode("import"); setSource(SAMPLE_PLAN); }}>예제로 시작</button></div>
      <label className="pi-sr" htmlFor="pi-source">{mode === "goal" ? "나의 목표" : "원본 계획"}</label><textarea id="pi-source" className={`pi-source ${mode === "goal" ? "pi-source-goal" : ""}`} value={source} disabled={locked} maxLength={mode === "goal" ? 120 : undefined} placeholder={mode === "goal" ? "예: 갓생살기, 이사 준비하기, 포트폴리오 만들기" : "# 나의 계획\n## 첫 번째 단계\n- 해야 할 일\n\n또는 AI의 답변을 그대로 붙여넣으세요"} onChange={(e) => { resetDraft(); setSource(e.target.value); setBrief({ ...EMPTY_BRIEF }); }} />
      <div className="pi-input-meta"><span>{source.length.toLocaleString()}자</span><label className="pi-file">{Icon.file}JSON 파일 열기<input type="file" accept=".json,application/json" disabled={locked} onChange={async (event) => { const file = event.target.files?.[0]; event.target.value = ""; if (!file) return; if (file.size > 48000) { setError("48 KB 이내 파일을 선택해 주세요"); return; } resetDraft(); setMode("import"); setSource(await file.text()); }} /></label></div>
      {mode === "goal" && <section className="pi-questions" ref={questions} tabIndex={-1} aria-label="목표 구체화">
        <label className="pi-field">1. 완료했을 때 어떤 모습이면 좋을까요<textarea value={brief.outcome} disabled={locked} maxLength={400} placeholder={goalExamples(source)[0]} onChange={e => updateBrief({ outcome: e.target.value })} /></label>
        {goalExamples(source).length > 1 && <div className="pi-suggestions" aria-label="원하는 결과 예시">{goalExamples(source).map(example => <button key={example} disabled={locked} onClick={() => updateBrief({ outcome: example })}>{example}</button>)}</div>}
        <label className="pi-field">2. 언제까지, 또는 얼마나 해 볼까요<input value={brief.horizon} disabled={locked} maxLength={80} placeholder="예: 2주 동안, 10월 말까지, 미정" onChange={e => updateBrief({ horizon: e.target.value })} /></label>
        <div className="pi-suggestions" aria-label="기간 선택">{["1주 동안", "2주 동안", "1개월 동안", "미정"].map(value => <button key={value} disabled={locked} aria-pressed={brief.horizon === value} onClick={() => updateBrief({ horizon: value })}>{value}</button>)}</div>
        <label className="pi-field">3. 한 번에 얼마나 시간을 쓸 수 있나요<select value={brief.minutes} disabled={locked} onChange={e => updateBrief({ minutes: e.target.value })}><option value="">선택해 주세요</option>{["10", "20", "30", "60", "미정"].map(value => <option value={value} key={value}>{value === "미정" ? value : `${value}분`}</option>)}</select></label>
        <div className="pi-actions"><button className="pi-primary" disabled={locked} onClick={basicGoal}>기본 초안 만들기{Icon.arrow}</button></div><p className="pi-subtle">목표 유형별 행동 예시로 기본 초안을 만들거나, 아래 AI로 시작할 행동을 고를 수 있어요 입력한 조건으로 제안만 만들고, 저장 전 내용을 수정할 수 있으며 날짜는 자동 확정하지 않아요</p>
      </section>}
      {mode === "import" && <div className="pi-actions"><button className="pi-primary" disabled={locked || !source.trim()} onClick={() => void arrange()}>양식으로 정리{Icon.arrow}</button></div>}
      <details className="pi-help"><summary>어떤 양식을 지원하나요{Icon.plus}</summary><p># 프로젝트, ## 단계, - 할 일 형태와 Molip JSON을 바로 읽어요 표나 자유로운 문장은 아래 브라우저 AI로 정리해 주세요</p></details>
    </section>
    {serverAi && !extension && <section className="pi-card pi-server" aria-labelledby="pi-server-title">
      <div className="pi-section-head"><div><h2 id="pi-server-title">서버 AI로 날짜까지 계획하기</h2><p className="pi-lead">목표와 쓸 수 있는 시간을 적으면 AI가 단계와 할 일을 나누고, 날짜와 가능 여부는 몰입이 계산해요</p></div>{serverAi.status && <span className="pi-badge">오늘 {serverAi.status.quota.remaining}/{serverAi.status.quota.limit}회 남음</span>}</div>
      {!account ? <p className="pi-subtle">로그인하면 사용할 수 있어요</p>
        : !serverAi.status ? <p className="pi-subtle">사용 가능 여부를 확인하고 있어요</p>
        : !serverAi.status.consent.accepted ? <div className="pi-consent">
          <label className="pi-check"><input type="checkbox" checked={consentChecked} onChange={(e) => setConsentChecked(e.target.checked)} />입력한 목표를 미국 Anthropic의 Claude API로 보내 계획 초안을 만드는 데 동의합니다</label>
          <p className="pi-subtle">버튼을 누를 때만 그 목표를 보내요 몰입은 목표 원문을 저장하지 않고, 만든 초안은 같은 요청을 다시 받을 수 있도록 24시간만 보관해요 동의하지 않아도 다른 기능은 그대로 쓸 수 있어요 건강, 재무 같은 민감한 정보는 적지 않는 것을 권해요 <a href="/privacy" target="_blank" rel="noreferrer">개인정보 처리방침</a></p>
          <div className="pi-actions"><button className="pi-small" disabled={!consentChecked} onClick={() => void acceptServerAi()}>동의하고 계속</button></div>
        </div>
        : intakeQuestions.length > 0 ? <section className="pi-intake" ref={intake} tabIndex={-1} aria-label="계획 사전 확인">
          <p className="pi-subtle">답변에는 하루 사용량이 들지 않아요 답하지 않으면 AI가 값을 가정할 수 있어요</p>
          {intakeQuestions.map(question => <div className="pi-intake-question" key={question.id}>
            <label className="pi-field" htmlFor={`pi-intake-${question.id}`}>{question.prompt}</label>
            <div className="pi-suggestions" role="group" aria-label={question.prompt}>{[...question.options, "미정"].map(option => <button key={option} disabled={locked} aria-pressed={intakeAnswers[question.id] === option} onClick={() => setIntakeAnswers(answers => ({ ...answers, [question.id]: answers[question.id] === option ? "" : option }))}>{option}</button>)}</div>
            <input id={`pi-intake-${question.id}`} aria-label={`${question.prompt} 직접 입력`} placeholder="직접 적어도 좋아요" value={intakeAnswers[question.id] ?? ""} maxLength={400} disabled={locked} onChange={event => setIntakeAnswers(answers => ({ ...answers, [question.id]: event.target.value }))} />
          </div>)}
          <div className="pi-actions"><button className="pi-accent" disabled={locked || serverAi.status.quota.remaining === 0} onClick={() => void generateOnServer("answers")}>답변 반영해 만들기</button><button disabled={locked || serverAi.status.quota.remaining === 0} onClick={() => void generateOnServer("original")}>이대로 만들기</button></div>
        </section>
        : <div className="pi-actions"><button className="pi-accent" disabled={locked || !source.trim() || serverAi.status.quota.remaining === 0} onClick={() => void generateOnServer()}>서버 AI로 계획 만들기{Icon.arrow}</button><span className="pi-right">{serverAi.status.quota.remaining === 0 ? "오늘 사용량을 모두 썼어요 내일 다시 쓸 수 있어요" : `하루 ${serverAi.status.quota.limit}회 · 최대 ${SERVER_GOAL_CHARS.toLocaleString()}자`}</span></div>}
    </section>}
    <section className="pi-card pi-gpu" aria-labelledby="pi-gpu-title">
      <div className="pi-section-head"><div><h2 id="pi-gpu-title">{mode === "goal" ? "내 조건에 맞는 시작용 계획" : "자유로운 글도 정리해요"}</h2><p className="pi-lead">{gpuStatus}</p></div>{Icon.spark}</div>
      <label className="pi-switch"><span><strong>모델을 내려받아 이 기기에서 AI 사용</strong><small>Qwen 2.5 · 1.5B · 첫 다운로드 약 0.9 GB · GPU 메모리 약 1.6 GB</small></span><span className="pi-switch-track"><input type="checkbox" checked={allowGpu} disabled={locked || !gpuAvailable} onChange={(e) => setAllowGpu(e.target.checked)} /></span></label>
      <div className="pi-actions"><button className="pi-accent" disabled={locked || !allowGpu || !gpuAvailable || !source.trim()} onClick={() => void arrange(true)}>{mode === "goal" ? "AI로 시작 행동 고르기" : "브라우저 AI로 정리"}</button><button disabled={locked} onClick={async () => { try { await (await import("./gpu")).clearGpuCache(); setNotice("이 도구의 AI 모델 캐시를 삭제했어요"); } catch { setError("모델 캐시를 삭제하지 못했어요"); } }}>모델 삭제</button><span className="pi-right">AI 입력은 최대 {MAX_AI_CHARS.toLocaleString()}자 · 기기에 따라 준비 시간이 길 수 있어요</span></div>
      {busy && <><div className="pi-progress"><progress value={progress} max={1} aria-label={progress === undefined ? "AI 초안 생성 중" : "AI 모델 준비 진행률"} /><button className="pi-small" onClick={() => void cancel()}>취소</button></div><p>{elapsed}초 경과 · 초안 생성 중 응답이 45초 이상 멈추면 종료해요</p></>}
    </section>
    <div className="pi-feedback" aria-live="polite">{notice && <p role="status">{notice}</p>}{error && <p className="pi-error" role="alert">{error}</p>}</div>
    {result && <section className="pi-card pi-preview" ref={preview} tabIndex={-1} aria-labelledby="pi-preview-title">
      <div className="pi-section-head"><div><h2 id="pi-preview-title">가져올 계획</h2><p className="pi-lead">{result.method === "server" ? "AI가 나눈 할 일에 몰입이 날짜를 배치했어요 저장 전에 모두 바꿀 수 있어요" : "단계와 할 일을 바로 고칠 수 있고, 날짜는 자동으로 확정하지 않아요"}</p></div><span className="pi-badge pi-badge-accent">{stageCount}단계 · {taskCount}개 할 일</span></div>
      {analysis && <section className="pi-analysis" aria-label="계산 결과">
        <p><strong>{VERDICT_LABEL[analysis.feasibility]}</strong>{analysis.feasibility_basis === "scope" ? " · 쓸 수 있는 시간을 몰라 목표 범위만 보고 판단했어요" : analysis.window_end_date ? ` · ${analysis.window_end_date}까지 기준` : ""}</p>
        <p>{analysis.availability_summary ? `쓸 수 있는 시간: ${analysis.availability_summary} · 주 ${analysis.weekly_capacity_minutes}분` : "쓸 수 있는 시간을 알 수 없어 날짜를 정하지 않았어요"}</p>
        <p>할 일 합계 {analysis.total_minutes}분{analysis.projected_end_date ? ` · 예상 마무리 ${analysis.projected_end_date}` : ""}</p>
        {analysis.missing_inputs.length > 0 && <div>
          {analysis.missing_inputs.map(field => <p key={field}>{field === "availability" ? "쓸 수 있는 시간을 알 수 없어 가정으로 계산했어요" : "기간을 알 수 없어 기간 없이 계산했어요"}</p>)}
          <div className="pi-actions"><button className="pi-small" disabled={locked || serverAi?.status?.quota.remaining === 0} onClick={() => { generationKey.current = crypto.randomUUID(); openIntake(analysis.missing_inputs); }}>조건을 적고 다시 만들기</button><small className="pi-subtle">다시 만들면 하루 사용량 1회를 사용해요</small></div>
        </div>}
        {analysis.scope.reason && <p className="pi-subtle">{analysis.scope.reason}</p>}
        {[["확인할 질문", analysis.questions], ["운영 규칙", analysis.rules], ["안전 안내", analysis.safety_notes], ["가정", analysis.assumptions]].map(([label, items]) => (items as string[]).length ? <div key={label as string}><h3>{label as string}</h3><ul>{(items as string[]).map((item) => <li key={item}>{item}</li>)}</ul></div> : null)}
      </section>}
      {result.warnings.map((warning) => <p className="pi-warning" key={warning}>{warning}</p>)}
      <label className="pi-field pi-project-name">프로젝트 이름<input value={result.plan.project.name} maxLength={120} disabled={locked} onChange={(e) => edit((plan) => { plan.project.name = e.target.value; })} /></label>
      {result.plan.stages.map((stage, si) => <section className="pi-stage" key={si}>
        <div className="pi-stage-head"><span className="pi-stage-tag">STAGE {si + 1}</span><input aria-label={`단계 ${si + 1} 이름`} value={stage.title} maxLength={120} disabled={locked} onChange={(e) => edit((plan) => { plan.stages[si].title = e.target.value; })} /></div>
        {stage.tasks.map((task, ti) => <div className="pi-task" key={ti}><div className="pi-task-title"><span aria-hidden="true"></span><input aria-label={`단계 ${si + 1} 할 일 ${ti + 1}`} value={task.title} maxLength={300} disabled={locked} onChange={(e) => edit((plan) => { plan.stages[si].tasks[ti].title = e.target.value; })} /><button aria-label={`할 일 ${ti + 1} 제거`} disabled={locked || stage.tasks.length <= 1} onClick={() => edit((plan) => { plan.stages[si].tasks.splice(ti, 1); })}>{Icon.close}</button></div><details><summary>{Icon.chevron}메모 · 일정{task.notes ? " · 메모 있음" : ""}</summary><label className="pi-field">메모<textarea value={task.notes} maxLength={5000} disabled={locked} onChange={(e) => edit((plan) => { plan.stages[si].tasks[ti].notes = e.target.value; })} /></label><div className="pi-grid"><label className="pi-field">예정일<input type="date" value={task.scheduled_date ?? ""} disabled={locked} onChange={(e) => edit((plan) => { plan.stages[si].tasks[ti].scheduled_date = e.target.value || null; })} /></label><label className="pi-field">소요 시간(분) · 미정은 0<input type="number" min={0} max={10080} value={task.estimate_minutes} disabled={locked} onChange={(e) => edit((plan) => { plan.stages[si].tasks[ti].estimate_minutes = Number(e.target.value); })} /></label></div><label className="pi-field">우선순위<select value={task.priority} disabled={locked} onChange={(e) => edit((plan) => { plan.stages[si].tasks[ti].priority = Number(e.target.value); })}>{[0,1,2,3,4].map((v) => <option value={v} key={v}>{v === 2 ? "2 · 기본" : v}</option>)}</select></label></details></div>)}
        <div className="pi-actions"><button className="pi-small" disabled={locked || stage.tasks.length >= 25 || taskCount >= 100} onClick={() => edit((plan) => { plan.stages[si].tasks.push(emptyTask("새 할 일")); })}>{Icon.plus}할 일 추가</button></div>
        <details><summary>{Icon.chevron}단계 설명과 기간</summary><label className="pi-field">설명<textarea value={stage.description} disabled={locked} maxLength={1000} onChange={(e) => edit((plan) => { plan.stages[si].description = e.target.value; })} /></label><div className="pi-grid"><label className="pi-field">시작일<input type="date" value={stage.start_date ?? ""} disabled={locked} onChange={(e) => edit((plan) => { plan.stages[si].start_date = e.target.value || null; })} /></label><label className="pi-field">종료일<input type="date" value={stage.target_date ?? ""} disabled={locked} onChange={(e) => edit((plan) => { plan.stages[si].target_date = e.target.value || null; })} /></label></div></details>
      </section>)}
      {!extension && <div className="pi-account">{account ? <div><span aria-hidden="true">{account.slice(0, 1)}</span><div><small>저장할 계정</small><strong>{account}</strong></div></div> : <><p>미리보기는 로그인 없이 사용할 수 있어요 저장하려면 Molip에 로그인해 주세요</p><button className="pi-small" onClick={login}>로그인 / 계정 확인</button></>}</div>}
      {!extension && authError && <p className="pi-account-note" role="status">{authError}</p>}
      {submitted && !saved && !saving && <p className="pi-warning">저장 결과를 확인할 때까지 초안을 유지해요 같은 내용으로 다시 시도해 주세요 수정본이 필요하면 JSON을 내려받을 수 있어요</p>}
      <label className="pi-check"><input type="checkbox" checked={confirmed} disabled={busy || saving || Boolean(saved)} onChange={(e) => setConfirmed(e.target.checked)} />내용을 확인했고 새 로드맵으로 가져옵니다</label>
      {saveUnavailableReason && <div className="pi-warning" role="status"><p>{saveUnavailableReason}</p>{refreshConnection && <button onClick={refreshConnection}>저장 연결 다시 확인</button>}</div>}
      <div className="pi-actions"><button className="pi-accent" disabled={busy || saving || Boolean(saved) || Boolean(saveUnavailableReason) || !confirmed || (!extension && !account)} onClick={() => void save()}>{saving ? "처리 중…" : extension ? "Molip에서 저장하기" : "새 로드맵으로 저장"}{!saving && Icon.arrow}</button><button disabled={busy || saving} onClick={download}>{Icon.download}JSON 내려받기</button></div>
      {saved && <div className="pi-success" role="status"><p>{extension ? "Molip 확인 화면을 열었어요 그곳에서 저장을 완료해 주세요" : "새 로드맵을 저장했어요"}</p><a href={saved.url} target={extension ? "_blank" : undefined} rel="noreferrer">{saved.label}{Icon.arrow}</a><button className="pi-small" onClick={() => { resetDraft(); setSource(""); }}>다른 계획 가져오기</button></div>}
    </section>}
    <footer className="pi-footer">정리는 이 기기에서 처리하고, 저장을 선택하면 정리한 계획만 Molip으로 전달돼요<br />서버 AI를 쓰면 입력한 목표를 Anthropic의 Claude로 보내 초안을 만들어요 입력한 원문은 서버에 저장하지 않아요</footer>
    </div>
  </main>;
}
