# Production setup

Molip Roadmap exposes its Action and first-party OAuth authorization-code broker
through the verified Molip domain. Vercel reverse-proxies those public routes to
the existing Molip Supabase Edge Function. ChatGPT receives only a narrowly scoped,
opaque access/refresh-token pair. It never receives a Supabase web-session JWT, a
Google token, or the service-role key.

## 1. Deploy and verify the backend contract

Public GPT production endpoints:

- Action API:
  `POST https://www.molip.app/api/v1/gpt/roadmaps`
- Authorization URL:
  `https://www.molip.app/api/v1/oauth/authorize`
- Token URL:
  `https://www.molip.app/api/v1/oauth/token`
- Molip consent page:
  `https://www.molip.app/oauth/consent?authorization_id=...`

Deploy the three exact Vercel rewrites, database migration, Edge Function, and web
consent page together. Only `/api/v1/oauth/authorize`, `/api/v1/oauth/token`, and
`/api/v1/gpt/roadmaps` on `www.molip.app` proxy server-side to their matching
Supabase Edge Function paths. The proxy must preserve the method, query, request
body, OAuth client authentication, response status, redirect `Location`, content
type, and cache-control headers. Do not add a broad `/api/v1/:path*` proxy. The
Edge environment must have the Supabase URL, anon key, and service-role key needed
by its internal service client. Never expose the service-role key in a Vite
variable, browser response, GPT file, screenshot, or log.

Administrator/health reference only: the reverse proxy's upstream base is
`https://ttxlbrejhfgiqqdgmfpp.supabase.co/functions/v1/api/api/v1`. Operators
may use that raw origin for protected deployment checks and health diagnosis. Do
not put it in the GPT editor, OpenAPI schema, Store listing, screenshots, or
user-facing connection instructions; all ChatGPT traffic must use
`https://www.molip.app/api/v1`.

After every Vercel deployment, run only the three credential-free safe
production probes below before opening GPT Preview. Keep response drops,
malformed success bodies, forced 5xx responses, and transactional fault
injection in the isolated local/staging evaluation environment defined by
`EVALUATION.md`; never induce them against production. A malformed authorization
request must return an OAuth/API error rather than HTML, a malformed
form-encoded token request must return an OAuth JSON error, and an Action
request without a bearer token must return the documented 401 JSON error.
Any `200 text/html`, `index.html`, or generic Molip app shell response means
the SPA fallback captured the API path; stop publication and fix the rewrite
order or deployment.

Before configuring the GPT, verify that production implements all of the
following:

- The authorization endpoint accepts only `response_type=code`, the registered
  confidential `client_id`, its exact HTTPS `redirect_uri`, nonempty `state`, and
  the exact `roadmap.write` scope.
- An authorization request expires after ten minutes. Approval requires a
  Google-only Molip web session, current legal consent, and an explicit approve
  click on the Molip consent page. Denial returns an OAuth denial instead of a
  code.
- Authorization codes are single-use and expire within five minutes. Only the
  SHA-256 hash of each code is stored.
- The token endpoint accepts `application/x-www-form-urlencoded` authorization
  code and refresh-token grants. It authenticates the confidential client with
  either HTTP Basic (`client_secret_basic`) or body credentials
  (`client_secret_post`), but never accepts duplicate credential mechanisms.
- The only scope is `roadmap.write`. Access tokens last one hour, refresh tokens
  rotate on use, and the underlying grant expires after 30 days unless revoked
  sooner.
- Access and refresh tokens are high-entropy opaque values. Only SHA-256 token
  hashes are stored. The Action resolves the Molip user internally from the token;
  it never accepts a user ID, email, owner ID, or organization ID in the body.
- A Supabase session JWT, Google token, token issued to another client, expired
  token, revoked grant, or disabled client cannot call the Action.
- The private `oauth_action_endpoint_clients` audience binding must contain the
  exact live client ID entered in the GPT editor for endpoint
  `gpt.roadmaps.create`. Migration discovery binds the legacy display name only
  when exactly one enabled client has that exact name; zero candidates stay
  unbound and duplicate candidates abort migration. The import RPC accepts only
  a token issued to that client; a token issued to any other enabled client fails
  closed.
- `request_id` is 8–200 visible ASCII characters and is the idempotency key. For
  24 hours after the first call, the same ID and same normalized body return the
  original 201 result; the same ID with a different body returns 409. After that
  window, the GPT must not retry an uncertain save until the user checks Molip and
  explicitly begins a new save flow.
