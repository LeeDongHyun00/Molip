import {
  type DatabaseError,
  databaseError,
} from "../_shared/database-error.ts";
import { ApiError } from "../_shared/http.ts";
import {
  assertAllowedKeys,
  assertAllowedQueryKeys,
  integerValue,
  isJsonObject,
  type JsonObject,
  readBoundedRequestBody,
  singleQueryValue,
  stringValue,
  uuidValue,
  validationError,
} from "../_shared/validation.ts";

export const GPT_ROADMAP_SCOPE = "roadmap.write";
export const TOKEN_FORM_MAX_BYTES = 16 * 1024;
const VISIBLE_ASCII_PATTERN = /^[\x21-\x7e]+$/;
const PKCE_CHALLENGE_PATTERN = /^[A-Za-z0-9_-]{43}$/;
const PKCE_VERIFIER_PATTERN = /^[A-Za-z0-9._~-]{43,128}$/;
const AUTHORIZATION_QUERY_FIELDS = [
  "client_id",
  "redirect_uri",
  "response_type",
  "state",
  "scope",
  "code_challenge",
  "code_challenge_method",
] as const;
const TOKEN_FORM_FIELDS = [
  "grant_type",
  "client_id",
  "client_secret",
  "code",
  "redirect_uri",
  "code_verifier",
  "refresh_token",
  "scope",
] as const;

export class OAuthError extends Error {
  readonly status: number;
  readonly errorCode: string;
  readonly headers?: HeadersInit;

  constructor(
    status: number,
    errorCode: string,
    description: string,
    headers?: HeadersInit,
  ) {
    super(description);
    this.name = "OAuthError";
    this.status = status;
    this.errorCode = errorCode;
    this.headers = headers;
  }
}

export function normalizeOAuthTokenError(error: unknown): OAuthError {
  if (error instanceof OAuthError) return error;
  return new OAuthError(
    503,
    "temporarily_unavailable",
    "OAuth service is temporarily unavailable",
    { "retry-after": "3" },
  );
}

export interface OAuthAuthorizationRequest {
  clientId: string;
  redirectUri: string;
  responseType: "code";
  state: string;
  scope: typeof GPT_ROADMAP_SCOPE;
  codeChallenge: string | null;
  codeChallengeMethod: "S256" | null;
}

interface OAuthClientCredentials {
  clientId: string;
  clientSecret: string;
}

export type OAuthTokenGrant =
  | {
    grantType: "authorization_code";
    credentials: OAuthClientCredentials;
    code: string;
    redirectUri: string;
    codeVerifier: string | null;
  }
  | {
    grantType: "refresh_token";
    credentials: OAuthClientCredentials;
    refreshToken: string;
    scope: typeof GPT_ROADMAP_SCOPE | null;
  };

export interface OAuthTokenResponse {
  access_token: string;
  refresh_token: string;
  token_type: "Bearer";
  expires_in: number;
  scope: typeof GPT_ROADMAP_SCOPE;
}

export type OAuthRpc = (
  name: string,
  args: Record<string, unknown>,
) => Promise<{
  data: unknown;
  error: DatabaseError | null;
}>;

export interface OAuthAuthorizationDetails {
  authorization_id: string;
  client: {
    id: string;
    name: string;
    uri: string;
    logo_uri: string | null;
  };
  user: {
    id: string;
    email: string;
  };
  scope: typeof GPT_ROADMAP_SCOPE;
  redirect_uri: string;
}

function visibleAsciiValue(
  value: unknown,
  field: string,
  minimum: number,
  maximum: number,
): string {
  const parsed = stringValue(value, field, {
    min: minimum,
    max: maximum,
  }) as string;
  if (!VISIBLE_ASCII_PATTERN.test(parsed)) {
    throw validationError(
      `${field} must contain only visible ASCII characters`,
    );
  }
  return parsed;
}

function oauthVisibleAsciiValue(
  value: string | undefined,
  field: string,
  minimum: number,
  maximum: number,
): string {
  if (value === undefined) {
    throw new OAuthError(400, "invalid_request", `${field} is required`);
  }
  if (
    value.length < minimum || value.length > maximum ||
    !VISIBLE_ASCII_PATTERN.test(value)
  ) {
    throw new OAuthError(
      400,
      "invalid_request",
      `${field} must contain ${minimum} to ${maximum} visible ASCII characters`,
    );
  }
  return value;
}

