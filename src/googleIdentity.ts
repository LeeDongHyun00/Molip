import { translate as t, type SupportedLocale } from "./i18n";

interface GoogleCredentialResponse {
  credential?: string;
}

interface GoogleIdentityApi {
  initialize(options: {
    client_id: string;
    callback(response: GoogleCredentialResponse): void;
    nonce: string;
  }): void;
  renderButton(
    parent: HTMLElement,
    options: {
      locale: string;
      logo_alignment: "left";
      shape: "rectangular";
      size: "large";
      text: "continue_with";
      theme: "outline";
      type: "standard";
      width: number;
    },
  ): void;
}

interface GoogleWindow extends Window {
  google?: {
    accounts?: {
      id?: GoogleIdentityApi;
    };
  };
}

interface NoncePair {
  raw: string;
  hashed: string;
}

type CredentialHandler = (credential: string, nonce: string) => void;

const googleClientId = (import.meta.env.VITE_GOOGLE_CLIENT_ID ?? "").trim();
const scriptId = "google-identity-services";
const googleLocales: Record<SupportedLocale, string> = {
  ko: "ko",
  en: "en",
  ja: "ja",
  "zh-CN": "zh_CN",
};

let scriptPromise: Promise<GoogleIdentityApi> | undefined;
let identityPromise:
  | Promise<{ api: GoogleIdentityApi; nonce: NoncePair }>
  | undefined;
let activeHandler: CredentialHandler | undefined;

export function hasGoogleIdentityClient(): boolean {
  return Boolean(googleClientId);
}

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join(
    "",
  );
}

export async function createGoogleNonce(): Promise<NoncePair> {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  const raw = toHex(bytes);
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(raw),
  );
  return { raw, hashed: toHex(new Uint8Array(digest)) };
}

function googleIdentityApi(): GoogleIdentityApi | undefined {
  return (window as GoogleWindow).google?.accounts?.id;
}

function loadGoogleIdentity(
  locale: SupportedLocale,
): Promise<GoogleIdentityApi> {
  const available = googleIdentityApi();
  if (available) return Promise.resolve(available);
  if (scriptPromise) return scriptPromise;

  scriptPromise = new Promise((resolve, reject) => {
    const complete = () => {
      const api = googleIdentityApi();
      if (api) resolve(api);
      else reject(new Error(t("Google 로그인 모듈을 불러오지 못했습니다.")));
    };
    const fail = () =>
      reject(new Error(t("Google 로그인 모듈에 연결하지 못했습니다.")));

    const existing = document.getElementById(scriptId);
    if (existing instanceof HTMLScriptElement) {
      existing.addEventListener("load", complete, { once: true });
      existing.addEventListener("error", fail, { once: true });
      return;
    }

    const script = document.createElement("script");
    script.id = scriptId;
    script.src =
      `https://accounts.google.com/gsi/client?hl=${encodeURIComponent(googleLocales[locale])}`;
    script.async = true;
    script.defer = true;
    script.addEventListener("load", complete, { once: true });
    script.addEventListener("error", fail, { once: true });
    document.head.append(script);
  });

  return scriptPromise;
}

async function initializedIdentity(
  locale: SupportedLocale,
): Promise<{
  api: GoogleIdentityApi;
  nonce: NoncePair;
}> {
  if (!googleClientId) {
    throw new Error(t("Google Client ID가 설정되지 않았습니다."));
  }
  if (identityPromise) return identityPromise;

  identityPromise = Promise.all([loadGoogleIdentity(locale), createGoogleNonce()])
    .then(([api, nonce]) => {
      api.initialize({
        client_id: googleClientId,
        nonce: nonce.hashed,
        callback(response) {
          if (!response.credential) {
            throw new Error(t("Google 로그인 응답에 ID 토큰이 없습니다."));
          }
          activeHandler?.(response.credential, nonce.raw);
        },
      });
      return { api, nonce };
    });

  return identityPromise;
}

export async function renderGoogleIdentityButton(
  parent: HTMLElement,
  onCredential: CredentialHandler,
  locale: SupportedLocale = "ko",
): Promise<() => void> {
  activeHandler = onCredential;
  const { api } = await initializedIdentity(locale);
  parent.replaceChildren();
  api.renderButton(parent, {
    type: "standard",
    theme: "outline",
    size: "large",
    text: "continue_with",
    shape: "rectangular",
    logo_alignment: "left",
    width: Math.min(400, Math.max(240, Math.round(parent.clientWidth))),
    locale: googleLocales[locale],
  });

  return () => {
    if (activeHandler === onCredential) activeHandler = undefined;
    parent.replaceChildren();
  };
}
