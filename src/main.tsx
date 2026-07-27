import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import App from "./App";
import LegalPage, { resolveLegalPage } from "./LegalPage";
import "./styles.css";
import "./legal.css";

const rootElement = document.getElementById("root");

if (!rootElement) {
  throw new Error("애플리케이션을 표시할 루트 요소가 없습니다.");
}

const legalPage = resolveLegalPage(window.location.pathname);

createRoot(rootElement).render(
  <StrictMode>
    {legalPage ? <LegalPage kind={legalPage} /> : <App />}
  </StrictMode>,
);
