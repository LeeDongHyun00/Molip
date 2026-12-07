import { useI18n } from "../i18n";

// The landing describes only what the app does today; features that are not
// public yet stay out of its copy and its share image.
export function IntroFlowSection({ onContinue }: { onContinue(): void }) {
  const { t } = useI18n();
  // Literal keys keep every step visible to the catalog checks in tests.
  const steps = [
    {
      id: "today",
      icon: "/assets/figma/nav-today.svg",
      title: t("오늘 할 일"),
      description: t("할 일을 적고 시작·종료 시각이나 예상 시간을 정합니다"),
    },
    {
      id: "focus",
      icon: "/assets/figma/nav-focus.svg",
      title: t("집중"),
      description: t(
        "집중을 누르면 계획한 시간만큼 타이머가 돌고, 다른 기기에서도 이어집니다",
      ),
    },
    {
      id: "activity",
      icon: "/assets/figma/nav-calendar.svg",
      title: t("기록"),
      description: t("하루·한 주·한 달 동안 집중한 시간과 끝낸 일을 봅니다"),
    },
  ];

  return (
    <section
      id="intro-flow"
      className="intro-flow"
      aria-labelledby="intro-flow-title"
    >
      <h2 id="intro-flow-title">{t("오늘 할 일에서 기록까지")}</h2>
      <ol className="intro-flow-steps">
        {steps.map((step, index) => (
          <li key={step.id} className={`intro-flow-step is-${step.id}`}>
            <span className="intro-flow-icon" aria-hidden="true">
              <img src={step.icon} alt="" />
            </span>
            {/* The list already announces the position; the digit is for sight. */}
            <span className="intro-flow-index" aria-hidden="true">
              {index + 1}
            </span>
            <h3>{step.title}</h3>
            <p>{step.description}</p>
          </li>
        ))}
      </ol>
      <button className="intro-flow-start" type="button" onClick={onContinue}>
        {t("시작하기")}
        <span aria-hidden="true">↗</span>
      </button>
    </section>
  );
}

// Rendered after <main> so it is the page's contentinfo landmark.
export function IntroFooter() {
  const { t } = useI18n();

  return (
    <footer className="intro-footer">
      <nav aria-label={t("서비스 정보")}>
        {/* Korean privacy guidance asks the first screen's privacy policy
            link to stand out from the links beside it. */}
        <a className="intro-footer-privacy" href="/privacy">
          {t("개인정보 처리방침")}
        </a>
        <a href="/terms">{t("이용약관")}</a>
        <a href="/support">{t("고객지원")}</a>
      </nav>
    </footer>
  );
}
