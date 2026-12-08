import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
} from "react";

import { isConsentVersionError } from "../api";
import {
  compareLegalVersion,
  consentVersionStep,
  type ConsentVersionStep,
} from "../consentVersion";
import {
  hasGoogleIdentityClient,
  renderGoogleIdentityButton,
} from "../googleIdentity";
import {
  supportedLocales,
  translate as translateMessage,
  type SupportedLocale,
  useI18n,
} from "../i18n";
import {
  currentLegalRevisionNotice,
  type LegalRevisionNotice,
} from "../legalRevisionNotice";
import { AccountDeletionRetention } from "./AccountDeletionRetention";
import AppLoading from "./AppLoading";
import {
  LegalRevisionBanner,
  LegalRevisionSummary,
} from "./LegalRevisionNotice";

function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return translateMessage("알 수 없는 오류가 발생했습니다.");
}

interface AuthScreenProps {
  initialError: string;
  authStorageUpgradeNotice?: boolean;
  legalRevisionNotice?: LegalRevisionNotice;
  onBack(): void;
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
  legalRevisionNotice,
  onBack,
  onGoogleCredential,
  onGoogle,
}: AuthScreenProps) {
  const { locale, setLocale, t } = useI18n();
  const [googleConsent, setGoogleConsent] = useState(false);
  const [error, setError] = useState(initialError);
  const [googleBusy, setGoogleBusy] = useState(false);
  const [googleIdentityUnavailable, setGoogleIdentityUnavailable] =
    useState(false);
  const googleButton = useRef<HTMLDivElement | null>(null);
  const authTitle = useRef<HTMLHeadingElement | null>(null);
  const authOperationInFlight = useRef(false);
  const useGoogleIdentity =
    googleConsent
    && hasGoogleIdentityClient()
    && !googleIdentityUnavailable;
  const googleConsentMissing = !googleConsent;

  const beginAuthOperation = () => {
    if (authOperationInFlight.current) return false;
    authOperationInFlight.current = true;
    return true;
  };
  const finishAuthOperation = () => {
    authOperationInFlight.current = false;
  };

  useEffect(() => setError(initialError), [initialError]);
  useEffect(() => authTitle.current?.focus(), []);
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

  return (
    <main className="auth-shell auth-shell-login">
      <section className="auth-panel auth-login-panel" aria-labelledby="auth-title">
        <button
          className="auth-back-button"
          type="button"
          aria-label={t("소개 화면으로 돌아가기")}
          onClick={onBack}
        >
          <span aria-hidden="true">←</span>
        </button>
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
        <div className="auth-login-brand">
          <span className="brand-mark">
            <img src="/assets/figma/brand-mark.svg" alt="" />
          </span>
          <span>몰입 <i>Molip</i></span>
        </div>
        <h1 id="auth-title" ref={authTitle} tabIndex={-1}>
          {t("로그인")}
        </h1>
        {authStorageUpgradeNotice ? (
          <p className="auth-session-notice" role="status">
            {t(
              "보안을 위해 이전 로그인 세션을 종료했습니다. 한 번만 다시 로그인해 주세요.",
            )}
          </p>
        ) : null}
        <LegalRevisionBanner notice={legalRevisionNotice} />
        <label className="auth-consent auth-google-consent">
          <input
            type="checkbox"
            required
            checked={googleConsent}
            disabled={googleBusy}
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
            aria-disabled={googleBusy || googleConsentMissing}
            style={{
              pointerEvents:
                googleBusy || googleConsentMissing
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
            disabled={googleBusy || googleConsentMissing}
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
        {error ? <p role="alert" className="error">{t(error)}</p> : null}
      </section>
    </main>
  );
}

const CONSENT_DELETE_PANEL_ID = "consent-delete-confirmation";
const CONSENT_DELETE_TITLE_ID = "consent-delete-title";
const CONSENT_DELETE_DESCRIPTION_ID = "consent-delete-description";
const CONSENT_DELETE_EMAIL_ID = "consent-delete-email";

/** Until the first judgement is made the gate is `checking`. */
type ConsentGateStep = ConsentVersionStep | "checking";

function openingConsentGateStep(
  requiredVersion: string | undefined,
  canRead: boolean,
): ConsentGateStep {
  if (requiredVersion === undefined) return canRead ? "checking" : "form";
  switch (compareLegalVersion(requiredVersion)) {
    // Whether the page reloads is decided after the first render, so the
    // loading screen shows meanwhile instead of a flash of form or notice.
    case "server-newer":
      return "checking";
    case "bundle-newer":
      return "update";
    default:
      return "form";
  }
}

/**
 * Shown instead of the consent form when this page cannot record a consent
 * the server accepts: `reload` when the server requires newer documents and
 * the page already reloaded once (or cannot), `update` when the page is ahead
 * of the server. Accepting is not offered; leaving still is.
 */
export function ConsentVersionNotice({
  kind,
  busy,
  disabled,
  onReload,
  onRetry,
  onLogout,
}: {
  kind: "reload" | "update";
  busy: boolean;
  disabled: boolean;
  onReload(): void;
  onRetry(): void;
  onLogout(): void;
}) {
  const { t } = useI18n();
  const reload = kind === "reload";
  return (
    <>
      <div className="consent-version-notice" role="alert">
        <h2>
          {reload
            ? t("새 버전의 화면을 불러와야 합니다")
            : t("서비스를 업데이트하고 있습니다")}
        </h2>
        <p>
          {reload
            ? t(
              "몰입이 업데이트되어 이 화면에서는 계속할 수 없습니다. 새로고침해 주세요. 새로고침한 뒤에도 이 안내가 보이면 잠시 후 다시 시도해 주세요.",
            )
            : t("업데이트가 끝나면 계속할 수 있습니다. 잠시 후 다시 시도해 주세요.")}
        </p>
      </div>
      <div className="consent-version-actions">
        <button
          className="primary-button auth-submit"
          type="button"
          disabled={disabled || busy}
          onClick={reload ? onReload : onRetry}
        >
          {busy ? t("처리 중…") : reload ? t("새로고침") : t("다시 시도")}
        </button>
        <button
          className="secondary-button"
          type="button"
          disabled={disabled}
          onClick={onLogout}
        >
          {t("로그아웃")}
        </button>
      </div>
    </>
  );
}

export function ConsentScreen({
  email,
  legalRevisionNotice = currentLegalRevisionNotice(),
  requiredVersion,
  readRequiredVersion,
  onAccept,
  onDeleteAccount,
  onLogout,
}: {
  // The workspace gate always passes both; the GPT OAuth consent page does
  // not offer deletion yet, so the path is omitted there.
  email?: string;
  legalRevisionNotice?: LegalRevisionNotice;
  /**
   * The legal version the server required in the profile that opened the
   * gate. Leave it out when that profile may predate the version the server
   * requires now: the gate then reads it first with `readRequiredVersion`.
   * Without either, the gate shows the form as it did before the check.
   */
  requiredVersion?: string;
  /** Reads the legal version the server requires now. */
  readRequiredVersion?(): Promise<string>;
  onAccept(): Promise<void>;
  onDeleteAccount?(): Promise<void>;
  onLogout(): Promise<void>;
}) {
  const { locale, setLocale, t } = useI18n();
  const [versionStep, setVersionStep] = useState<ConsentGateStep>(() =>
    openingConsentGateStep(requiredVersion, Boolean(readRequiredVersion))
  );
  const [versionBusy, setVersionBusy] = useState(false);
  const openingCheck = useRef(versionStep === "checking");
  const [ageConfirmed, setAgeConfirmed] = useState(false);
  const [termsAccepted, setTermsAccepted] = useState(false);
  const [privacyAcknowledged, setPrivacyAcknowledged] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [deletionStep, setDeletionStep] =
    useState<AccountDeletionStep>("closed");
  const [deletionFlow] = useState(() =>
    createAccountDeletionFlow(setDeletionStep)
  );
  const [deleteConfirmation, setDeleteConfirmation] = useState("");
  const [deletionError, setDeletionError] = useState("");
  const deleteTriggerRef = useRef<HTMLButtonElement | null>(null);
  const deletionOpen = deletionStep !== "closed";
  const deleting = deletionStep === "deleting";
  const locked = busy || deleting;
  const complete =
    ageConfirmed && termsAccepted && privacyAcknowledged;

  /** The version the server requires: `known`, or read now. */
  async function readRequired(known?: string): Promise<unknown> {
    if (known !== undefined) return known;
    if (!readRequiredVersion) return undefined;
    try {
      return await readRequiredVersion();
    } catch {
      // An unread version leaves the gate as it was before the check.
      return undefined;
    }
  }

  // The opening judgement, once. It may start the page's one reload, so it
  // runs after the render; a judgement that StrictMode's remount abandons is
  // dropped before it can reload.
  useEffect(() => {
    if (!openingCheck.current) return;
    let active = true;
    void readRequired(requiredVersion).then((required) => {
      if (!active) return;
      openingCheck.current = false;
      setVersionStep(consentVersionStep(required));
    });
    return () => {
      active = false;
    };
  }, []);

  async function retryVersion() {
    if (versionBusy) return;
    setVersionBusy(true);
    setVersionStep(consentVersionStep(await readRequired()));
    setVersionBusy(false);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!complete || busy || deletionFlow.step() === "deleting") return;
    setBusy(true);
    setError("");
    try {
      await onAccept();
    } catch (nextError) {
      // The server changed its legal version after the gate judged it:
      // judge again with what it requires now. If that still allows the
      // form, the refusal's own message says to reload.
      if (readRequiredVersion && isConsentVersionError(nextError)) {
        const step = consentVersionStep(await readRequired());
        if (step !== "form") {
          setVersionStep(step);
          setBusy(false);
          return;
        }
      }
      setError(errorMessage(nextError));
      setBusy(false);
    }
  }

  function closeDeletion() {
    if (!deletionFlow.cancel()) return;
    setDeleteConfirmation("");
    setDeletionError("");
    deleteTriggerRef.current?.focus({ preventScroll: true });
  }

  function toggleDeletion() {
    if (busy) return;
    if (!deletionFlow.open()) {
      closeDeletion();
      return;
    }
    setDeleteConfirmation("");
    setDeletionError("");
  }

  async function confirmDeletion() {
    if (busy || !email || !onDeleteAccount) return;
    setDeletionError("");
    try {
      await deletionFlow.confirm(deleteConfirmation, email, onDeleteAccount);
    } catch (nextError) {
      setDeletionError(errorMessage(nextError));
    }
  }

  if (versionStep === "checking" || versionStep === "reloading") {
    return <AppLoading />;
  }
  const versionNotice =
    versionStep === "reload" || versionStep === "update" ? versionStep : null;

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
        {versionNotice ? (
          <ConsentVersionNotice
            kind={versionNotice}
            busy={versionBusy}
            disabled={locked}
            onReload={() => window.location.reload()}
            onRetry={() => void retryVersion()}
            onLogout={() => void onLogout()}
          />
        ) : (
        <>
        <p>{t("현재 정책을 확인해야 할 일과 집중 기능을 계속 사용할 수 있습니다.")}</p>
        <LegalRevisionSummary notice={legalRevisionNotice} />
        {error ? <p role="alert" className="error">{t(error)}</p> : null}
        <form onSubmit={submit} aria-busy={busy}>
          <label className="auth-consent">
            <input
              type="checkbox"
              checked={ageConfirmed}
              disabled={locked}
              onChange={(event) => setAgeConfirmed(event.currentTarget.checked)}
            />
            <span>{t("만 14세 이상입니다.")}</span>
          </label>
          <label className="auth-consent">
            <input
              type="checkbox"
              checked={termsAccepted}
              disabled={locked}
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
              disabled={locked}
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
            disabled={!complete || locked}
          >
            {busy ? t("처리 중…") : t("동의하고 계속")}
          </button>
          <button
            className="secondary-button"
            type="button"
            disabled={locked}
            onClick={() => void onLogout()}
          >
            {t("로그아웃")}
          </button>
        </form>
        </>
        )}
        {/*
          Users who reject a revision must be able to leave without accepting
          it first; the API serves DELETE /auth/me before the consent check.
        */}
        {email && onDeleteAccount ? (
        <div className="consent-account-deletion">
          <button
            ref={deleteTriggerRef}
            className="consent-delete-trigger"
            type="button"
            aria-expanded={deletionOpen}
            aria-controls={deletionOpen ? CONSENT_DELETE_PANEL_ID : undefined}
            disabled={locked}
            onClick={toggleDeletion}
          >
            {t("동의하지 않고 계정 삭제")}
          </button>
          {deletionOpen ? (
            <section
              id={CONSENT_DELETE_PANEL_ID}
              className="consent-delete-confirmation"
              aria-labelledby={CONSENT_DELETE_TITLE_ID}
              aria-describedby={CONSENT_DELETE_DESCRIPTION_ID}
              aria-busy={deleting}
            >
              <h2 id={CONSENT_DELETE_TITLE_ID}>{t("계정을 삭제할까요?")}</h2>
              <p id={CONSENT_DELETE_DESCRIPTION_ID}>
                {t(
                  "보안을 위해 계정 삭제는 로그인 후 10분 안에만 가능합니다. 이전에 로그인했다면 취소한 다음 로그아웃하고 다시 로그인해 주세요.",
                )}{" "}
                <AccountDeletionRetention />
              </p>
              <label htmlFor={CONSENT_DELETE_EMAIL_ID}>
                {t("확인을 위해 로그인 이메일을 입력하세요.")}
                <input
                  id={CONSENT_DELETE_EMAIL_ID}
                  type="email"
                  autoComplete="off"
                  value={deleteConfirmation}
                  disabled={locked}
                  placeholder={email}
                  onChange={(event) =>
                    setDeleteConfirmation(event.currentTarget.value)
                  }
                />
              </label>
              {deletionError ? (
                <p role="alert" className="error">{t(deletionError)}</p>
              ) : null}
              <div className="consent-delete-actions">
                <button
                  className="secondary-button"
                  type="button"
                  autoFocus
                  disabled={locked}
                  onClick={closeDeletion}
                >
                  {t("취소")}
                </button>
                <button
                  className="consent-delete-confirm"
                  type="button"
                  disabled={
                    locked
                    || !accountDeletionEmailMatches(deleteConfirmation, email)
                  }
                  onClick={() => void confirmDeletion()}
                >
                  {deleting ? t("삭제 중…") : t("계정 영구 삭제")}
                </button>
              </div>
            </section>
          ) : null}
        </div>
        ) : null}
      </section>
    </main>
  );
}

