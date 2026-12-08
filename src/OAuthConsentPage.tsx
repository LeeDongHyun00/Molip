import {
  lazy,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";

import {
  api,
  type OAuthAuthorizationDetails,
  type User,
} from "./api";
import { normalizeLocale, useI18n } from "./i18n";
import {
  clearOAuthConsentAuthorization,
  oauthConsentReturnTarget,
  parseOAuthClientRedirect,
  resolveOAuthConsentRequest,
} from "./oauthConsent";
import { getSupabaseClient } from "./supabase";

const AuthScreen = lazy(() =>
  import("./components/AuthSurfaces").then((module) => ({
    default: module.AuthScreen,
  }))
);
const ConsentScreen = lazy(() =>
  import("./components/AuthSurfaces").then((module) => ({
    default: module.ConsentScreen,
  }))
);

type PagePhase =
  | "loading"
  | "login"
  | "legal-consent"
  | "authorization"
  | "redirecting"
  | "error";

function errorMessage(error: unknown): string {
  return error instanceof Error
    ? error.message
    : "OAuth 승인 요청을 처리하지 못했습니다.";
}

function browserTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
}

const LOOPBACK_WARNING_ID = "oauth-consent-loopback-warning";

function safeLogoUri(value: string | null): string | null {
  if (!value) return null;
  try {
    const uri = new URL(value);
    return uri.protocol === "https:" ? uri.toString() : null;
  } catch {
    return null;
  }
}

function assertAuthorizationOwner(
  details: OAuthAuthorizationDetails,
  authorizationId: string,
  ownerId: string,
): void {
  if (
    details.authorization_id !== authorizationId
    || details.user.id !== ownerId
    || !parseOAuthClientRedirect(details.redirect_uri)
  ) {
    throw new Error("허용되지 않은 OAuth 승인 요청입니다.");
  }
}

export function redirectToClient(
  redirectUrl: string,
  expectedRedirectUri: string,
): void {
  let target: URL;
  try {
    target = new URL(redirectUrl);
  } catch {
    throw new Error("OAuth 클라이언트의 돌아갈 주소가 올바르지 않습니다.");
  }
  // Allowed targets: see parseOAuthClientRedirect. Only the query may differ
  // from the redirect the screen showed, as the broker adds code and state.
  const returned = parseOAuthClientRedirect(redirectUrl);
  const shown = parseOAuthClientRedirect(expectedRedirectUri);
  if (
    !returned
    || !shown
    || returned.url.origin !== shown.url.origin
    || returned.url.pathname !== shown.url.pathname
  ) {
    throw new Error("안전하지 않은 OAuth 돌아갈 주소를 차단했습니다.");
  }
  window.location.assign(target.toString());
  clearOAuthConsentAuthorization();
}