function invalidClient(): OAuthError {
  return new OAuthError(
    401,
    "invalid_client",
    "Client authentication failed",
    { "www-authenticate": 'Basic realm="Molip OAuth", charset="UTF-8"' },
  );
}

function clientCredentialValue(
  value: string | undefined,
  minimum: number,
  maximum: number,
): string {
  if (
    value === undefined || value.length < minimum || value.length > maximum ||
    !VISIBLE_ASCII_PATTERN.test(value)
  ) {
    throw invalidClient();
  }
  return value;
}

function httpsUrlValue(value: unknown, field: string): string {
  const parsed = stringValue(value, field, { min: 1, max: 2048 }) as string;
  let url: URL;
  try {
    url = new URL(parsed);
  } catch {
    throw validationError(`${field} must be an absolute HTTPS URL`);
  }
  if (
    url.protocol !== "https:" || url.username || url.password || url.hash
  ) {
    throw validationError(
      `${field} must be an absolute HTTPS URL without credentials or a fragment`,
    );
  }
  return parsed;
}

function oauthHttpsUrlValue(value: string | undefined, field: string): string {
  if (value === undefined) {
    throw new OAuthError(400, "invalid_request", `${field} is required`);
  }
  try {
    return httpsUrlValue(value, field);
  } catch {
    throw new OAuthError(
      400,
      "invalid_request",
      `${field} must be an absolute HTTPS URL without credentials or a fragment`,
    );
  }
}

function scopeValue(value: unknown): typeof GPT_ROADMAP_SCOPE {
  if (value !== GPT_ROADMAP_SCOPE) {
    throw validationError(`scope must be ${GPT_ROADMAP_SCOPE}`);
  }
  return GPT_ROADMAP_SCOPE;
}

function oauthScopeValue(
  value: string | undefined,
  required: boolean,
): typeof GPT_ROADMAP_SCOPE | null {
  if (value === undefined && !required) return null;
  if (value !== GPT_ROADMAP_SCOPE) {
    throw new OAuthError(
      400,
      "invalid_scope",
      `scope must be ${GPT_ROADMAP_SCOPE}`,
    );
  }
  return GPT_ROADMAP_SCOPE;
}

function requiredQuery(url: URL, field: string): string {
  const value = singleQueryValue(url.searchParams, field);
  if (value === undefined) throw validationError(`${field} is required`);
  return value;
}

export function parseOAuthAuthorizationRequest(
  url: URL,
  resource?: string,
): OAuthAuthorizationRequest {
  assertAllowedQueryKeys(
    url.searchParams,
    resource
      ? [...AUTHORIZATION_QUERY_FIELDS, "resource", "ui_locales"]
      : AUTHORIZATION_QUERY_FIELDS,
  );
  if (resource) {
    // ChatGPT supplies this optional display hint. It grants no scope and
    // never changes the registered redirect, identity, or resource binding.
    const locales = singleQueryValue(url.searchParams, "ui_locales");
    if (
      locales !== undefined &&
      (locales.length > 256 ||
        !/^[A-Za-z]{2,8}(?:-[A-Za-z0-9]{1,8})*(?: [A-Za-z]{2,8}(?:-[A-Za-z0-9]{1,8})*)*$/
          .test(locales))
    ) {
      throw validationError("ui_locales must contain bounded language tags");
    }
  }
  if (resource && singleQueryValue(url.searchParams, "resource") !== resource) {
    throw new OAuthError(
      400,
      "invalid_target",
      "The requested resource is not supported",
    );
  }
  const responseType = requiredQuery(url, "response_type");
  if (responseType !== "code") {
    throw validationError("response_type must be code");
  }
  const scope = scopeValue(requiredQuery(url, "scope"));
  const codeChallenge = singleQueryValue(url.searchParams, "code_challenge");
  const codeChallengeMethod = singleQueryValue(
    url.searchParams,
    "code_challenge_method",
  );
  if (resource && (!codeChallenge || codeChallengeMethod !== "S256")) {
    throw new OAuthError(400, "invalid_request", "S256 PKCE is required");
  }
  if ((codeChallenge === undefined) !== (codeChallengeMethod === undefined)) {
    throw validationError(
      "code_challenge and code_challenge_method must be provided together",
    );
  }
  if (
    codeChallenge !== undefined &&
    !PKCE_CHALLENGE_PATTERN.test(codeChallenge)
  ) {
    throw validationError("code_challenge must be an S256 base64url digest");
  }
  if (codeChallengeMethod !== undefined && codeChallengeMethod !== "S256") {
    throw validationError("code_challenge_method must be S256");
  }

  return {
    clientId: visibleAsciiValue(
      requiredQuery(url, "client_id"),
      "client_id",
      1,
      200,
    ),
    redirectUri: httpsUrlValue(
      requiredQuery(url, "redirect_uri"),
      "redirect_uri",
    ),
    responseType: "code",
    state: visibleAsciiValue(
      requiredQuery(url, "state"),
      "state",
      1,
      512,
    ),
    scope,
    codeChallenge: codeChallenge ?? null,
    codeChallengeMethod: codeChallenge === undefined ? null : "S256",
  };
}

