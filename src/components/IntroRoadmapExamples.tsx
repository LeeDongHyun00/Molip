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
  glyph: string;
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
      eyebrow: t("이사 · 요청"),
      title: t("1주일 뒤에 이사를 가는데, 완벽하게 마칠 수 있도록 계획해줘."),
      detail: t("로드맵 사용 예시"),
      glyph: "⌂",
    },
    {
      id: "moving-roadmap",
      case: "moving",
      phase: "roadmap",
      marker: "02",
      eyebrow: t("이사 · 로드맵"),
      title: t("7일을 5단계로"),
      detail: t("확정 · 비우기 · 포장 · 점검 · 이동"),
      glyph: "↗",
    },
    {
      id: "moving-today",
      case: "moving",
      phase: "today",
      marker: "03",
      eyebrow: t("이사 · 오늘"),
      title: t("큰 가구 치수 확인"),
      detail: t("오늘은 이것만 · 30분 집중"),
      glyph: "✓",
    },
    {
      id: "exam-request",
      case: "exam",
      phase: "request",
      marker: "04",
      eyebrow: t("시험 · 요청"),
      title: t("3주 뒤 XX 자격증 시험이 있어. 합격할 수 있도록 로드맵을 설계해줘."),
      detail: t("로드맵 사용 예시"),
      glyph: "A+",
    },
    {
      id: "exam-roadmap",
      case: "exam",
      phase: "roadmap",
      marker: "05",
      eyebrow: t("시험 · 로드맵"),
      title: t("21일을 3주 보드로"),
      detail: t("진단 · 개념 · 기출 · 실전 · 정리"),
      glyph: "▦",
    },
    {
      id: "exam-today",
      case: "exam",
      phase: "today",
      marker: "06",
      eyebrow: t("시험 · 오늘"),
      title: t("취약 영역 진단 20문제"),
      detail: t("오늘은 이것만 · 50분 집중"),
      glyph: "✓",
    },
  ];

  useEffect(() => {
    if (typeof window === "undefined" || !("IntersectionObserver" in window)) {
      return undefined;
    }

    const observer = new window.IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        const index = Number((entry.target as HTMLElement).dataset.storyIndex);
        if (!Number.isInteger(index)) return;
        beatRatios.current[index] = entry.isIntersecting
          ? entry.intersectionRatio
          : 0;
      });
      setActiveBeat((current) =>
        introStoryIndexFromRatios(current, beatRatios.current)
      );
    }, {
      rootMargin: "-24% 0px -24% 0px",
      threshold: [0, 0.12, 0.24, 0.36, 0.48, 0.6],
    });

    beatElements.current.forEach((element) => {
      if (element) observer.observe(element);
    });
    return () => observer.disconnect();
  }, []);

  const activeStory = storyBeats[activeBeat] ?? storyBeats[0];
  const movingProgress = activeStory.case === "moving"
    && activeStory.phase === "today" ? 1 : 0;
  const examProgress = activeStory.case === "exam"
    && activeStory.phase === "today" ? 1 : 0;

  return (
    <section
      id="roadmap-examples"
      className="intro-examples"
      aria-labelledby="intro-examples-title"
    >
      <header className="intro-examples-heading">
        <span className="intro-examples-kicker">
          <img src="/assets/figma/nav-roadmap.svg" alt="" />
          {t("로드맵 사용 예시")}
        </span>
        <h2 id="intro-examples-title">
          <span>{t("목표만 말하면,")}</span>
          <em>{t("오늘 할 일까지.")}</em>
        </h2>
      </header>

      <div className="intro-examples-scroll">
        <div className="intro-example-steps">
          {storyBeats.map((beat, index) => (
            <div
              key={beat.id}
              ref={(element) => {
                beatElements.current[index] = element;
              }}
              className={`intro-example-step ${activeBeat === index ? "is-active" : ""}`}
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
                  <em aria-hidden="true">{beat.glyph}</em>
                </span>
                <strong>{beat.title}</strong>
                <small>{beat.detail}</small>
              </button>
            </div>
          ))}
        </div>

        <div className="intro-example-stage-rail">
          <div
            className={`intro-example-stage is-${activeStory.case} is-phase-${activeStory.phase}`}
          >
            <div className="intro-example-orbit" aria-hidden="true"><i /><i /><i /></div>

            <article
              className={`intro-example-scene intro-moving-scene ${activeStory.case === "moving" ? "is-active" : ""}`}
              aria-hidden={activeStory.case !== "moving"}
              aria-label={t("이사 로드맵 예시")}
            >
              <div className="intro-example-request">
                <span><i aria-hidden="true">⌂</i>{t("예시")}</span>
                <p>{t("1주일 뒤에 이사를 가는데, 완벽하게 마칠 수 있도록 계획해줘.")}</p>
                <b aria-hidden="true">✦</b>
              </div>

              <div className="intro-example-plan intro-moving-plan">
                <header>
                  <span className="intro-example-plan-icon" aria-hidden="true">⌂</span>
                  <div>
                    <small>{t("누락을 줄이는 7일 계획")}</small>
                    <strong>{t("이사 준비")}</strong>
                  </div>
                  <em>D−7</em>
                </header>
                <ProgressBar
                  value={movingProgress}
                  total={15}
                  label={t("이사 로드맵 완료도")}
                />
                <ol className="intro-moving-path">
                  {[
                    ["D−7", t("확정")],
                    ["D−5", t("비우기")],
                    ["D−3", t("포장")],
                    ["D−1", t("점검")],
                    ["D−day", t("이동")],
                  ].map(([date, label], index) => (
                    <li key={date}>
                      <span>{index + 1}</span>
                      <b>{date}</b>
                      <small>{label}</small>
                    </li>
                  ))}
                </ol>
                <div className="intro-example-task">
                  <i>{movingProgress ? "✓" : ""}</i>
                  <strong>{t("큰 가구 치수 확인")}</strong>
                  <span>30m</span>
                </div>
                <div className="intro-example-today">
                  <span><img src="/assets/figma/nav-today.svg" alt="" /></span>
                  <div><small>{t("오늘")}</small><strong>{t("큰 가구 치수 확인")}</strong></div>
                  <span className="intro-example-focus-button" aria-hidden="true">
                    <img src="/assets/figma/icon-play-white.svg" alt="" />
                  </span>
                </div>
              </div>
            </article>

            <article
              className={`intro-example-scene intro-exam-scene ${activeStory.case === "exam" ? "is-active" : ""}`}
              aria-hidden={activeStory.case !== "exam"}
              aria-label={t("자격증 로드맵 예시")}
            >
              <div className="intro-example-request">
                <span><i aria-hidden="true">A+</i>{t("예시")}</span>
                <p>{t("3주 뒤 XX 자격증 시험이 있어. 합격할 수 있도록 로드맵을 설계해줘.")}</p>
                <b aria-hidden="true">✦</b>
              </div>

              <div className="intro-example-plan intro-exam-plan">
                <header>
                  <span className="intro-example-plan-icon" aria-hidden="true">A+</span>
                  <div>
                    <small>{t("합격 기준을 안정적으로 넘기기 위한 3주 계획")}</small>
                    <strong>{t("XX 자격증 준비")}</strong>
                  </div>
                  <em>D−21</em>
                </header>
                <ProgressBar
                  value={examProgress}
                  total={15}
                  label={t("자격증 로드맵 완료도")}
                />
                <div className="intro-exam-board">
                  <section>
                    <header><b>{t("1주차")}</b><span>01–07</span></header>
                    <p><i />{t("범위 확인")}</p>
                    <p><i />{t("핵심 개념")}</p>
                  </section>
                  <section>
                    <header><b>{t("2주차")}</b><span>08–14</span></header>
                    <p><i />{t("기출 풀이")}</p>
                    <p><i />{t("오답 반복")}</p>
                  </section>
                  <section>
                    <header><b>{t("3주차")}</b><span>15–21</span></header>
                    <p><i />{t("모의고사")}</p>
                    <p><i />{t("시험 준비")}</p>
                  </section>
                </div>
                <div className="intro-example-today">
                  <span><img src="/assets/figma/nav-today.svg" alt="" /></span>
                  <div><small>{t("오늘")}</small><strong>{t("취약 영역 진단 20문제")}</strong></div>
                  <span className="intro-example-focus-button" aria-hidden="true">
                    <img src="/assets/figma/icon-play-white.svg" alt="" />
                  </span>
                </div>
              </div>
            </article>
          </div>
        </div>
      </div>

      <footer className="intro-examples-cta">
        <div aria-hidden="true">
          <span><img src="/assets/figma/icon-add-dark.svg" alt="" /></span>
          <i />
          <span><img src="/assets/figma/nav-roadmap.svg" alt="" /></span>
          <i />
          <span><img src="/assets/figma/nav-focus.svg" alt="" /></span>
        </div>
        <h2>{t("당신의 목표도, 오늘 시작할 수 있게.")}</h2>
        <button type="button" onClick={onContinue}>
          {t("내 로드맵 시작하기")}
          <span aria-hidden="true">↗</span>
        </button>
      </footer>
    </section>
  );
}
