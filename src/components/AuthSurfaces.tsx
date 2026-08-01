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
import {
  supportedLocales,
  translate as translateMessage,
  type SupportedLocale,
  useI18n,
} from "../i18n";

function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return translateMessage("알 수 없는 오류가 발생했습니다.");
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

function AuthLegalLink({
  href,
  label,
}: {
  href: "/privacy" | "/terms";
  label: string;
}) {
  const { t } = useI18n();
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={t("{label}, 새 탭에서 열림", { label })}
    >
      {label}
    </a>
  );
}

export function AuthScreen({
  initialError,
  authStorageUpgradeNotice = false,
  onAuthenticate,
  onGoogleCredential,
  onGoogle,
}: AuthScreenProps) {
  const { locale, setLocale, t } = useI18n();
  const [mode, setMode] = useState<"login" | "register">("login");
  const [registrationConsent, setRegistrationConsent] = useState(false);
  const [googleConsent, setGoogleConsent] = useState(false);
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
    googleConsent
    && hasGoogleIdentityClient()
    && !googleIdentityUnavailable;
  const registrationConsentMissing =
    mode === "register" && !registrationConsent;
  const googleConsentMissing = !googleConsent;

  const selectMode = (nextMode: "login" | "register") => {
    setMode(nextMode);
    setRegistrationConsent(false);
    setGoogleConsent(false);
  };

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
    void renderGoogleIdentityButton(
      parent,
      (credential, nonce) => {
        if (googleConsentMissing) return;
        if (!beginAuthOperation()) return;
        setGoogleConsent(false);
        setGoogleBusy(true);
        setError("");
        void onGoogleCredential(credential, nonce)
          .catch((nextError) => setError(errorMessage(nextError)))
          .finally(() => {
            finishAuthOperation();
            setGoogleBusy(false);
          });
      },
      locale,
    )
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
  }, [
    locale,
    onGoogleCredential,
    googleConsentMissing,
    useGoogleIdentity,
  ]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (registrationConsentMissing) return;
    if (!beginAuthOperation()) return;
    setBusy(true);
    setError("");
    try {
      if (mode === "register" && !isValidTimeZone(timezone.trim())) {
        throw new Error(
          t("올바른 IANA 시간대를 입력하세요. 예: Asia/Seoul"),
        );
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
          <span>{t("몰입")}</span>
        </div>
        <div className="auth-story-copy">
          <h1>
            {t("해야 할 일은 선명하게.")}
            <br />
            {t("집중은 조용하게.")}
          </h1>
        </div>
        <div className="auth-focus-preview">
          <span>{t("오늘의 집중")}</span>
          <strong>48:12</strong>
          <div><i /></div>
        </div>
      </section>
      <section className="auth-panel" aria-labelledby="auth-title">
        <label className="auth-language-picker">
          <span className="visually-hidden">{t("언어")}</span>
          <select
            aria-label={t("언어")}
            value={locale}
            onChange={(event) =>
              setLocale(event.currentTarget.value as SupportedLocale)
            }
          >
            {supportedLocales.map((option) => (
              <option
                key={option.value}
                value={option.value}
                lang={option.value}
              >
                {option.label}
              </option>
            ))}
          </select>
        </label>
        <div className="auth-mobile-brand">
          <span className="brand-mark">
            <img src="/assets/figma/brand-mark.svg" alt="" />
          </span>
          <span>{t("몰입")}</span>
        </div>
        <h1 id="auth-title">
          {mode === "login" ? t("로그인") : t("계정 만들기")}
        </h1>
        {authStorageUpgradeNotice ? (
          <p className="auth-session-notice" role="status">
            {t(
              "보안을 위해 이전 로그인 세션을 종료했습니다. 한 번만 다시 로그인해 주세요.",
            )}
          </p>
        ) : null}
        <label className="auth-consent auth-google-consent">
          <input
            type="checkbox"
            required
            checked={googleConsent}
            disabled={busy || googleBusy}
            onChange={(event) =>
              setGoogleConsent(event.currentTarget.checked)
            }
          />
          <span>
            {t("Google로 계속하려면 만 14세 이상이며")}{" "}
            <AuthLegalLink href="/terms" label={t("서비스 이용약관")} />
            {t("과")}{" "}
            <AuthLegalLink
              href="/privacy"
              label={t("개인정보 처리방침")}
            />
            {t("에 동의합니다.")}
          </span>
        </label>
        {useGoogleIdentity ? (
          <div
            className="google-identity-button"
            ref={googleButton}
            aria-label={t("Google로 계속하기")}
            aria-busy={googleBusy}
            aria-disabled={busy || googleBusy || googleConsentMissing}
            style={{
              pointerEvents:
                busy || googleBusy || googleConsentMissing
                  ? "none"
                  : undefined,
            }}
          >
            <span>{t("Google 로그인 준비 중…")}</span>
          </div>
        ) : (
          <button
            className="google-button"
            type="button"
            disabled={busy || googleBusy || googleConsentMissing}
            aria-busy={googleBusy}
            onClick={() => {
              if (googleConsentMissing) return;
              if (!beginAuthOperation()) return;
              setGoogleConsent(false);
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
            {googleBusy
              ? t("Google로 이동 중…")
              : t("Google로 계속하기")}
          </button>
        )}
        <div className="auth-divider">
          <span>{t("또는 이메일로")}</span>
        </div>
        <div
          className="auth-tabs"
          role="group"
          aria-label={t("계정 동작 선택")}
        >
          <button
            type="button"
            aria-pressed={mode === "login"}
            onClick={() => selectMode("login")}
          >
            {t("로그인")}
          </button>
          <button
            type="button"
            aria-pressed={mode === "register"}
            onClick={() => selectMode("register")}
          >
            {t("계정 만들기")}
          </button>
        </div>
        {error ? <p role="alert" className="error">{t(error)}</p> : null}
        <form onSubmit={submit} aria-busy={busy}>
          <label>
            {t("이메일")}
            <input
              type="email"
              autoComplete="email"
              required
              value={email}
              onChange={(event) => setEmail(event.target.value)}
            />
          </label>
          <label>
            {t("비밀번호")}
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
            <>
              <label>
                {t("시간대 (IANA 이름)")}
                <input
                  required
                  value={timezone}
                  onChange={(event) => setTimezone(event.target.value)}
                  aria-describedby="timezone-help"
                />
                <small id="timezone-help">
                  {t("예: Asia/Seoul. 오늘 및 주간 경계 계산에 사용됩니다.")}
                </small>
              </label>
              <label className="auth-consent">
                <input
                  type="checkbox"
                  required
                  checked={registrationConsent}
                  disabled={busy || googleBusy}
                  onChange={(event) =>
                    setRegistrationConsent(event.currentTarget.checked)
                  }
                />
                <span>
                  {t("만 14세 이상이며")}{" "}
                  <AuthLegalLink
                    href="/terms"
                    label={t("서비스 이용약관")}
                  />
                  {t("과")}{" "}
                  <AuthLegalLink
                    href="/privacy"
                    label={t("개인정보 처리방침")}
                  />
                  {t("에 동의합니다.")}
                </span>
              </label>
            </>
          ) : null}
          <button
            className="primary-button auth-submit"
            type="submit"
            disabled={busy || googleBusy || registrationConsentMissing}
          >
            {busy
              ? t("처리 중…")
              : mode === "login"
                ? t("로그인")
                : t("계정 만들기")}
          </button>
        </form>
        <p className="auth-footnote">
          {t("서비스 이용에는")}{" "}
          <AuthLegalLink href="/terms" label={t("서비스 이용약관")} />
          {t("과")}{" "}
          <AuthLegalLink
            href="/privacy"
            label={t("개인정보 처리방침")}
          />
          {t("이 적용됩니다.")}
        </p>
      </section>
    </main>
  );
}

