import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
} from "react";

import {
  supportedLocales,
  type SupportedLocale,
  useI18n,
} from "../i18n";
import { IntroFlowSection, IntroFooter } from "./IntroFlowSection";
// Intro-only styles ship with this lazily loaded screen, not the app shell.
import "../styles/intro.css";
import "../styles/intro-examples.css";

const INTRO_STEP_COUNT = 3;
const INTRO_AUTOPLAY_MS = 3_800;
const INTRO_SWIPE_THRESHOLD_PX = 48;

export function introStepAfterKey(current: number, key: string): number {
  if (key === "Home") return 0;
  if (key === "End") return INTRO_STEP_COUNT - 1;
  if (key === "ArrowLeft" || key === "ArrowUp") {
    return (current + INTRO_STEP_COUNT - 1) % INTRO_STEP_COUNT;
  }
  if (key === "ArrowRight" || key === "ArrowDown") {
    return (current + 1) % INTRO_STEP_COUNT;
  }
  return current;
}

export function introStepAfterSwipe(
  current: number,
  deltaX: number,
  deltaY = 0,
): number {
  if (
    Math.abs(deltaX) < INTRO_SWIPE_THRESHOLD_PX
    || Math.abs(deltaX) <= Math.abs(deltaY) * 1.25
  ) return current;
  return deltaX < 0
    ? (current + 1) % INTRO_STEP_COUNT
    : (current + INTRO_STEP_COUNT - 1) % INTRO_STEP_COUNT;
}

