import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import App from "./App";
import ErrorBoundary from "./ErrorBoundary";
import { I18nProvider } from "./i18n";
import LegalPage, { resolveLegalPage } from "./LegalPage";
import { installGlobalErrorReporting } from "./observability";
import OAuthConsentPage from "./OAuthConsentPage";
import { isOAuthConsentPath } from "./oauthConsent";
import "./styles.css";
import "./legal.css";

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
        {oauthConsentPage
          ? <OAuthConsentPage />
          : legalPage ? <LegalPage kind={legalPage} /> : <App />}
      </ErrorBoundary>
    </I18nProvider>
  </StrictMode>,
);
