import {
  lazy,
  StrictMode,
  Suspense,
} from "react";
import { createRoot } from "react-dom/client";

import ErrorBoundary from "./ErrorBoundary";
import { I18nProvider, useI18n } from "./i18n";
import { resolveLegalPage } from "./legal";
import { installGlobalErrorReporting } from "./observability";
import { isOAuthConsentPath } from "./oauthConsent";
import "./styles.css";
import "./legal.css";

const App = lazy(() => import("./App"));
const LegalPage = lazy(() => import("./LegalPage"));
const OAuthConsentPage = lazy(() => import("./OAuthConsentPage"));
const ImportPage = lazy(() => import("./plan-import/ImportPage"));

function RouteLoading() {
  const { t } = useI18n();

  return (
    <main className="app-loading" aria-busy="true">
      <div className="loading-brand" aria-hidden="true">
        <span className="brand-mark">
          <img src="/assets/figma/brand-mark.svg" alt="" />
        </span>
        <strong>{t("몰입")}</strong>
      </div>
      <span className="visually-hidden" role="status">
        {t("앱 불러오는 중")}
      </span>
    </main>
  );
}

const rootElement = document.getElementById("root");

if (!rootElement) {
  throw new Error("애플리케이션을 표시할 루트 요소가 없습니다.");
}

const legalPage = resolveLegalPage(window.location.pathname);
const oauthConsentPage = isOAuthConsentPath(window.location.pathname);
installGlobalErrorReporting();

createRoot(rootElement).render(
  <StrictMode>
    <I18nProvider>
      <ErrorBoundary>
        <Suspense fallback={<RouteLoading />}>
          {window.location.pathname.replace(/\/+$/, "") === "/import" ? <ImportPage /> : oauthConsentPage
            ? <OAuthConsentPage />
            : legalPage ? <LegalPage kind={legalPage} /> : <App />}
        </Suspense>
      </ErrorBoundary>
    </I18nProvider>
  </StrictMode>,
);
