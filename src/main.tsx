import {
  lazy,
  StrictMode,
  Suspense,
} from "react";
import { createRoot } from "react-dom/client";

import { installChunkReload } from "./chunkReload";
import ErrorBoundary from "./ErrorBoundary";
import { I18nProvider, prepareLocale, useI18n } from "./i18n";
import { resolveLegalPage } from "./legal";
import { installGlobalErrorReporting } from "./observability";
import { isOAuthConsentPath } from "./oauthConsent";
import "./styles.css";

installChunkReload();

const pathname = window.location.pathname;
const isImportRoute = pathname.replace(/\/+$/, "") === "/import";
const legalPage = resolveLegalPage(pathname);
const oauthConsentPage = isOAuthConsentPath(pathname);
const isAppRoute = !isImportRoute && !oauthConsentPage && !legalPage;

// Start fetching the workspace immediately instead of after the first render,
// so it downloads in parallel with the translation catalog.
const appModule = isAppRoute ? import("./App") : null;
const App = lazy(() => appModule ?? import("./App"));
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

installGlobalErrorReporting();

function render(root: HTMLElement) {
  createRoot(root).render(
    <StrictMode>
      <I18nProvider>
        <ErrorBoundary reloadingFallback={<RouteLoading />}>
          <Suspense fallback={<RouteLoading />}>
            {isImportRoute ? <ImportPage /> : oauthConsentPage
              ? <OAuthConsentPage />
              : legalPage ? <LegalPage kind={legalPage} /> : <App />}
          </Suspense>
        </ErrorBoundary>
      </I18nProvider>
    </StrictMode>,
  );
}

// Non-Korean visitors wait for their catalog so the first paint is already
// translated. If it cannot load, render anyway with the Korean source text.
prepareLocale().then(
  () => render(rootElement),
  (error: unknown) => {
    console.error(error);
    render(rootElement);
  },
);
