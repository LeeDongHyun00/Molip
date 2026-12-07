import { useEffect, useRef } from "react";

import { useI18n } from "../i18n";

const INTRO_STORY_SCENE_COUNT = 4;

type StoryCase = "moving" | "exam";

export function introStoryProgressFromCenters(
  viewportCenter: number,
  centers: readonly number[],
): number {
  if (centers.length < 2 || viewportCenter <= centers[0]) return 0;
  const lastIndex = centers.length - 1;
  if (viewportCenter >= centers[lastIndex]) return lastIndex;

  for (let index = 0; index < lastIndex; index += 1) {
    const start = centers[index];
    const end = centers[index + 1];
    if (viewportCenter <= end) {
      const span = Math.max(1, end - start);
      return index + (viewportCenter - start) / span;
    }
  }

  return lastIndex;
}

function OpenAiMark({ className = "" }: { className?: string }) {
  return (
    <img
      className={className}
      src="/assets/brand/openai-mark.svg"
      alt=""
      draggable={false}
    />
  );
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

function MolipToolCard({ kind }: { kind: StoryCase }) {
  const { t } = useI18n();
  const moving = kind === "moving";

  return (
    <section className="intro-chatgpt-tool" aria-label={t("Molip 로드맵 결과")}>
      <header>
        <span><img src="/assets/figma/brand-mark.svg" alt="" /></span>
        <strong>Molip</strong>
      </header>
      <div>
        <h3>{moving ? t("이사 준비") : t("XX 자격증 준비")}</h3>
        <p>{moving ? t("5단계 15개 할 일") : t("3단계 15개 할 일")}</p>
      </div>
      <ol aria-hidden="true">
        {(moving ? [1, 2, 3, 4, 5] : [1, 2, 3]).map((step) => <li key={step} />)}
      </ol>
      <button type="button" tabIndex={-1}>{t("Molip에서 열기")}<span>↗</span></button>
    </section>
  );
}

function ChatGptScene({ kind }: { kind: StoryCase }) {
  const { t } = useI18n();
  const moving = kind === "moving";

  return (
    <article
      className={`intro-chatgpt-scene is-${kind}`}
      aria-label={moving ? t("ChatGPT에서 이사 로드맵 만들기") : t("ChatGPT에서 자격증 로드맵 만들기")}
    >
      <header className="intro-chatgpt-bar">
        <span aria-hidden="true"><OpenAiMark /></span>
        <strong>ChatGPT</strong>
        <i aria-hidden="true">•••</i>
      </header>

      <div className="intro-chatgpt-conversation">
        <p className="intro-chatgpt-user">
          {moving
            ? t("1주일 뒤에 이사해 혼자 준비할 수 있도록 빠뜨리는 일 없이 계획해줘")
            : t("3주 뒤 XX 자격증 시험에 합격할 수 있도록 공부 로드맵을 만들어줘")}
        </p>
        <div className="intro-chatgpt-answer">
          <span aria-hidden="true"><OpenAiMark /></span>
          <div>
            <p>
              {moving
                ? t("좋아요 이사 당일까지 필요한 일을 순서대로 나눴어요")
                : t("좋아요 남은 21일을 진단 학습 실전으로 나눴어요")}
            </p>
            <MolipToolCard kind={kind} />
          </div>
        </div>
      </div>

      <div className="intro-chatgpt-composer" aria-hidden="true">
        <span>＋</span><i /><i />
      </div>
    </article>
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
        <strong>{t("오늘 할 일")}</strong>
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

function MovingPlan() {
  const { t } = useI18n();
  const stages = [
    ["D−7", t("예약 확인")],
    ["D−5", t("비우기")],
    ["D−3", t("방별 포장")],
    ["D−1", t("주소 변경")],
    ["D−day", t("최종 점검")],
  ];

  return (
    <div className="intro-example-plan intro-moving-plan">
      <header>
        <span className="intro-example-plan-icon"><img src="/assets/figma/nav-roadmap.svg" alt="" /></span>
        <strong>{t("이사 준비")}</strong>
      </header>
      <ProgressBar value={0} total={15} label={t("이사 로드맵 완료도")} />
      <ol className="intro-moving-path">
        {stages.map(([date, label], index) => (
          <li key={date}>
            <span>{index + 1}</span>
            <b>{date}</b>
            <small>{label}</small>
          </li>
        ))}
      </ol>
      <TodayHandoff kind="moving" />
    </div>
  );
}

function ExamPlan() {
  const { t } = useI18n();
  const weeks = [
    [t("1주차"), [t("진단 20문제"), t("출제 범위 확인"), t("취약 영역 3개 선정")]],
    [t("2주차"), [t("기출 2회"), t("오답 유형 분류"), t("취약 영역 보강")]],
    [t("3주차"), [t("모의고사 2회"), t("시간 배분 점검"), t("전날 준비")]],
  ] as const;

  return (
    <div className="intro-example-plan intro-exam-plan">
      <header>
        <span className="intro-example-plan-icon"><img src="/assets/figma/nav-roadmap.svg" alt="" /></span>
        <strong>{t("XX 자격증 준비")}</strong>
      </header>
      <ProgressBar value={0} total={15} label={t("자격증 로드맵 완료도")} />
      <div className="intro-exam-board">
        {weeks.map(([week, tasks]) => (
          <section key={week}>
            <header><b>{week}</b></header>
            {tasks.map((task) => <p key={task}><i />{task}</p>)}
          </section>
        ))}
      </div>
      <TodayHandoff kind="exam" />
    </div>
  );
}

function ProductScene({ kind }: { kind: StoryCase }) {
  const { t } = useI18n();
  return (
    <article
      className={`intro-product-scene is-${kind}`}
      aria-label={kind === "moving" ? t("이사 로드맵 예시") : t("자격증 로드맵 예시")}
    >
      <div className="intro-product-bar">
        <span><img src="/assets/figma/brand-mark.svg" alt="" /></span>
        <strong>Molip</strong>
        <i aria-hidden="true" />
      </div>
      {kind === "moving" ? <MovingPlan /> : <ExamPlan />}
    </article>
  );
}

export function IntroRoadmapExamples({ onContinue }: { onContinue(): void }) {
  const { locale, t } = useI18n();
  const trackRef = useRef<HTMLDivElement | null>(null);
  const stepElements = useRef<Array<HTMLDivElement | null>>([]);
  const layerElements = useRef<Array<HTMLDivElement | null>>([]);
  const activeIndex = useRef(0);

  const storyLines = [
    t("1주일 뒤 이사를 빠뜨림 없이 준비할 계획을 만들어줘"),
    t("다섯 단계의 이사 계획이 오늘 할 일로 이어져요"),
    t("3주 뒤 자격증 시험에 합격할 공부 계획을 만들어줘"),
    t("세 주의 공부 계획이 오늘 할 일로 이어져요"),
  ];

  useEffect(() => {
    if (typeof window === "undefined") return undefined;

    const desktopMedia = window.matchMedia("(min-width: 901px)");
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
    let centers: number[] = [];
    let frame = 0;
    let trackVisible = true;

    const clearDesktopStyles = () => {
      layerElements.current.forEach((layer) => {
        if (!layer) return;
        layer.style.removeProperty("opacity");
        layer.style.removeProperty("transform");
        layer.classList.remove("is-active");
        layer.removeAttribute("aria-hidden");
      });
      stepElements.current.forEach((step) => step?.classList.remove("is-active"));
      trackRef.current?.style.removeProperty("--story-progress");
    };

    const measure = () => {
      centers = stepElements.current.flatMap((step) => {
        if (!step) return [];
        const rect = step.getBoundingClientRect();
        return rect.top + window.scrollY + rect.height / 2;
      });
    };

    const renderDesktopStory = () => {
      frame = 0;
      if (!desktopMedia.matches || reducedMotion.matches || !trackVisible || centers.length < 2) return;

      const progress = introStoryProgressFromCenters(
        window.scrollY + window.innerHeight / 2,
        centers,
      );
      const nextActiveIndex = Math.max(
        0,
        Math.min(INTRO_STORY_SCENE_COUNT - 1, Math.round(progress)),
      );

      trackRef.current?.style.setProperty("--story-progress", progress.toFixed(4));
      layerElements.current.forEach((layer, index) => {
        if (!layer) return;
        const distance = Math.abs(progress - index);
        const proximity = Math.max(0, Math.min(1, 1 - distance));
        const opacity = proximity ** 3;
        const translate = Math.max(-56, Math.min(56, (index - progress) * 56));
        layer.style.opacity = opacity.toFixed(3);
        layer.style.transform = `translate3d(0, ${translate.toFixed(2)}px, 0)`;
      });

      if (activeIndex.current !== nextActiveIndex) {
        activeIndex.current = nextActiveIndex;
      }
      layerElements.current.forEach((layer, index) => {
        const active = index === nextActiveIndex;
        layer?.classList.toggle("is-active", active);
        layer?.setAttribute("aria-hidden", String(!active));
      });
      stepElements.current.forEach((step, index) => {
        const active = index === nextActiveIndex;
        step?.classList.toggle("is-active", active);
        step?.querySelector("button")?.setAttribute("aria-current", active ? "step" : "false");
      });
    };

    const requestRender = () => {
      if (!frame) frame = window.requestAnimationFrame(renderDesktopStory);
    };

    const configureLayout = () => {
      if (desktopMedia.matches && !reducedMotion.matches) {
        layerElements.current.forEach((layer) => layer?.classList.remove("is-revealed"));
        measure();
        requestRender();
      } else {
        if (frame) window.cancelAnimationFrame(frame);
        frame = 0;
        clearDesktopStyles();
        if (reducedMotion.matches) {
          layerElements.current.forEach((layer) => layer?.classList.add("is-revealed"));
        } else {
          layerElements.current.forEach((layer) => {
            if (!layer) return;
            const rect = layer.getBoundingClientRect();
            if (rect.top < window.innerHeight * 0.92 && rect.bottom > 0) {
              layer.classList.add("is-revealed");
            }
          });
        }
      }
    };

    const trackObserver = new window.IntersectionObserver(([entry]) => {
      trackVisible = Boolean(entry?.isIntersecting);
      if (trackVisible) requestRender();
    }, { rootMargin: "280px 0px", threshold: 0 });

    const revealObserver = new window.IntersectionObserver((entries) => {
      if (desktopMedia.matches || reducedMotion.matches) return;
      entries.forEach((entry) => {
        if (!entry.isIntersecting) return;
        entry.target.classList.add("is-revealed");
        revealObserver.unobserve(entry.target);
      });
    }, { rootMargin: "0px 0px -8%", threshold: 0.16 });

    if (trackRef.current) trackObserver.observe(trackRef.current);
    layerElements.current.forEach((layer) => {
      if (layer) revealObserver.observe(layer);
    });

    const resizeObserver = new window.ResizeObserver(() => {
      measure();
      requestRender();
    });
    if (trackRef.current) resizeObserver.observe(trackRef.current);

    window.addEventListener("scroll", requestRender, { passive: true });
    window.addEventListener("resize", configureLayout, { passive: true });
    desktopMedia.addEventListener("change", configureLayout);
    reducedMotion.addEventListener("change", configureLayout);
    void document.fonts?.ready.then(() => {
      measure();
      requestRender();
    });
    configureLayout();

    return () => {
      if (frame) window.cancelAnimationFrame(frame);
      window.removeEventListener("scroll", requestRender);
      window.removeEventListener("resize", configureLayout);
      desktopMedia.removeEventListener("change", configureLayout);
      reducedMotion.removeEventListener("change", configureLayout);
      trackObserver.disconnect();
      revealObserver.disconnect();
      resizeObserver.disconnect();
    };
  }, []);

  const selectScene = (index: number) => {
    const step = stepElements.current[index];
    if (!step) return;
    const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    step.scrollIntoView({ behavior: reduceMotion ? "auto" : "smooth", block: "center" });
  };

  return (
    <section
      id="roadmap-examples"
      className={`intro-examples locale-${locale}`}
      aria-labelledby="intro-examples-title"
    >
      <header className="intro-examples-heading">
        <span className="intro-examples-kicker" role="img" aria-label="ChatGPT">
          <OpenAiMark />
        </span>
        <h2 id="intro-examples-title">
          <span>{t("ChatGPT에서 계획하고")}</span>
          <em>{t("Molip에서 오늘 시작해요")}</em>
        </h2>
        <p>{t("준비 중인 연결 사용 예시")}</p>
      </header>

      <div ref={trackRef} className="intro-examples-scroll">
        <div className="intro-example-steps">
          {storyLines.map((line, index) => (
            <div
              key={line}
              ref={(element) => { stepElements.current[index] = element; }}
              className={`intro-example-step ${index === 0 ? "is-active" : ""}`}
            >
              <button
                type="button"
                aria-current={index === 0 ? "step" : "false"}
                onClick={() => selectScene(index)}
              >
                <strong>{line}</strong>
              </button>
            </div>
          ))}
        </div>

        <div className="intro-example-stage-rail">
          <div className="intro-example-stage">
            <div className="intro-example-stage-scenes">
              <div
                ref={(element) => { layerElements.current[0] = element; }}
                className="intro-example-stage-layer is-active"
              >
                <ChatGptScene kind="moving" />
              </div>
              <div
                ref={(element) => { layerElements.current[1] = element; }}
                className="intro-example-stage-layer"
                aria-hidden="true"
              >
                <ProductScene kind="moving" />
              </div>
              <div
                ref={(element) => { layerElements.current[2] = element; }}
                className="intro-example-stage-layer"
                aria-hidden="true"
              >
                <ChatGptScene kind="exam" />
              </div>
              <div
                ref={(element) => { layerElements.current[3] = element; }}
                className="intro-example-stage-layer"
                aria-hidden="true"
              >
                <ProductScene kind="exam" />
              </div>
            </div>
          </div>
        </div>
      </div>

      <footer className="intro-examples-cta">
        <div aria-hidden="true">
          <span className="intro-examples-cta-gpt"><OpenAiMark /></span>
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
