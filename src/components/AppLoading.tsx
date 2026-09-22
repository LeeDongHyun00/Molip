import { useI18n } from "../i18n";

export default function AppLoading({
  error = "",
  retrying = false,
  onRetry,
}: {
  error?: string;
  retrying?: boolean;
  onRetry?: () => void;
}) {
  const { t } = useI18n();
  return (
    <main className="app-loading" aria-busy="true">
      {error ? (
        <div className="error global-error" role="alert">
          <span>{error}</span>
          {onRetry ? (
            <button
              type="button"
              disabled={retrying}
              onClick={onRetry}
            >
              {retrying ? t("다시 불러오는 중…") : t("다시 시도")}
            </button>
          ) : null}
        </div>
      ) : null}
      <div className="loading-brand" aria-hidden="true">
        <span className="brand-mark">
          <img src="/assets/figma/brand-mark.svg" alt="" />
        </span>
        <strong>{t("몰입")}</strong>
      </div>
      <div className="loading-shell" aria-hidden="true">
        <aside>
          <span />
          <span />
          <span />
          <span />
        </aside>
        <section>
          <header><span /><i /></header>
          <div className="loading-rows">
            <span />
            <span />
            <span />
            <span />
          </div>
        </section>
      </div>
      <span className="visually-hidden" role="status">
        {t("앱 불러오는 중")}
      </span>
    </main>
  );
}