async function readTokenForm(
  request: Request,
  resource?: string,
): Promise<URLSearchParams> {
  const contentType = request.headers.get("content-type")?.split(";", 1)[0]
    .trim().toLowerCase();
  const invalidContentType =
    contentType !== "application/x-www-form-urlencoded";
  const declaredLength = Number(request.headers.get("content-length"));
  const declaredOversized = request.headers.has("content-length") &&
    Number.isFinite(declaredLength) && declaredLength > TOKEN_FORM_MAX_BYTES;
  const body = await readBoundedRequestBody(request, {
    maxBytes: TOKEN_FORM_MAX_BYTES,
    alreadyRejected: invalidContentType || declaredOversized,
    maxDrainBytes: TOKEN_FORM_MAX_BYTES,
  });

  if (invalidContentType) {
    throw new OAuthError(
      400,
      "invalid_request",
      "Content-Type must be application/x-www-form-urlencoded",
    );
  }
  if (
    declaredOversized || body.oversized || body.failure === "drain_limit"
  ) {
    throw new OAuthError(400, "invalid_request", "Token request is too large");
  }
  if (body.failure === "timeout") {
    throw new OAuthError(
      400,
      "invalid_request",
      "Token request body was not received in time",
    );
  }
  if (body.failure === "stream_error") {
    throw new OAuthError(
      400,
      "invalid_request",
      "Token request body could not be read",
    );
  }

  const parameters = new URLSearchParams(body.text);
  const allowed = new Set<string>(
    resource ? [...TOKEN_FORM_FIELDS, "resource"] : TOKEN_FORM_FIELDS,
  );
  const unexpected = [...new Set(parameters.keys())].filter((field) =>
    !allowed.has(field)
  );
  if (unexpected.length) {
    throw new OAuthError(
      400,
      "invalid_request",
      "Token request contains unsupported parameters",
    );
  }
  for (const field of allowed) {
    if (parameters.getAll(field).length > 1) {
      throw new OAuthError(
        400,
        "invalid_request",
        `${field} must not be repeated`,
      );
    }
  }
  if (resource && parameters.get("resource") !== resource) {
    throw new OAuthError(
      400,
      "invalid_target",
      "The requested resource is not supported",
    );
  }
  return parameters;
}

function formValue(
  parameters: URLSearchParams,
  field: string,
): string | undefined {
  const value = parameters.get(field);
  return value === null ? undefined : value;
}

function decodeBasicComponent(value: string): string {
  try {
    return decodeURIComponent(value.replace(/\+/g, " "));
  } catch {
    throw invalidClient();
  }
}