export type AccountDeletionStep = "closed" | "confirming" | "deleting";

export interface AccountDeletionFlow {
  step(): AccountDeletionStep;
  open(): boolean;
  cancel(): boolean;
  confirm(
    typedEmail: string,
    accountEmail: string,
    deleteAccount: () => Promise<void>,
  ): Promise<boolean>;
}

/** Same comparison as the settings deletion dialog. */
export function accountDeletionEmailMatches(
  typedEmail: string,
  accountEmail: string,
): boolean {
  const expected = accountEmail.trim().toLowerCase();
  return expected !== "" && typedEmail.trim().toLowerCase() === expected;
}

/**
 * The consent gate's "decline and delete" path. Opening it only asks for
 * confirmation; the deletion handler runs from that step, after the sign-in
 * email is typed back, and only once however often confirm is pressed. The
 * step lives here rather than in React state so a second press before the
 * next render cannot start another deletion. A failure returns to the
 * confirmation step so the user can retry or cancel.
 */
export function createAccountDeletionFlow(
  onStepChange: (step: AccountDeletionStep) => void,
): AccountDeletionFlow {
  let current: AccountDeletionStep = "closed";
  const move = (next: AccountDeletionStep) => {
    current = next;
    onStepChange(next);
  };

  return {
    step: () => current,
    open() {
      if (current !== "closed") return false;
      move("confirming");
      return true;
    },
    cancel() {
      if (current !== "confirming") return false;
      move("closed");
      return true;
    },
    async confirm(typedEmail, accountEmail, deleteAccount) {
      if (
        current !== "confirming"
        || !accountDeletionEmailMatches(typedEmail, accountEmail)
      ) {
        return false;
      }
      move("deleting");
      try {
        await deleteAccount();
      } catch (error) {
        move("confirming");
        throw error;
      }
      return true;
    },
  };
}