- The request creates the project, every stage, and every task in one transaction.
  Any failure rolls back all rows. The API enforces the schema limits and returns
  only the documented project receipt and created counts.
- RLS, authorization/token rate limits, import rate limits, and redacted logs are
  active. Raw secrets, codes, tokens, Authorization headers, and roadmap text do
  not appear in database audit rows or application logs.

Do not enable or configure the Supabase Auth OAuth Server for this GPT. In
particular, never use `/auth/v1/oauth/authorize` or `/auth/v1/oauth/token` in the
GPT editor: those endpoints can issue ordinary Supabase session tokens and are not
the Molip Action broker. Do not configure the editor with the raw Supabase Edge
origin either; the editor must use the verified Molip-domain proxy URLs above.

## 2. Obtain the exact GPT callback URI

OpenAI's GPT editor displays a callback URI after the OAuth Action is saved. The
registered redirect must be the exact value displayed by the editor; do not use a
wildcard, origin-only redirect, guessed GPT ID, or a similar-looking callback.

1. Create the GPT, paste the listing and instructions, and import
   `openapi.json` under **Actions**.
2. Select **OAuth**. If the editor requires credentials before it reveals the
   callback URI, enter clearly temporary non-secret placeholders only long enough
   to save the draft. Do not test authorization with placeholders.
3. Copy the complete callback URI shown by the editor, including its scheme, host,
   path, and any fixed query component.
4. Re-copy the displayed callback after any OAuth configuration change. If it
   changes, register a replacement Molip client for the new exact URI and disable
   the obsolete client.

## 3. Register the confidential broker client

Run the service-role-only registration function from the Supabase SQL editor or an
equally protected administrative session. Replace the callback placeholder with
the exact URI copied from the GPT editor:

```sql
select public.api_oauth_register_action_client(
  client_name => 'Molip Roadmap GPT',
  redirect_uri => '<exact-callback-uri-from-gpt-editor>',
  client_uri => 'https://www.molip.app',
  logo_uri => null
);
```

The function returns a newly generated `client_id` and `client_secret`. Copy both
directly to a secret manager and then to the GPT editor. The raw secret is returned
only for this registration response; Molip persists only its hash. Never insert a
chosen raw secret into the table and never place either credential in the schema,
instructions, knowledge files, repository, screenshots, or logs.

Bind the returned client ID to endpoint `gpt.roadmaps.create` in the private
`oauth_action_endpoint_clients` table. On an existing production installation,
the migration auto-binds the exact `Molip Roadmap GPT` display name only if it
has one enabled candidate; it leaves no match unbound and aborts on duplicates.
Verify that row explicitly. For a client rotation, update this binding in the
same maintenance window after updating the GPT editor, then disable the old
client. Never expose this private table through the public API.

If the callback changes or the secret must rotate, register a new client, update
the private GPT configuration, complete a fresh connection test, and then disable
the old row. Disabling a client is the emergency stop for its authorization,
refresh, and save flows.

## 4. Configure the GPT OAuth Action

Enter these values in the GPT editor:

- Builder profile: verify and display the apex domain `molip.app`. OpenAI
  verifies a domain through a DNS TXT record, and `www.molip.app` is a CNAME to
  the hosting provider and therefore cannot carry one, so the
  `openai-domain-verification` TXT record lives on `molip.app`. Verifying
  `www.molip.app` in the builder profile will fail; that hostname stays the
  Action and OAuth origin only. The public legal and support pages must
  separately name `이동현` as the legal operator, while OAuth consent displays
  the registered client name `Molip Roadmap GPT`. Do not imply a separate
  incorporated entity.
- Profile image: upload the existing 1024×1024 RGBA asset at
  `plugins/molip-roadmap/assets/icon.png`; do not use a screenshot or an image
  that implies background sync, reminders, or existing-project updates.
- Client ID: the value returned by `api_oauth_register_action_client`.
- Client Secret: the one-time raw secret stored in the secret manager.
- Authorization URL:
  `https://www.molip.app/api/v1/oauth/authorize`
- Token URL:
  `https://www.molip.app/api/v1/oauth/token`
- Scope: exactly `roadmap.write` and no additional identity scopes.
- Token exchange: **Default (POST)** may be used because the broker supports
  `client_secret_post`; HTTP Basic is also supported. Verify the actual method in
  Preview rather than changing the broker to accept an unauthenticated client.
