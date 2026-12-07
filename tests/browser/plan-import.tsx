import { useState } from "react";
import { createRoot } from "react-dom/client";
import PlanImporter, { type ServerAi } from "../../src/plan-import/PlanImporter";
import { validatePlan, type Plan } from "../../src/plan-import/plan";
import type { GeneratedPlan, PlanGenerationStatus } from "../../src/api";
import { type ModelPlan, parseModelPlan } from "../../supabase/functions/_shared/plan-draft/contract.ts";
import { PROMPT_VERSION } from "../../supabase/functions/_shared/plan-draft/prompt.ts";
import { buildDraft } from "../../supabase/functions/_shared/plan-draft/schedule.ts";
const writes = new Map<string, Plan>();

// Server AI simulation: the real contract check and scheduler run here on this
// hand-written model answer. The Claude call itself is left out because the
// SDK refuses to run in a browser, and the key must never reach one anyway.
const modelAnswer: ModelPlan = {
  project_name: "영어 회화와 체력 회복",
  goal_summary: "8주 동안 영어 회화와 체력 회복을 병행",
  availability: {
    known: true,
    blocks: [
      { scope: "weekdays", per: "day", sessions: null, minutes: 60 },
      { scope: "sat", per: "day", sessions: null, minutes: 180 },
    ],
    rest_days: ["sun"],
    source_quote: "평일에는 하루 60분, 토요일에는 3시간",
  },
  horizon: { value: 8, unit: "weeks", source_quote: "8주 동안" },
  deadline: null,
  scope_assessment: { level: "realistic", reason: "주간 시간이 두 목표를 병행하기에 충분합니다" },
  assumptions: ["운동은 가벼운 유산소부터 시작한다고 가정합니다"],
  questions: ["선호하는 회화 교재가 있나요"],
  safety_notes: ["통증이 있으면 운동을 멈추고 전문가와 상담하세요"],
  rules: ["하루를 놓치면 다음 날 한 가지만 이어서 합니다"],
  stages: [
    { title: "기초 점검", goal: "현재 상태 파악", done_when: "수준과 체력을 기록했다", tasks: [
      { title: "회화 수준 자가 점검하기", notes: "", minutes_min: 30, minutes_max: 45, sessions: 1, priority: 3, days: [] },
    ] },
    { title: "병행 루틴", goal: "두 목표를 매주 연습", done_when: "4주 연속 루틴 유지", tasks: [
      { title: "가벼운 유산소 운동하기", notes: "", minutes_min: 30, minutes_max: 30, sessions: 4, priority: 2, days: [] },
      { title: "회화 표현 말하기 연습하기", notes: "", minutes_min: 25, minutes_max: 30, sessions: 4, priority: 2, days: [] },
      { title: "토요일 집중 회화 세션", notes: "", minutes_min: 120, minutes_max: 150, sessions: 2, priority: 2, days: ["sat"] },
    ] },
  ],
};
const replays = new Map<string, GeneratedPlan>();
// Adapt extraction to the user's intake answers so grounding checks exercise
// composed goals as well as the original fully specified example.
function modelAnswerFor(goal: string): ModelPlan {
  const model = structuredClone(modelAnswer);
  const time = goal.match(/(?:쓸 수 있는 시간|한 번에 쓸 시간): ([^\n]+)/)?.[1];
  if (time) {
    const hours = Number(time.match(/(\d+(?:\.\d+)?)\s*시간/)?.[1] ?? 0);
    const minutes = hours * 60 + Number(time.match(/(\d+)\s*분/)?.[1] ?? 0);
    const sessions = time.match(/주\s*(\d+)회/);
    model.availability = {
      known: minutes > 0,
      blocks: minutes > 0 ? [{
        scope: time.includes("평일") ? "weekdays" : time.includes("주말") ? "weekends" : "everyday",
        per: sessions ? "session" : "day",
        sessions: sessions ? Number(sessions[1]) : null,
        minutes,
      }] : [],
      rest_days: [],
      source_quote: time,
    };
  }
  const period = goal.match(/기간: ([^\n]+)/)?.[1];
  if (period) {
    const match = period.match(/(\d+)\s*(주|개월|달|일|년)/);
    model.horizon = match ? {
      value: Number(match[1]) * (match[2] === "년" ? 12 : 1),
      unit: match[2] === "주" ? "weeks" : match[2] === "일" ? "days" : "months",
      source_quote: period,
    } : null;
  }
  return model;
}
function Fixture() {
  const [lastGoal, setLastGoal] = useState("");
  const [calls, setCalls] = useState(0);
  const [failOnce, setFailOnce] = useState(false);
  const [serverOff, setServerOff] = useState(false);
  const [generations, setGenerations] = useState(0);
  const [status, setStatus] = useState<PlanGenerationStatus>({
    quota: { limit: 5, used: 0, remaining: 5, usage_date: "2026-10-26" },
    consent: { version: "2026-10-31", accepted: false },
  });
  const serverAi: ServerAi = {
    status,
    accept: async () => setStatus((current) => ({ ...current, consent: { ...current.consent, accepted: true } })),
    generate: async (goal, key) => {
      const replay = replays.get(key);
      if (replay) return replay;
      if (status.quota.remaining === 0) throw Error("오늘 쓸 수 있는 서버 AI 계획 생성을 모두 사용했습니다. 내일 다시 시도해 주세요.");
      setLastGoal(goal);
      const draft = {
        ...buildDraft(parseModelPlan(modelAnswerFor(goal)), { goal: goal.trim(), startDate: "2026-10-26" }),
        model: "fixture",
        prompt_version: PROMPT_VERSION,
      };
      const used = status.quota.used + 1;
      const quota = { ...status.quota, used, remaining: status.quota.limit - used };
      setStatus((current) => ({ ...current, quota })); setGenerations((n) => n + 1);
      const result = { ...draft, quota };
      replays.set(key, result);
      return result;
    },
  };
  return <>
    <aside style={{ padding: 16, background: "#fff1ce", fontFamily: "sans-serif" }}>
      <strong>저장 시뮬레이션 · 실제 Molip 데이터에 영향을 주지 않습니다.</strong>
      <p>저장 요청 {calls}회 · 생성된 로드맵 {writes.size}개 · 서버 AI 생성 {generations}회</p>
      <p>사전 확인 예시: “이루고 싶은 것”에 “기타를 배우고 싶어”를 적고, 기간과 시간을 고르지 않은 채 계획 만들기를 누르세요 답변 전에는 생성 횟수가 늘지 않습니다 “아직 모름”을 고른 조건은 다시 묻지 않습니다</p>
      <pre data-testid="server-goal" style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{lastGoal}</pre>
      <label><input type="checkbox" checked={failOnce} onChange={e => setFailOnce(e.target.checked)} />다음 저장의 응답 유실을 재현하기</label>
      <label style={{ marginLeft: 16 }}><input type="checkbox" checked={serverOff} onChange={e => setServerOff(e.target.checked)} />서버 AI가 없는 화면 보기 (기능 플래그 꺼짐)</label>
    </aside>
    <PlanImporter key={serverOff ? "off" : "on"} account="검증용 계정 (이 화면 안에서만 저장)" serverAi={serverOff ? undefined : serverAi} initialMode={location.hash === "#paste" ? "import" : "goal"} onSave={async (plan, key) => {
      validatePlan(plan); setCalls(n => n + 1);
      const before = writes.get(key);
      if (before && JSON.stringify(before) !== JSON.stringify(plan)) throw Error("동일 요청의 내용이 변경되었습니다.");
      writes.set(key, structuredClone(plan));
      if (failOnce) { setFailOnce(false); throw Error("응답 유실 시뮬레이션입니다. 다시 저장해도 같은 로드맵으로 처리됩니다."); }
      return { url: "#simulation-saved", label: "시뮬레이션 저장 완료" };
    }} />
  </>;
}
createRoot(document.getElementById("root")!).render(<Fixture />);
