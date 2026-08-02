import { useEffect, useRef, useState } from "react";

import { useI18n } from "../i18n";

const INTRO_STORY_BEAT_COUNT = 6;
const INTRO_STORY_HYSTERESIS = 0.08;

type StoryCase = "moving" | "exam";
type StoryPhase = "request" | "roadmap" | "today";

interface StoryBeat {
  id: string;
  case: StoryCase;
  phase: StoryPhase;
  marker: string;
  eyebrow: string;
  title: string;
  detail: string;
  badge: string;
}

export function introStoryIndexFromRatios(
  current: number,
  ratios: readonly number[],
  hysteresis = INTRO_STORY_HYSTERESIS,
): number {
  let candidate = current;
  let candidateRatio = ratios[current] ?? 0;

  ratios.forEach((ratio, index) => {
    if (ratio > candidateRatio) {
      candidate = index;
      candidateRatio = ratio;
    }
  });

  if (candidateRatio <= 0 || candidate === current) return current;
  const currentRatio = ratios[current] ?? 0;
  return candidateRatio - currentRatio > hysteresis ? candidate : current;
}

function ProgressBar({
  value,
  total,
  label,
}: {
  value: number;
  total: number;
  label: string;
}) {
  const percent = total > 0 ? Math.round((value / total) * 100) : 0;
  return (
    <div className="intro-example-progress">
      <span
        role="progressbar"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={total}
        aria-valuenow={value}
      >
        <i style={{ width: `${percent}%` }} />
      </span>
      <b>{value} / {total}</b>
    </div>
  );
}

function RequestCard({ kind }: { kind: StoryCase }) {
  const { t } = useI18n();
  const moving = kind === "moving";
  const chips = moving
    ? [t("D−7"), t("혼자 준비"), t("평일 저녁 1시간")]
    : [t("D−21"), t("평일 90분"), t("주말 3시간")];

  return (
    <div className="intro-example-request">
      <div className="intro-example-request-meta">
        <span>{t("내 목표")}</span>
        <b>{t("GPT 연결 미리보기")}</b>
      </div>
      <p>
        {moving
          ? t("1주일 뒤에 이사해 혼자 준비하고 평일에는 저녁 1시간만 쓸 수 있어 빠뜨리는 일 없이 계획해줘")
          : t("3주 뒤 XX 자격증 시험이 있어 평일 90분 주말 3시간으로 합격권을 목표로 계획해줘")}
      </p>
      <div className="intro-example-request-chips" aria-label={t("계획 조건")}>
        {chips.map((chip) => <span key={chip}>{chip}</span>)}
      </div>
    </div>
  );
}

function ProposalStatus() {
  const { t } = useI18n();
  return (
    <div className="intro-example-proposal" aria-label={t("GPT 로드맵 제안")}>
      <span>GPT</span>
      <div>
        <b>{t("로드맵 제안")}</b>
        <small>{t("목표와 기간을 단계와 할 일로 정리")}</small>
      </div>
      <em>{t("검토 후 적용")}</em>
    </div>
  );
}

function TodayTask({ title, duration }: { title: string; duration: string }) {
  return (
    <div className="intro-example-task">
      <i aria-hidden="true" />
      <strong>{title}</strong>
      <span>{duration}</span>
    </div>
  );
}

function TodayHandoff({ kind }: { kind: StoryCase }) {
  const { t } = useI18n();
  const moving = kind === "moving";
  return (
    <section className="intro-example-today" aria-label={t("오늘 할 일로 이어짐")}>
      <header>
        <span><img src="/assets/figma/nav-today.svg" alt="" /></span>
        <div>
          <small>{t("오늘 할 일")}</small>
          <strong>{moving ? t("이사 준비 2개") : t("시험 준비 2개")}</strong>
        </div>
        <em>{moving ? "45m" : "60m"}</em>
      </header>
      <TodayTask
        title={moving ? t("이사업체 시간 확인") : t("취약 영역 진단 20문제")}
        duration={moving ? "15m" : "50m"}
      />
      <TodayTask
        title={moving ? t("큰 가구 치수 확인") : t("오답 기준 만들기")}
        duration={moving ? "30m" : "10m"}
      />
    </section>
  );
}

function MovingPlan({ phase }: { phase: StoryPhase }) {
  const { t } = useI18n();
  const stages = [
    ["D−7", t("예약 확인"), t("3개")],
    ["D−5", t("비우기"), t("3개")],
    ["D−3", t("방별 포장"), t("3개")],
    ["D−1", t("주소 변경"), t("3개")],
    ["D−day", t("최종 점검"), t("3개")],
  ];

  return (
    <div className={`intro-example-plan intro-moving-plan is-phase-${phase}`}>
      <header>
        <span className="intro-example-plan-icon" aria-hidden="true">D7</span>
        <div>
          <small>{t("GPT 계획 초안")}</small>
          <strong>{t("이사 준비")}</strong>
        </div>
        <em>{t("직접 수정 가능")}</em>
      </header>
      <ProgressBar value={0} total={15} label={t("이사 로드맵 완료도")} />
      <ol className="intro-moving-path">
        {stages.map(([date, label, count], index) => (
          <li key={date}>
            <span>{index + 1}</span>
            <b>{date}</b>
            <small>{label}</small>
            <em>{count}</em>
          </li>
        ))}
      </ol>
      <TodayHandoff kind="moving" />
    </div>
  );
}