- Privacy policy: `https://www.molip.app/privacy`.

Confirm that only `saveMolipRoadmap` is exposed and that the operation remains
consequential. The platform confirmation supplements, and does not replace, the
explicit post-preview confirmation required by `GPT_INSTRUCTIONS.md`.
Do not enable Apps on this GPT; OpenAI currently allows a GPT to use Apps or
Actions, but not both. Use an Action-compatible model in Preview rather than Pro
mode, where custom Actions are not available.

### Optional S256 PKCE behavior

The broker supports the confidential authorization-code flow whether or not the
GPT client adds PKCE. If `code_challenge` is present, `code_challenge_method=S256`
must accompany it and the token exchange must contain a matching RFC 7636
`code_verifier`. Missing halves, `plain`, malformed values, and mismatches fail
closed. If ChatGPT omits PKCE, token exchange still requires the registered client
secret and the exact callback URI; never make the client public or remove client
authentication to compensate.

## 5. Preview integration release gate

Before link sharing or Store publication, capture redacted evidence of one complete
Preview flow:

1. The authorization request begins at
   `https://www.molip.app/api/v1/oauth/authorize` and reaches the Molip consent page
   with the registered client, exact callback, preserved `state`, and exact
   `roadmap.write` scope.
2. The consent page shows `Molip Roadmap GPT`, the signed-in Molip account, the
   roadmap-create permission, and working approve and deny choices.
3. Approval redirects only to the registered callback with a one-time code and the
   original state. A replayed or expired code fails.
4. The token request authenticates the confidential client. If ChatGPT sent PKCE,
   the request uses S256 and the matching verifier; if it did not, the broker still
   rejects a wrong secret or redirect URI.
5. The returned access token is opaque and works only for `roadmap.write` through
   `saveMolipRoadmap` at `https://www.molip.app/api/v1/gpt/roadmaps`. A Molip web
   JWT and a fabricated or revoked opaque token are rejected.
6. Access-token expiry triggers a refresh-token exchange, rotates the refresh
   token, and leaves the consumed refresh token unusable.

Do not publish on a partial pass. Fix and retest authorization, callback,
credential, refresh, denial, and revocation failures before continuing.

## 6. Legal and data-flow release gate

Before public or link sharing, verify the deployed legal pages cover:

- structured fields sent only after confirmation: request ID, project name/color,
  stages, tasks, estimates, priorities, and user-chosen dates, including any
  free-text names, descriptions, and notes shown in the preview;
- the Molip broker's authorization code and opaque access/refresh-token handling;
- account connection, atomic save, security, abuse prevention, and idempotent
  retry purposes;
- Supabase, Vercel, Google, and OpenAI roles and applicable terms;
- retention for saved content, grants/token hashes, idempotency records, security
  logs, revocation, project/account deletion, and legal exceptions;
- how a user disconnects the GPT and deletes imported projects or the account;
- that only the structured confirmed payload—not the entire ChatGPT conversation
  or hidden reasoning—is sent to Molip; and
- operator `이동현`, support contact, effective date, and version.

Recheck that `/privacy`, `/terms`, and `/support` return HTTP 200 without login,
render their complete text without JavaScript, and contain no draft markers or
contradictory functionality claims.

## 7. Rollout

1. Run every case in the exact environment specified by `EVALUATION.md`. Use a
   disposable account only for Preview/production cases that require an account;
   keep response drops, forced errors, malformed success bodies, and transaction
   fault injection in an isolated production-equivalent environment.
2. Inspect Edge, database, hosting, and auth logs for secrets, tokens, codes, or
   roadmap text; fix any leak.
3. Verify atomic rollback and the same-ID/same-body 24-hour replay path.
4. Revoke the test grant and verify that both its access and refresh tokens stop
   working.
5. Start with private Preview, then link-only sharing, then GPT Store publication
   only after the legal, OAuth, rate-limit, monitoring, and recovery gates pass.

## Official OpenAI references

- GPT Actions getting started:
  https://developers.openai.com/api/docs/actions/getting-started
- GPT Actions authentication configuration:
  https://help.openai.com/en/articles/9442513
- Sharing and publishing GPTs:
  https://help.openai.com/en/articles/8798878-building-and-publishing-a-gpt
- Domain verification:
  https://help.openai.com/en/articles/8871611-domain-verification