function basicCredentials(header: string): OAuthClientCredentials {
  const match = /^Basic ([A-Za-z0-9+/]+={0,2})$/i.exec(header);
  if (!match) {
    throw invalidClient();
  }
  let decoded: string;
  try {
    const binary = atob(match[1]);
    const bytes = Uint8Array.from(
      binary,
      (character) => character.charCodeAt(0),
    );
    decoded = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw invalidClient();
  }
  const separator = decoded.indexOf(":");
  if (separator < 1) {
    throw invalidClient();
  }
  return {
    clientId: clientCredentialValue(
      decodeBasicComponent(decoded.slice(0, separator)),
      1,
      200,
    ),
    clientSecret: clientCredentialValue(
      decodeBasicComponent(decoded.slice(separator + 1)),
      16,
      512,
    ),
  };
}

function clientCredentials(
  request: Request,
  parameters: URLSearchParams,
): OAuthClientCredentials {
  const authorization = request.headers.get("authorization");
  const bodyClientId = formValue(parameters, "client_id");
  const bodyClientSecret = formValue(parameters, "client_secret");

  if (authorization !== null) {
    const credentials = basicCredentials(authorization);
    if (bodyClientSecret !== undefined) {
      throw new OAuthError(
        400,
        "invalid_request",
        "client_secret must not be sent with HTTP Basic authentication",
      );
    }
    if (
      bodyClientId !== undefined &&
      clientCredentialValue(bodyClientId, 1, 200) !==
        credentials.clientId
    ) {
      throw invalidClient();
    }
    return credentials;
  }

  return {
    clientId: clientCredentialValue(bodyClientId, 1, 200),
    clientSecret: clientCredentialValue(bodyClientSecret, 16, 512),
  };
}

export async function parseOAuthTokenRequest(
  request: Request,
  resource?: string,
): Promise<OAuthTokenGrant> {
  const parameters = await readTokenForm(request, resource);
  const credentials = clientCredentials(request, parameters);
  const grantType = formValue(parameters, "grant_type");

  if (grantType === "authorization_code") {
    if (
      formValue(parameters, "refresh_token") !== undefined ||
      formValue(parameters, "scope") !== undefined
    ) {
      throw new OAuthError(
        400,
        "invalid_request",
        "authorization_code grant contains incompatible parameters",
      );
    }
    const codeVerifier = formValue(parameters, "code_verifier");
    if (resource && !codeVerifier) {
      throw new OAuthError(400, "invalid_request", "PKCE verifier is required");
    }
    if (
      codeVerifier !== undefined && !PKCE_VERIFIER_PATTERN.test(codeVerifier)
    ) {
      throw new OAuthError(
        400,
        "invalid_request",
        "code_verifier must satisfy RFC 7636",
      );
    }
    return {
      grantType,
      credentials,
      code: oauthVisibleAsciiValue(
        formValue(parameters, "code"),
        "code",
        32,
        512,
      ),
      redirectUri: oauthHttpsUrlValue(
        formValue(parameters, "redirect_uri"),
        "redirect_uri",
      ),
      codeVerifier: codeVerifier ?? null,
    };
  }

  if (grantType === "refresh_token") {
    if (
      formValue(parameters, "code") !== undefined ||
      formValue(parameters, "redirect_uri") !== undefined ||
      formValue(parameters, "code_verifier") !== undefined
    ) {
      throw new OAuthError(
        400,
        "invalid_request",
        "refresh_token grant contains incompatible parameters",
      );
    }
    return {
      grantType,
      credentials,
      refreshToken: oauthVisibleAsciiValue(
        formValue(parameters, "refresh_token"),
        "refresh_token",
        32,
        512,
      ),
      scope: oauthScopeValue(formValue(parameters, "scope"), false),
    };
  }

  throw new OAuthError(
    400,
    "unsupported_grant_type",
    "grant_type must be authorization_code or refresh_token",
  );
}

function objectValue(value: unknown, field: string): JsonObject {
  if (!isJsonObject(value)) {
    throw new ApiError(
      500,
      "internal_error",
      "The request could not be completed",
      undefined,
      undefined,
      `oauth_response:${field}`,
    );
  }
  return value;
}

function internalValue<T>(callback: () => T, category: string): T {
  try {
    return callback();
  } catch {
    throw new ApiError(
      500,
      "internal_error",
      "The request could not be completed",
      undefined,
      undefined,
      `oauth_response:${category}`,
    );
  }
}

