import {
  Component,
  type ErrorInfo,
  type ReactNode,
} from "react";

import { translate as t } from "./i18n";
import { reportClientError } from "./observability";

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  error: Error | null;
}

export default class ErrorBoundary extends Component<
  ErrorBoundaryProps,
  ErrorBoundaryState
> {
  state: ErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    reportClientError(error, {
      source: "react-error-boundary",
      componentStack: info.componentStack ?? undefined,
    });
  }

  private retry = () => {
    this.setState({ error: null });
  };

  private reload = () => {
    window.location.reload();
  };

  render() {
    if (!this.state.error) {
      return this.props.children;
    }

    return (
      <main className="app-error-boundary" aria-labelledby="app-error-title">
        <section className="app-error-card" role="alert">
          <p className="eyebrow">Quiet Focus</p>
          <h1 id="app-error-title">{t("화면을 불러오지 못했습니다")}</h1>
          <p>
            {t(
              "입력 중이던 내용은 가능한 한 브라우저에 남겨 두었습니다. 먼저 화면을 다시 시도하고, 계속 문제가 생기면 앱을 새로고침해 주세요.",
            )}
          </p>
          <div className="app-error-actions">
            <button type="button" className="primary-button" onClick={this.retry}>
              {t("다시 시도")}
            </button>
            <button type="button" className="secondary-button" onClick={this.reload}>
              {t("새로고침")}
            </button>
          </div>
        </section>
      </main>
    );
  }
}