function ExamPlan({ phase }: { phase: StoryPhase }) {
  const { t } = useI18n();
  const weeks = [
    [t("1주차"), "01–07", [t("진단 20문제"), t("출제 범위 확인"), t("취약 영역 3개 선정")]],
    [t("2주차"), "08–14", [t("기출 2회"), t("오답 유형 분류"), t("취약 영역 보강")]],
    [t("3주차"), "15–21", [t("모의고사 2회"), t("시간 배분 점검"), t("전날 준비")]],
  ] as const;

  return (
    <div className={`intro-example-plan intro-exam-plan is-phase-${phase}`}>
      <header>
        <span className="intro-example-plan-icon" aria-hidden="true">21</span>
        <div>
          <small>{t("GPT 계획 초안")}</small>
          <strong>{t("XX 자격증 준비")}</strong>
        </div>
        <em>{t("직접 수정 가능")}</em>
      </header>
      <ProgressBar value={0} total={15} label={t("자격증 로드맵 완료도")} />
      <div className="intro-exam-board">
        {weeks.map(([week, dates, tasks]) => (
          <section key={week}>
            <header><b>{week}</b><span>{dates}</span></header>
            {tasks.map((task) => <p key={task}><i />{task}</p>)}
            <small>{t("5개 업무")}</small>
          </section>
        ))}
      </div>
      <TodayHandoff kind="exam" />
    </div>
  );
}

function ProductScene({ kind, phase }: { kind: StoryCase; phase: StoryPhase }) {
  const { t } = useI18n();
  return (
    <article
      className={`intro-example-scene intro-${kind}-scene is-phase-${phase}`}
      aria-label={kind === "moving" ? t("이사 로드맵 예시") : t("자격증 로드맵 예시")}
    >
      <RequestCard kind={kind} />
      {kind === "moving" ? <MovingPlan phase={phase} /> : <ExamPlan phase={phase} />}
    </article>
  );
}

function MobileCase({ kind }: { kind: StoryCase }) {
  const { t } = useI18n();
  const moving = kind === "moving";
  return (
    <article className={`intro-example-mobile-case is-${kind}`}>
      <header>
        <span>{moving ? t("이사") : t("자격증 시험")}</span>
        <b>{moving ? t("7일 계획") : t("3주 계획")}</b>
        <em>{moving ? "D−7" : "D−21"}</em>
      </header>
      <RequestCard kind={kind} />
      <ProposalStatus />
      <div className="intro-example-mobile-product">
        {moving ? <MovingPlan phase="today" /> : <ExamPlan phase="today" />}
      </div>
    </article>
  );
}