export function authorizationIdResponse(value: unknown): string {
  const response = objectValue(value, "authorization_create");
  internalValue(
    () => assertAllowedKeys(response, ["authorization_id"]),
    "authorization_create",
  );
  return internalValue(
    () => uuidValue(response.authorization_id, "authorization_id") as string,
    "authorization_create",
  );
}

export function parseOAuthAuthorizationDetails(
  value: unknown,
): OAuthAuthorizationDetails {
  const response = objectValue(value, "authorization_details");
  const client = objectValue(response.client, "authorization_client");
  const user = objectValue(response.user, "authorization_user");
  return internalValue(() => {
    assertAllowedKeys(response, [
      "authorization_id",
      "client",
      "user",
      "scope",
      "redirect_uri",
    ]);
    assertAllowedKeys(client, ["id", "name", "uri", "logo_uri"]);
    assertAllowedKeys(user, ["id", "email"]);
    return {
      authorization_id: uuidValue(
        response.authorization_id,
        "authorization_id",
      ) as string,
      client: {
        id: visibleAsciiValue(client.id, "client.id", 1, 200),
        name: stringValue(client.name, "client.name", {
          trim: true,
          min: 1,
          max: 120,
        }) as string,
        uri: httpsUrlValue(client.uri, "client.uri"),
        logo_uri: client.logo_uri === null
          ? null
          : httpsUrlValue(client.logo_uri, "client.logo_uri"),
      },
      user: {
        id: uuidValue(user.id, "user.id") as string,
        email: stringValue(user.email, "user.email", {
          min: 3,
          max: 320,
        }) as string,
      },
      scope: scopeValue(response.scope),
      redirect_uri: httpsUrlValue(response.redirect_uri, "redirect_uri"),
    };
  }, "authorization_details");
}

function redirectWithParameters(
  redirectUri: string,
  expectedRedirectUri: string,
  parameters: Record<string, string>,
): string {
  const actual = httpsUrlValue(redirectUri, "redirect_uri");
  const expected = httpsUrlValue(expectedRedirectUri, "expected_redirect_uri");
  if (actual !== expected) {
    throw validationError(
      "redirect_uri does not match the authorization request",
    );
  }
  const redirect = new URL(actual);
  for (const [name, value] of Object.entries(parameters)) {
    redirect.searchParams.set(name, value);
  }
  return redirect.toString();
}

export function approvalRedirect(
  value: unknown,
  expectedRedirectUri: string,
): string {
  const response = objectValue(value, "authorization_approve");
  return internalValue(() => {
    assertAllowedKeys(response, ["redirect_uri", "code", "state"]);
    return redirectWithParameters(
      httpsUrlValue(response.redirect_uri, "redirect_uri"),
      expectedRedirectUri,
      {
        code: visibleAsciiValue(response.code, "code", 32, 512),
        state: visibleAsciiValue(response.state, "state", 1, 512),
      },
    );
  }, "authorization_approve");
}

export function denialRedirect(
  value: unknown,
  expectedRedirectUri: string,
): string {
  const response = objectValue(value, "authorization_deny");
  return internalValue(() => {
    assertAllowedKeys(response, ["redirect_uri", "state"]);
    return redirectWithParameters(
      httpsUrlValue(response.redirect_uri, "redirect_uri"),
      expectedRedirectUri,
      {
        error: "access_denied",
        error_description: "The resource owner denied the request",
        state: visibleAsciiValue(response.state, "state", 1, 512),
      },
    );
  }, "authorization_deny");
}