export function OAuthAuthorizationPanel({
  busy,
  details,
  error,
  onApprove,
  onDeny,
  onOtherAccount,
}: {
  busy: boolean;
  details: OAuthAuthorizationDetails;
  error: string;
  onApprove(): void;
  onDeny(): void;
  onOtherAccount(): void;
}) {
  const { t } = useI18n();
  const heading = useRef<HTMLHeadingElement | null>(null);
  const scopes = details.scope.trim().split(/\s+/).filter(Boolean);
  const redirect = parseOAuthClientRedirect(details.redirect_uri);
  const host = redirect?.host ?? details.redirect_uri;
  const loopback = redirect?.loopback === true;
  const logoUri = safeLogoUri(details.client.logo_uri);

  useEffect(() => heading.current?.focus(), []);

  return (
    <main className="auth-shell auth-shell-login oauth-consent-shell">
      <section
        className="auth-panel oauth-consent-panel"
        aria-labelledby="oauth-consent-title"
        aria-busy={busy}
      >
        <div className="oauth-consent-brand" aria-hidden="true">
          <span className="brand-mark">
            <img src="/assets/figma/brand-mark.svg" alt="" />
          </span>
          <span>Molip</span>
        </div>
        <p className="eyebrow">{details.client.name} · Molip</p>
        <h1 id="oauth-consent-title" ref={heading} tabIndex={-1}>
          {t("Molip 연결 승인")}
        </h1>
        <p className="oauth-consent-lead">
          {t("다음 서비스가 Molip에 로드맵을 저장하도록 허용할지 확인해 주세요.")}
        </p>

        <div className="oauth-client-summary">
          {logoUri ? <img src={logoUri} alt="" /> : null}
          <div>
            <strong>{details.client.name}</strong>
            <span>{t("요청한 서비스")}</span>
          </div>
        </div>

        <dl className="oauth-consent-details">
          <div>
            <dt>{t("연결할 계정")}</dt>
            <dd>{details.user.email}</dd>
          </div>
          <div>
            <dt>{t("요청한 권한")}</dt>
            <dd>
              {scopes.length > 0 ? (
                <ul aria-label={t("요청한 OAuth 권한 목록")}>
                  {scopes.map((scope) => <li key={scope}>{scope}</li>)}
                </ul>
              ) : t("기본 연결 권한")}
            </dd>
          </div>
          <div>
            <dt>{t("승인 후 돌아갈 곳")}</dt>
            <dd aria-describedby={loopback ? LOOPBACK_WARNING_ID : undefined}>
              {loopback ? t("이 컴퓨터({host})", { host }) : host}
            </dd>
          </div>
        </dl>

        {loopback ? (
          <p className="oauth-consent-loopback" id={LOOPBACK_WARNING_ID}>
            {t("허용하면 이 컴퓨터에서 실행 중인 앱이 승인 결과를 받습니다. 직접 시작한 연결이 아니면 허용하지 마세요.")}
          </p>
        ) : null}
        <p className="oauth-consent-notice">
          {t(
            "허용하면 {client}에서 사용자가 확인한 로드맵의 프로젝트·단계·할 일을 이 Molip 계정에 저장할 수 있습니다. Google 비밀번호는 공유되지 않습니다.",
            { client: details.client.name },
          )}
        </p>
        {error ? <p className="error" role="alert">{t(error)}</p> : null}

        <div className="oauth-consent-actions">
          <button
            className="primary-button"
            type="button"
            disabled={busy}
            aria-describedby={loopback ? LOOPBACK_WARNING_ID : undefined}
            onClick={onApprove}
          >
            {busy ? t("처리 중…") : t("허용하고 연결")}
          </button>
          <button
            className="secondary-button"
            type="button"
            disabled={busy}
            onClick={onDeny}
          >
            {t("허용하지 않음")}
          </button>
        </div>
        <button
          className="oauth-other-account"
          type="button"
          disabled={busy}
          onClick={onOtherAccount}
        >
          {t("다른 Molip 계정으로 연결")}
        </button>
        <p className="oauth-consent-legal">
          <a href="/privacy" target="_blank" rel="noopener noreferrer">
            {t("개인정보 처리방침")}
          </a>
          <span aria-hidden="true"> · </span>
          <a href="/terms" target="_blank" rel="noopener noreferrer">
            {t("서비스 이용약관")}
          </a>
        </p>
      </section>
    </main>
  );
}