export function ConsentScreen({
  onAccept,
  onLogout,
}: {
  onAccept(): Promise<void>;
  onLogout(): Promise<void>;
}) {
  const { locale, setLocale, t } = useI18n();
  const [ageConfirmed, setAgeConfirmed] = useState(false);
  const [termsAccepted, setTermsAccepted] = useState(false);
  const [privacyAcknowledged, setPrivacyAcknowledged] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const complete =
    ageConfirmed && termsAccepted && privacyAcknowledged;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!complete || busy) return;
    setBusy(true);
    setError("");
    try {
      await onAccept();
    } catch (nextError) {
      setError(errorMessage(nextError));
      setBusy(false);
    }
  }

  return (
    <main className="auth-shell legal-consent-shell">
      <section className="auth-story" aria-hidden="true">
        <div className="auth-brand">
          <span className="brand-mark">
            <img src="/assets/figma/brand-mark.svg" alt="" />
          </span>
          <span>{t("몰입")}</span>
        </div>
        <div className="auth-story-copy">
          <h1>{t("계속하기 전에 확인해 주세요")}</h1>
        </div>
      </section>
      <section className="auth-panel" aria-labelledby="consent-title">
        <label className="auth-language-picker">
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
        <div className="auth-mobile-brand">
          <span className="brand-mark">
            <img src="/assets/figma/brand-mark.svg" alt="" />
          </span>
          <span>{t("몰입")}</span>
        </div>
        <h1 id="consent-title">{t("서비스 이용 확인")}</h1>
        <p>{t("현재 정책을 확인해야 할 일과 집중 기능을 계속 사용할 수 있습니다.")}</p>
        {error ? <p role="alert" className="error">{t(error)}</p> : null}
        <form onSubmit={submit} aria-busy={busy}>
          <label className="auth-consent">
            <input
              type="checkbox"
              checked={ageConfirmed}
              disabled={busy}
              onChange={(event) => setAgeConfirmed(event.currentTarget.checked)}
            />
            <span>{t("만 14세 이상입니다.")}</span>
          </label>
          <label className="auth-consent">
            <input
              type="checkbox"
              checked={termsAccepted}
              disabled={busy}
              onChange={(event) => setTermsAccepted(event.currentTarget.checked)}
            />
            <span>
              <AuthLegalLink href="/terms" label={t("서비스 이용약관")} />
              {t("에 동의합니다.")}
            </span>
          </label>
          <label className="auth-consent">
            <input
              type="checkbox"
              checked={privacyAcknowledged}
              disabled={busy}
              onChange={(event) =>
                setPrivacyAcknowledged(event.currentTarget.checked)
              }
            />
            <span>
              <AuthLegalLink
                href="/privacy"
                label={t("개인정보 처리방침")}
              />
              {t("을 확인했습니다.")}
            </span>
          </label>
          <button
            className="primary-button auth-submit"
            type="submit"
            disabled={!complete || busy}
          >
            {busy ? t("처리 중…") : t("동의하고 계속")}
          </button>
          <button
            className="secondary-button"
            type="button"
            disabled={busy}
            onClick={() => void onLogout()}
          >
            {t("로그아웃")}
          </button>
        </form>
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