export function parseOAuthTokenResponse(value: unknown): OAuthTokenResponse {
  const response = objectValue(value, "token");
  if (
    Object.keys(response).length === 1 && response.error === "invalid_grant"
  ) {
    // The refresh RPC returns this marker only after committing token-family
    // revocation. Converting it at the Edge preserves that security mutation
    // while still producing the standard OAuth response for the client.
    throw new OAuthError(
      400,
      "invalid_grant",
      "Authorization grant is invalid or expired",
    );
  }
  return internalValue(() => {
    assertAllowedKeys(response, [
      "access_token",
      "refresh_token",
      "token_type",
      "expires_in",
      "scope",
    ]);
    if (response.token_type !== "Bearer") {
      throw validationError("token_type must be Bearer");
    }
    return {
      access_token: visibleAsciiValue(
        response.access_token,
        "access_token",
        32,
        512,
      ),
      refresh_token: visibleAsciiValue(
        response.refresh_token,
        "refresh_token",
        32,
        512,
      ),
      token_type: "Bearer",
      expires_in: integerValue(
        response.expires_in,
        "expires_in",
        60,
        31_536_000,
      ),
      scope: scopeValue(response.scope),
    };
  }, "token");
}

export async function executeOAuthTokenGrant(
  grant: OAuthTokenGrant,
  invokeRpc: OAuthRpc,
): Promise<OAuthTokenResponse> {
  const attempt = await invokeRpc(
    "api_oauth_record_token_attempt",
    {
      client_id: grant.credentials.clientId,
      client_secret: grant.credentials.clientSecret,
    },
  );
  if (attempt.error) throw mapOAuthTokenDatabaseError(attempt.error);
  if (attempt.data !== null) {
    throw new ApiError(
      500,
      "internal_error",
      "The request could not be completed",
      undefined,
      undefined,
      "oauth_rate_limit_response:invalid",
    );
  }

  const name = grant.grantType === "authorization_code"
    ? "api_oauth_exchange_authorization_code"
    : "api_oauth_refresh_access_token";
  const args = grant.grantType === "authorization_code"
    ? {
      client_id: grant.credentials.clientId,
      client_secret: grant.credentials.clientSecret,
      code: grant.code,
      redirect_uri: grant.redirectUri,
      code_verifier: grant.codeVerifier,
    }
    : {
      client_id: grant.credentials.clientId,
      client_secret: grant.credentials.clientSecret,
      refresh_token: grant.refreshToken,
      scope: grant.scope,
    };
  const { data, error } = await invokeRpc(name, args);
  if (error) throw mapOAuthTokenDatabaseError(error);
  return parseOAuthTokenResponse(data);
}

export function opaqueAccessToken(request: Request): string {
  const authorization = request.headers.get("authorization");
  const match = authorization?.match(/^Bearer ([\x21-\x7e]{32,512})$/i);
  if (!match) {
    throw new ApiError(
      401,
      "invalid_token",
      "A valid OAuth access token is required",
      undefined,
      {
        "www-authenticate": 'Bearer realm="Molip GPT", error="invalid_token"',
      },
    );
  }
  return match[1];
}

export function mapOAuthTokenDatabaseError(error: DatabaseError): Error {
  const message = error.message ?? "";
  if (message.startsWith("MOLIP_OAUTH_RATE_LIMIT:")) {
    return new OAuthError(
      429,
      "temporarily_unavailable",
      "Too many token requests. Try again later",
      { "retry-after": "60" },
    );
  }
  if (message.startsWith("MOLIP_OAUTH_INVALID_CLIENT:")) {
    return new OAuthError(
      401,
      "invalid_client",
      "Client authentication failed",
      { "www-authenticate": 'Basic realm="Molip OAuth", charset="UTF-8"' },
    );
  }
  if (message.startsWith("MOLIP_OAUTH_INVALID_GRANT:")) {
    return new OAuthError(
      400,
      "invalid_grant",
      "Authorization grant is invalid or expired",
    );
  }
  if (message.startsWith("MOLIP_OAUTH_INVALID_SCOPE:")) {
    return new OAuthError(
      400,
      "invalid_scope",
      "Requested scope is invalid",
    );
  }
  return databaseError(error, "OAuth grant");
}

export function mapOAuthAccessDatabaseError(error: DatabaseError): ApiError {
  if ((error.message ?? "").startsWith("MOLIP_OAUTH_INVALID_TOKEN:")) {
    return new ApiError(
      401,
      "invalid_token",
      "Access token is invalid or expired",
      undefined,
      {
        "www-authenticate": 'Bearer realm="Molip GPT", error="invalid_token"',
      },
    );
  }
  return databaseError(error, "Roadmap");
}