export default function OAuthConsentPage() {
  const { locale, setLocale, t } = useI18n();
  const [request] = useState(() => resolveOAuthConsentRequest(window.location));
  const authorizationId = request.authorizationId;
  const initialRequestError = request.authorizationId !== null
    ? ""
    : request.reason === "invalid"
      ? "OAuth 승인 요청 주소가 올바르지 않습니다."
      : "OAuth 승인 요청이 없거나 만료되었습니다.";
  const [phase, setPhase] = useState<PagePhase>(
    authorizationId ? "loading" : "error",
  );
  const [user, setUser] = useState<User | null>(null);
  const [details, setDetails] = useState<OAuthAuthorizationDetails | null>(null);
  const [error, setError] = useState(initialRequestError);
  const [busy, setBusy] = useState(false);
  const operation = useRef(0);

  const loadAuthorization = useCallback(async (
    currentUser: User,
    operationId: number,
  ) => {
    if (!authorizationId) return;
    const data = await api.oauthAuthorization(authorizationId, {
      expectedOwnerId: currentUser.id,
    });
    if (operation.current !== operationId) return;
    assertAuthorizationOwner(data, authorizationId, currentUser.id);
    setDetails(data);
    setUser(currentUser);
    setError("");
    setPhase("authorization");
  }, [authorizationId]);

  const bootstrap = useCallback(async () => {
    if (!authorizationId) return;
    const operationId = ++operation.current;
    setPhase("loading");
    setError("");
    try {
      const client = getSupabaseClient();
      const { data, error: sessionError } = await client.auth.getSession();
      if (operation.current !== operationId) return;
      if (sessionError) {
        throw new Error("로그인 세션을 확인하지 못했습니다.", {
          cause: sessionError,
        });
      }
      const sessionUser = data.session?.user;
      if (!sessionUser) {
        setUser(null);
        setPhase("login");
        return;
      }

      let response = await api.me({ expectedOwnerId: sessionUser.id });
      if (operation.current !== operationId) return;
      if (!response.user.preferences_initialized) {
        response = await api.claimInitialPreferences({
          timezone: browserTimeZone(),
          locale,
        }, { expectedOwnerId: sessionUser.id });
      }
      if (operation.current !== operationId) return;
      if (response.user.consent_required) {
        const acceptedLocale = api.pendingGoogleOAuthConsentLocale();
        if (acceptedLocale) {
          response = await api.acceptConsentFromSignIn(response, acceptedLocale, {
            expectedOwnerId: sessionUser.id,
          });
        }
      }
      api.clearGoogleOAuthConsentIntent();
      if (operation.current !== operationId) return;

      setLocale(normalizeLocale(response.user.locale, locale));
      setUser(response.user);
      if (response.user.consent_required) {
        setPhase("legal-consent");
        return;
      }
      await loadAuthorization(response.user, operationId);
    } catch (nextError) {
      if (operation.current !== operationId) return;
      setError(errorMessage(nextError));
      setPhase("error");
    }
  }, [authorizationId, loadAuthorization, locale, setLocale]);

  useEffect(() => {
    void bootstrap();
    return () => {
      operation.current += 1;
    };
  }, [bootstrap]);

  const authenticateWithGoogleCredential = useCallback(async (
    token: string,
    nonce: string,
  ) => {
    if (!authorizationId) return;
    const operationId = ++operation.current;
    let response = await api.loginWithGoogleIdToken(token, nonce, {
      timezone: browserTimeZone(),
      locale,
    });
    if (response.user.consent_required) {
      response = await api.acceptConsentFromSignIn(response, locale, {
        expectedOwnerId: response.user.id,
      });
    }
    if (operation.current !== operationId) return;
    setUser(response.user);
    // Not posted for another legal version: the gate explains it.
    if (response.user.consent_required) {
      setPhase("legal-consent");
      return;
    }
    await loadAuthorization(response.user, operationId);
  }, [authorizationId, loadAuthorization, locale]);

  const authenticateWithGoogleRedirect = useCallback(async () => {
    if (!authorizationId) return;
    const returnTarget = oauthConsentReturnTarget(
      window.location.origin,
      authorizationId,
    );
    await api.loginWithGoogle(locale, returnTarget);
  }, [authorizationId, locale]);

  const acceptLegalConsent = useCallback(async () => {
    if (!user) return;
    const operationId = ++operation.current;
    const response = await api.acceptCurrentConsent(locale, {
      expectedOwnerId: user.id,
    });
    if (operation.current !== operationId) return;
    setUser(response.user);
    await loadAuthorization(response.user, operationId);
  }, [loadAuthorization, locale, user]);

  const useOtherAccount = useCallback(async () => {
    const currentUser = user;
    const operationId = ++operation.current;
    setBusy(true);
    setError("");
    try {
      if (currentUser) {
        await api.logout({ expectedOwnerId: currentUser.id });
      }
      if (operation.current !== operationId) return;
      setDetails(null);
      setUser(null);
      setPhase("login");
    } catch (nextError) {
      if (operation.current !== operationId) return;
      setError(errorMessage(nextError));
    } finally {
      if (operation.current === operationId) setBusy(false);
    }
  }, [user]);

  const decide = useCallback(async (decision: "approve" | "deny") => {
    if (!authorizationId || !details || !user || busy) return;
    const operationId = ++operation.current;
    setBusy(true);
    setError("");
    let decided = false;
    try {
      assertAuthorizationOwner(details, authorizationId, user.id);
      const response = decision === "approve"
        ? await api.approveOAuthAuthorization(authorizationId, {
          expectedOwnerId: user.id,
        })
        : await api.denyOAuthAuthorization(authorizationId, {
          expectedOwnerId: user.id,
        });
      if (operation.current !== operationId) return;
      decided = true;
      redirectToClient(response.redirect_url, details.redirect_uri);
      setPhase("redirecting");
    } catch (nextError) {
      if (operation.current !== operationId) return;
      setError(errorMessage(nextError));
      setBusy(false);
      // The broker has already recorded the decision; another click would fail.
      if (decided) setPhase("error");
    }
  }, [authorizationId, busy, details, user]);

  if (phase === "login") {
    return (
      <AuthScreen
        initialError=""
        onBack={() => window.location.assign("/")}
        onGoogleCredential={authenticateWithGoogleCredential}
        onGoogle={authenticateWithGoogleRedirect}
      />
    );
  }

  if (phase === "legal-consent" && user) {
    return (
      <ConsentScreen
        requiredVersion={user.required_consent_version}
        readRequiredVersion={async () =>
          (await api.me({ expectedOwnerId: user.id })).user
            .required_consent_version}
        onAccept={acceptLegalConsent}
        onLogout={useOtherAccount}
      />
    );
  }

  if (phase === "authorization" && details) {
    return (
      <OAuthAuthorizationPanel
        busy={busy}
        details={details}
        error={error}
        onApprove={() => void decide("approve")}
        onDeny={() => void decide("deny")}
        onOtherAccount={() => void useOtherAccount()}
      />
    );
  }

  return (
    <main className="auth-shell auth-shell-login oauth-consent-shell">
      <section
        className="auth-panel oauth-consent-panel oauth-consent-state"
        aria-labelledby="oauth-consent-state-title"
      >
        <div className="oauth-consent-brand" aria-hidden="true">
          <span className="brand-mark">
            <img src="/assets/figma/brand-mark.svg" alt="" />
          </span>
          <span>Molip</span>
        </div>
        <h1 id="oauth-consent-state-title">
          {phase === "error"
            ? t("연결 요청을 확인할 수 없습니다")
            : t("Molip 연결 확인 중")}
        </h1>
        {phase === "error" ? (
          <>
            <p className="error" role="alert">{t(error)}</p>
            {authorizationId ? (
              <button
                className="primary-button"
                type="button"
                onClick={() => void bootstrap()}
              >
                {t("다시 시도")}
              </button>
            ) : null}
            <a className="oauth-home-link" href="/">{t("Molip 홈으로 이동")}</a>
          </>
        ) : (
          <p role="status" aria-live="polite">
            {phase === "redirecting"
              ? t("요청한 서비스로 돌아가는 중…")
              : t("로그인과 승인 요청을 안전하게 확인하고 있습니다…")}
          </p>
        )}
      </section>
    </main>
  );
}
