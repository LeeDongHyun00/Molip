import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
} from "react";

import {
  hasGoogleIdentityClient,
  renderGoogleIdentityButton,
} from "../googleIdentity";
import { isValidTimeZone } from "../domain.js";

function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return "알 수 없는 오류가 발생했습니다.";
}

interface AuthScreenProps {
  initialError: string;
  authStorageUpgradeNotice?: boolean;
  onAuthenticate(
    mode: "login" | "register",
    email: string,
    password: string,
    timezone: string,
  ): Promise<void>;
  onGoogleCredential(token: string, nonce: string): Promise<void>;
  onGoogle(): Promise<void>;
}

export function AuthScreen({
  initialError,
  authStorageUpgradeNotice = false,
  onAuthenticate,
  onGoogleCredential,
  onGoogle,
}: AuthScreenProps) {
  const [mode, setMode] = useState<"login" | "register">("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [timezone, setTimezone] = useState(
    () => Intl.DateTimeFormat().resolvedOptions().timeZone || "Asia/Seoul",
  );
  const [error, setError] = useState(initialError);
  const [busy, setBusy] = useState(false);
  const [googleBusy, setGoogleBusy] = useState(false);
  const [googleIdentityUnavailable, setGoogleIdentityUnavailable] =
    useState(false);
  const googleButton = useRef<HTMLDivElement | null>(null);
  const authOperationInFlight = useRef(false);
  const useGoogleIdentity =
    hasGoogleIdentityClient() && !googleIdentityUnavailable;

  const beginAuthOperation = () => {
    if (authOperationInFlight.current) return false;
    authOperationInFlight.current = true;
    return true;
  };
  const finishAuthOperation = () => {
    authOperationInFlight.current = false;
  };

  useEffect(() => setError(initialError), [initialError]);
  useEffect(() => {
    const parent = googleButton.current;
    if (!parent || !useGoogleIdentity) return;

    let disposed = false;
    let cleanup: () => void = () => undefined;
    void renderGoogleIdentityButton(parent, (credential, nonce) => {
      if (!beginAuthOperation()) return;
      setGoogleBusy(true);
      setError("");
      void onGoogleCredential(credential, nonce)
        .catch((nextError) => setError(errorMessage(nextError)))
        .finally(() => {
          finishAuthOperation();
          setGoogleBusy(false);
        });
    })
      .then((nextCleanup) => {
        if (disposed) nextCleanup();
        else cleanup = nextCleanup;
      })
      .catch((nextError) => {
        if (disposed) return;
        setError(errorMessage(nextError));
        setGoogleIdentityUnavailable(true);
      });

    return () => {
      disposed = true;
      cleanup();
    };
  }, [onGoogleCredential, useGoogleIdentity]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!beginAuthOperation()) return;
    setBusy(true);
    setError("");
    try {
      if (mode === "register" && !isValidTimeZone(timezone.trim())) {
        throw new Error("올바른 IANA 시간대를 입력하세요. 예: Asia/Seoul");
      }
      await onAuthenticate(mode, email.trim(), password, timezone.trim());
    } catch (nextError) {
      setError(errorMessage(nextError));
    } finally {
      finishAuthOperation();
      setBusy(false);
    }
  }

  return (
    <main className="auth-shell">
      <section className="auth-story" aria-hidden="true">
        <div className="auth-brand">
          <span className="brand-mark">
            <img src="/assets/figma/brand-mark.svg" alt="" />
          </span>
          <span>몰입</span>
        </div>
        <div className="auth-story-copy">
          <h1>해야 할 일은 선명하게.<br />집중은 조용하게.</h1>
        </div>
        <div className="auth-focus-preview">
          <span>오늘의 집중</span>
          <strong>48:12</strong>
          <div><i /></div>
        </div>
      </section>
      <section className="auth-panel" aria-labelledby="auth-title">
        <div className="auth-mobile-brand">
          <span className="brand-mark">
            <img src="/assets/figma/brand-mark.svg" alt="" />
          </span>
          <span>몰입</span>
        </div>
        <h1 id="auth-title">{mode === "login" ? "로그인" : "계정 만들기"}</h1>
        {authStorageUpgradeNotice ? (
          <p className="auth-session-notice" role="status">
            보안을 위해 이전 로그인 세션을 종료했습니다. 한 번만 다시 로그인해
            주세요.
          </p>
        ) : null}
        {useGoogleIdentity ? (
          <div
            className="google-identity-button"
            ref={googleButton}
            aria-label="Google로 계속하기"
            aria-busy={googleBusy}
            aria-disabled={busy || googleBusy}
            style={{
              pointerEvents: busy || googleBusy ? "none" : undefined,
            }}
          >
            <span>Google 로그인 준비 중…</span>
          </div>
        ) : (
          <button
            className="google-button"
            type="button"
            disabled={busy || googleBusy}
            aria-busy={googleBusy}
            onClick={() => {
              if (!beginAuthOperation()) return;
              setGoogleBusy(true);
              setError("");
              void onGoogle().catch((nextError) => {
                finishAuthOperation();
                setError(errorMessage(nextError));
                setGoogleBusy(false);
              });
            }}
          >
            <span aria-hidden="true">G</span>
            {googleBusy ? "Google로 이동 중…" : "Google로 계속하기"}
          </button>
        )}
        <div className="auth-divider"><span>또는 이메일로</span></div>
        <div className="auth-tabs" role="group" aria-label="계정 동작 선택">
          <button
            type="button"
            aria-pressed={mode === "login"}
            onClick={() => setMode("login")}
          >
            로그인
          </button>
          <button
            type="button"
            aria-pressed={mode === "register"}
            onClick={() => setMode("register")}
          >
            계정 만들기
          </button>
        </div>
        {error ? <p role="alert" className="error">{error}</p> : null}
        <form onSubmit={submit} aria-busy={busy}>
          <label>
            이메일
            <input
              type="email"
              autoComplete="email"
              required
              value={email}
              onChange={(event) => setEmail(event.target.value)}
            />
          </label>
          <label>
            비밀번호
            <input
              type="password"
              autoComplete={
                mode === "login" ? "current-password" : "new-password"
              }
              minLength={12}
              required
              value={password}
              onChange={(event) => setPassword(event.target.value)}
            />
          </label>
          {mode === "register" ? (
            <label>
              시간대 (IANA 이름)
              <input
                required
                value={timezone}
                onChange={(event) => setTimezone(event.target.value)}
                aria-describedby="timezone-help"
              />
              <small id="timezone-help">
                예: Asia/Seoul. 오늘 및 주간 경계 계산에 사용됩니다.
              </small>
            </label>
          ) : null}
          <button
            className="primary-button auth-submit"
            type="submit"
            disabled={busy || googleBusy}
          >
            {busy
              ? "처리 중…"
              : mode === "login"
                ? "로그인"
                : "계정 만들기"}
          </button>
        </form>
        <p className="auth-footnote">
          계속하면 <a href="/terms">서비스 이용약관</a>과{" "}
          <a href="/privacy">개인정보 처리방침</a>을 확인하고 동의하는 것으로
          봅니다.
        </p>
      </section>
    </main>
  );
}

export function AppLoading({
  error = "",
  retrying = false,
  onRetry,
}: {
  error?: string;
  retrying?: boolean;
  onRetry?: () => void;
}) {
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
              {retrying ? "다시 불러오는 중…" : "다시 시도"}
            </button>
          ) : null}
        </div>
      ) : null}
      <div className="loading-brand" aria-hidden="true">
        <span className="brand-mark">
          <img src="/assets/figma/brand-mark.svg" alt="" />
        </span>
        <strong>몰입</strong>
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
      <span className="visually-hidden" role="status">앱 불러오는 중</span>
    </main>
  );
}