function usePrefersReducedMotion(): boolean {
  const [reducedMotion, setReducedMotion] = useState(() =>
    typeof window !== "undefined"
      && window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );

  useEffect(() => {
    const query = window.matchMedia("(prefers-reduced-motion: reduce)");
    const update = () => setReducedMotion(query.matches);
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);

  return reducedMotion;
}

export function IntroScreen({ onContinue }: { onContinue(): void }) {
  // The footer stays outside <main> so it is the page's contentinfo landmark.
  return (
    <>
      <IntroMain onContinue={onContinue} />
      <IntroFooter />
    </>
  );
}

function IntroMain({ onContinue }: { onContinue(): void }) {
  const { locale, setLocale, t } = useI18n();
  const [activeStep, setActiveStep] = useState(0);
  const [paused, setPaused] = useState(false);
  const [heroVisible, setHeroVisible] = useState(true);
  const reducedMotion = usePrefersReducedMotion();
  const stage = useRef<HTMLDivElement | null>(null);
  const pointerStart = useRef<{
    x: number;
    y: number;
    type: string;
  } | null>(null);
  const pointerFrame = useRef<number | null>(null);
  const stepButtons = useRef<Array<HTMLButtonElement | null>>([]);

  const stepLabels = [
    t("할 일을 계획하는 장면"),
    t("로드맵을 연결하는 장면"),
    t("집중을 시작하는 장면"),
  ];

  useEffect(() => {
    if (reducedMotion || paused || !heroVisible) return;
    const timer = window.setInterval(() => {
      setActiveStep((current) => (current + 1) % INTRO_STEP_COUNT);
    }, INTRO_AUTOPLAY_MS);
    return () => window.clearInterval(timer);
  }, [heroVisible, paused, reducedMotion]);

  useEffect(() => {
    const element = stage.current;
    if (!element || !("IntersectionObserver" in window)) return undefined;
    const observer = new window.IntersectionObserver(([entry]) => {
      setHeroVisible(entry?.isIntersecting ?? true);
    }, { threshold: 0.12 });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  useEffect(() => () => {
    if (pointerFrame.current !== null) {
      window.cancelAnimationFrame(pointerFrame.current);
    }
  }, []);

  function selectStep(nextStep: number, moveFocus = false) {
    setActiveStep(nextStep);
    if (moveFocus) stepButtons.current[nextStep]?.focus();
  }

  function handleStepKeys(event: KeyboardEvent<HTMLDivElement>) {
    const nextStep = introStepAfterKey(activeStep, event.key);
    if (nextStep === activeStep && !["Home", "End"].includes(event.key)) return;
    event.preventDefault();
    selectStep(nextStep, true);
  }

  function handlePointerMove(event: PointerEvent<HTMLDivElement>) {
    if (
      reducedMotion
      || event.pointerType !== "mouse"
      || pointerFrame.current !== null
    ) return;
    const bounds = event.currentTarget.getBoundingClientRect();
    const x = (event.clientX - bounds.left) / bounds.width - 0.5;
    const y = (event.clientY - bounds.top) / bounds.height - 0.5;
    const target = event.currentTarget;
    pointerFrame.current = window.requestAnimationFrame(() => {
      target.style.setProperty("--intro-shift-x", `${x * 12}px`);
      target.style.setProperty("--intro-shift-y", `${y * 10}px`);
      pointerFrame.current = null;
    });
  }

  function resetPointerShift() {
    if (pointerFrame.current !== null) {
      window.cancelAnimationFrame(pointerFrame.current);
      pointerFrame.current = null;
    }
    stage.current?.style.setProperty("--intro-shift-x", "0px");
    stage.current?.style.setProperty("--intro-shift-y", "0px");
  }

  function finishSwipe(event: PointerEvent<HTMLDivElement>) {
    if (pointerStart.current === null) return;
    const start = pointerStart.current;
    const nextStep = introStepAfterSwipe(
      activeStep,
      event.clientX - start.x,
      event.clientY - start.y,
    );
    pointerStart.current = null;
    if (start.type !== "mouse") setPaused(false);
    if (nextStep !== activeStep) selectStep(nextStep);
  }

  return (
    <main className="intro-shell">
      <header className="intro-header">
        <a className="intro-brand" href="/">
          <span className="brand-mark" aria-hidden="true">
            <img src="/assets/figma/brand-mark.svg" alt="" />
          </span>
          <span>몰입 <i>Molip</i></span>
        </a>
        <div className="intro-header-actions">
          <label className="intro-language-picker">
            <span className="visually-hidden">{t("언어")}</span>
            <select
              aria-label={t("언어")}
              value={locale}
              onChange={(event) =>
                setLocale(event.currentTarget.value as SupportedLocale)
              }
            >
              {supportedLocales.map((option) => (
                <option key={option.value} value={option.value} lang={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </label>
          <button
            className="intro-login-button"
            type="button"
            aria-label={t("로그인")}
            onClick={onContinue}
          >
            <span>{t("로그인")}</span>
            <i aria-hidden="true">↗</i>
          </button>
        </div>
      </header>

      <section className="intro-hero" aria-labelledby="intro-title">
        <div className="intro-message">
          <span className="intro-spark" aria-hidden="true">
            <img src="/assets/figma/brand-mark.svg" alt="" />
          </span>
          <h1 id="intro-title">
            <span>{t("생각을")}</span>
            <span>{t("실제로")}</span>
          </h1>
          <div className="intro-flow-symbols" aria-hidden="true">
            <span className="intro-symbol intro-symbol-add">
              <img src="/assets/figma/icon-add-dark.svg" alt="" />
            </span>
            <i>→</i>
            <span className="intro-symbol">
              <img src="/assets/figma/nav-roadmap.svg" alt="" />
            </span>
            <i>→</i>
            <span className="intro-symbol intro-symbol-focus">
              <img src="/assets/figma/nav-focus.svg" alt="" />
            </span>
          </div>
          <button className="intro-primary-action" type="button" onClick={onContinue}>
            <span aria-hidden="true">→</span>
            <span className="visually-hidden">{t("로그인 화면으로 이동")}</span>
          </button>
        </div>

        <div
          ref={stage}
          className={`intro-product-stage is-step-${activeStep + 1}`}
          aria-label={stepLabels[activeStep]}
          onPointerDown={(event) => {
            pointerStart.current = {
              x: event.clientX,
              y: event.clientY,
              type: event.pointerType,
            };
            if (event.pointerType !== "mouse") setPaused(true);
          }}
          onPointerUp={finishSwipe}
          onPointerCancel={() => {
            if (pointerStart.current?.type !== "mouse") setPaused(false);
            pointerStart.current = null;
          }}
          onPointerMove={handlePointerMove}
          onPointerEnter={() => setPaused(true)}
          onPointerLeave={() => {
            pointerStart.current = null;
            setPaused(false);
            resetPointerShift();
          }}
        >
          <div className="intro-stage-glow" aria-hidden="true" />
          <div className="intro-card-stack" aria-hidden="true">
            <article id="intro-scene-task" className="intro-scene intro-scene-task">
              <div className="intro-window-bar"><i /><i /><i /></div>
              <div className="intro-task-heading">
                <span className="intro-symbol intro-symbol-add">
                  <img src="/assets/figma/icon-add-dark.svg" alt="" />
                </span>
                <b />
              </div>
              <div className="intro-task-row is-complete"><i>✓</i><span /><em /></div>
              <div className="intro-task-row"><i /><span /><em /></div>
              <div className="intro-task-row"><i /><span /><em /></div>
            </article>

            <article id="intro-scene-roadmap" className="intro-scene intro-scene-roadmap">
              <div className="intro-window-bar"><i /><i /><i /></div>
              <div className="intro-roadmap-icon">
                <img src="/assets/figma/nav-roadmap.svg" alt="" />
              </div>
              <div className="intro-roadmap-track">
                <span><b>1</b></span><i /><span><b>2</b></span><i /><span><b>3</b></span>
              </div>
              <div className="intro-roadmap-cards"><i /><i /><i /></div>
            </article>

            <article id="intro-scene-focus" className="intro-scene intro-scene-focus">
              <div className="intro-window-bar"><i /><i /><i /></div>
              <div className="intro-focus-ring">
                <div><strong>25:00</strong><span><img src="/assets/figma/icon-play-white.svg" alt="" /></span></div>
              </div>
              <div className="intro-focus-wave"><i /><i /><i /><i /><i /></div>
            </article>
          </div>

          <div
            className="intro-step-controls"
            role="group"
            aria-label={t("소개 장면 선택")}
            onKeyDown={handleStepKeys}
          >
            {stepLabels.map((label, index) => (
              <button
                key={label}
                ref={(button) => {
                  stepButtons.current[index] = button;
                }}
                type="button"
                // The visible number leads the name, so saying what is on
                // screen still reaches the button.
                aria-label={`${index + 1}. ${label}`}
                aria-pressed={activeStep === index}
                onClick={() => selectStep(index)}
              >
                <span>{index + 1}</span>
              </button>
            ))}
          </div>
        </div>
        <a className="intro-scroll-cue" href="#intro-flow">
          <span aria-hidden="true">↓</span>
          <span className="visually-hidden">{t("사용 흐름 보기")}</span>
        </a>
      </section>
      <IntroFlowSection onContinue={onContinue} />
    </main>
  );
}