export function IntroRoadmapExamples({ onContinue }: { onContinue(): void }) {
  const { t } = useI18n();
  const [activeBeat, setActiveBeat] = useState(0);
  const beatElements = useRef<Array<HTMLDivElement | null>>([]);
  const beatRatios = useRef<number[]>(
    Array.from({ length: INTRO_STORY_BEAT_COUNT }, () => 0),
  );

  const storyBeats: StoryBeat[] = [
    {
      id: "moving-request",
      case: "moving",
      phase: "request",
      marker: "01",
      eyebrow: t("이사 · GPT에 요청"),
      title: t("1주일 뒤에 이사해 혼자 준비하고 평일에는 저녁 1시간만 쓸 수 있어 빠뜨리는 일 없이 계획해줘"),
      detail: t("기간과 조건을 함께 전달"),
      badge: "GPT",
    },
    {
      id: "moving-roadmap",
      case: "moving",
      phase: "roadmap",
      marker: "02",
      eyebrow: t("이사 · 계획 초안"),
      title: t("D−7부터 이사 당일까지 다섯 단계"),
      detail: t("예약 확인 · 비우기 · 방별 포장 · 주소 변경 · 최종 점검"),
      badge: "D7",
    },
    {
      id: "moving-today",
      case: "moving",
      phase: "today",
      marker: "03",
      eyebrow: t("이사 · 오늘 시작"),
      title: t("이사업체 시간과 큰 가구 치수 확인"),
      detail: t("오늘 2개 · 45분 · 시작 전 0 / 15"),
      badge: t("오늘"),
    },
    {
      id: "exam-request",
      case: "exam",
      phase: "request",
      marker: "04",
      eyebrow: t("시험 · GPT에 요청"),
      title: t("3주 뒤 XX 자격증 시험이 있어 평일 90분 주말 3시간으로 합격권을 목표로 계획해줘"),
      detail: t("기간과 공부 가능 시간을 함께 전달"),
      badge: "GPT",
    },
    {
      id: "exam-roadmap",
      case: "exam",
      phase: "roadmap",
      marker: "05",
      eyebrow: t("시험 · 계획 초안"),
      title: t("21일을 진단 학습 실전으로 나눈 세 주"),
      detail: t("진단과 개념 · 기출과 오답 · 모의고사와 최종 점검"),
      badge: "21",
    },
    {
      id: "exam-today",
      case: "exam",
      phase: "today",
      marker: "06",
      eyebrow: t("시험 · 오늘 시작"),
      title: t("취약 영역 진단 20문제"),
      detail: t("오늘 2개 · 60분 · 시작 전 0 / 15"),
      badge: t("오늘"),
    },
  ];

  useEffect(() => {
    if (typeof window === "undefined" || !("IntersectionObserver" in window)) {
      return undefined;
    }

    const desktopMedia = window.matchMedia("(min-width: 901px)");
    let observer: IntersectionObserver | null = null;

    const connectObserver = () => {
      observer?.disconnect();
      observer = null;
      beatRatios.current.fill(0);
      if (!desktopMedia.matches) {
        setActiveBeat(0);
        return;
      }

      observer = new window.IntersectionObserver((entries) => {
        entries.forEach((entry) => {
          const index = Number((entry.target as HTMLElement).dataset.storyIndex);
          if (!Number.isInteger(index)) return;
          beatRatios.current[index] = entry.isIntersecting ? entry.intersectionRatio : 0;
        });
        setActiveBeat((current) => introStoryIndexFromRatios(current, beatRatios.current));
      }, {
        rootMargin: "-24% 0px -24% 0px",
        threshold: [0, 0.12, 0.24, 0.36, 0.48, 0.6],
      });

      beatElements.current.forEach((element) => {
        if (element) observer?.observe(element);
      });
    };

    connectObserver();
    desktopMedia.addEventListener("change", connectObserver);
    return () => {
      desktopMedia.removeEventListener("change", connectObserver);
      observer?.disconnect();
    };
  }, []);

  const activeStory = storyBeats[activeBeat] ?? storyBeats[0];

  return (
    <section
      id="roadmap-examples"
      className="intro-examples"
      aria-labelledby="intro-examples-title"
    >
      <header className="intro-examples-heading">
        <span className="intro-examples-kicker">
          <b>GPT</b>
          {t("GPT 연결 미리보기")}
        </span>
        <h2 id="intro-examples-title">
          <span>{t("목표를 말하면")}</span>
          <em>{t("오늘 할 일까지")}</em>
        </h2>
        <p>{t("준비 중인 GPT 연결 사용 예시")}</p>
      </header>

      <div className="intro-examples-scroll">
        <div className="intro-example-steps">
          {storyBeats.map((beat, index) => (
            <div
              key={beat.id}
              ref={(element) => {
                beatElements.current[index] = element;
              }}
              className={`intro-example-step ${activeBeat === index ? "is-active" : ""} is-${beat.case}`}
              data-story-index={index}
            >
              <button
                type="button"
                aria-pressed={activeBeat === index}
                onClick={() => setActiveBeat(index)}
              >
                <span className="intro-example-step-topline">
                  <i>{beat.marker}</i>
                  <b>{beat.eyebrow}</b>
                  <em aria-hidden="true">{beat.badge}</em>
                </span>
                <strong>{beat.title}</strong>
                <small>{beat.detail}</small>
              </button>
            </div>
          ))}
        </div>

        <div className="intro-example-stage-rail">
          <div className={`intro-example-stage is-${activeStory.case} is-phase-${activeStory.phase}`}>
            <div className="intro-example-stage-status">
              <span>GPT</span>
              <b>{t("로드맵 제안")}</b>
              <em>{t("검토 후 적용")}</em>
            </div>
            <div className="intro-example-stage-scenes">
              <div className={activeStory.case === "moving" ? "is-active" : ""} aria-hidden={activeStory.case !== "moving"}>
                <ProductScene kind="moving" phase={activeStory.case === "moving" ? activeStory.phase : "request"} />
              </div>
              <div className={activeStory.case === "exam" ? "is-active" : ""} aria-hidden={activeStory.case !== "exam"}>
                <ProductScene kind="exam" phase={activeStory.case === "exam" ? activeStory.phase : "request"} />
              </div>
            </div>
          </div>
        </div>
      </div>

      <div className="intro-example-mobile-cases">
        <MobileCase kind="moving" />
        <MobileCase kind="exam" />
      </div>

      <footer className="intro-examples-cta">
        <div aria-hidden="true">
          <span className="intro-examples-cta-gpt">GPT</span>
          <span><img src="/assets/figma/nav-roadmap.svg" alt="" /></span>
          <span><img src="/assets/figma/nav-today.svg" alt="" /></span>
        </div>
        <h2>{t("당신의 목표를 오늘 시작할 수 있게")}</h2>
        <button type="button" onClick={onContinue}>
          {t("내 로드맵 시작하기")}
          <span aria-hidden="true">↗</span>
        </button>
      </footer>
    </section>
  );
}
