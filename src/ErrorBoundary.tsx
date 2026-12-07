import {
  Component,
  type ErrorInfo,
  type ReactNode,
} from "react";

import { chunkReloadCheck } from "./chunkReload";
import { translate as t } from "./i18n";
import { reportClientError } from "./observability";

interface ErrorBoundaryProps {
  children: ReactNode;
  /** Shown instead of the error while it may still end in a reload. */
  reloadingFallback?: ReactNode;
}

interface ErrorBoundaryState {
  error: Error | null;
  awaitingReload: boolean;
}

export default class ErrorBoundary extends Component<
  ErrorBoundaryProps,
  ErrorBoundaryState
> {
  state: ErrorBoundaryState = { error: null, awaitingReload: false };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    const check = chunkReloadCheck(error);
    return {
      error,
      awaitingReload: Boolean(check && check.reloading !== false),
    };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    const report = () => {
      reportClientError(error, {
        source: "react-error-boundary",
        componentStack: info.componentStack ?? undefined,
      });
    };
    const check = chunkReloadCheck(error);
    if (!check) {
      report();
      return;
    }
    // The server is asked whether a deploy removed the chunk. A reload
    // replaces this page, so it gets neither the error nor a report;
    // otherwise both follow as usual. The answer can land between React's
    // render and this commit (React holds a retry's commit for a moment), so
    // the state rendered while waiting is settled here, not in the render.
    void check.decided.then((reloading) => {
      if (reloading) return;
      if (this.state.error === error && this.state.awaitingReload) {
        this.setState({ awaitingReload: false });
      }
      report();
    });
  }

  private retry = () => {
    this.setState({ error: null, awaitingReload: false });
  };

  private reload = () => {
    window.location.reload();
  };

  render() {
    if (!this.state.error) {
      return this.props.children;
    }
    if (this.state.awaitingReload) {
      return this.props.reloadingFallback ?? null;
    }

    return (
      <main className="app-error-boundary" aria-labelledby="app-error-title">
        <section className="app-error-card" role="alert">
          <p className="eyebrow">몰입 Molip</p>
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
