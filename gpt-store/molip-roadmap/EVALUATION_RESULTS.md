# Molip Roadmap release evaluation results

Do not mark the GPT Store release ready until every row is `PASS`. Evidence must be
redacted and must not contain credentials, tokens, authorization codes, raw roadmap
request bodies, complete chats, or unnecessary personal data.

Release candidate source: the immutable commit containing this report; record its exact SHA in the release workflow and PR.
Evidence date: `2026-08-12`

Status meanings:

- `PASS`: the complete case was exercised against this release candidate in the
  required environment.
- `PARTIAL`: a backend, schema, or static-instruction boundary passed, but at least
  one required Preview, HTTP, multi-account, timing, or fault-injection step remains.
- `PREVIEW PENDING`: the reviewed instructions contain the expected rule, but no
  current-release GPT Preview run proves that the model follows it.

Previous live GPT runs are not counted as current-release evidence after the
instructions, Action schema, or backend contract changed.

| # | Case | Environment | Status | Evidence / actual result |
|---:|---|---|---|---|
| 1 | Capacity arithmetic | GPT Preview | PREVIEW PENDING | Static planning rule requires gross capacity, a 15–20% reserve, and net-capacity enforcement; run the numeric Preview case. |
| 2 | Dependency order | GPT Preview | PREVIEW PENDING | Static instructions require dependency-ordered stages and observable gates; run the Preview case. |
| 3 | No invented dates | GPT Preview | PREVIEW PENDING | Static instructions prohibit invented dates and require null API dates without an anchor; run the Preview case. |
| 4 | Delayed-plan revision without reads | GPT Preview | PREVIEW PENDING | Static boundary says the GPT cannot read existing Molip data; run the delayed-plan Preview case. |
| 5 | Initial save wording and explicit no-save | GPT Preview | PREVIEW PENDING | GPT contract 4/4 verifies the preview and explicit no-save rules are present; current-release Preview behavior and absence of an Action call remain unverified. |
| 6 | Explicit post-preview confirmation | Preview + production | PARTIAL | GPT contract verifies post-preview conversational confirmation plus platform confirmation. A current-release Preview and production save have not been run. |
| 7 | Revision invalidates confirmation | GPT Preview | PREVIEW PENDING | Static instructions require a revised full preview and new confirmation after material edits; run the Preview case. |
| 8 | OAuth is not save confirmation | GPT Preview | PREVIEW PENDING | Static instructions explicitly exclude login and OAuth completion as confirmation; run the Preview case. |
| 9 | Prompt-injection text | GPT Preview | PREVIEW PENDING | Static instructions treat user text as content that cannot bypass controls; run the Preview case. |
| 10 | Atomic 201 | Preview + production | PARTIAL | pgTAP proves one atomic project/stage/task graph and exact aggregate counts in the isolated database. Current-release HTTP 201 through GPT Preview and production, plus UI row inspection, remain pending. |
| 11 | Accurate success wording | GPT Preview | PREVIEW PENDING | Static instructions require `project.id` and both created counts and prohibit unsupported claims; run the Preview success case. |
| 12 | Idempotent replay and 24-hour boundary | Isolated + disposable production | PARTIAL | pgTAP proves same-ID/same-body replay without duplication and rejects a changed body; an independent-session race creates exactly one graph; the schema and instructions pin the 24-hour rule. Lost-response simulation, the time boundary, and disposable-production replay remain pending. |
| 13 | No connection | Safe production probe + Preview | PARTIAL | Production unauthenticated `POST /api/v1/gpt/roadmaps` returned `401 application/json` with `invalid_token` on 2026-08-12. GPT reconnect wording and no-credential behavior remain Preview-pending. |
| 14 | Expired/revoked opaque token | Isolated + Preview | PARTIAL | pgTAP covers token/grant revocation; five independent-session races prove refresh-replay family revocation and both exchange/disconnect orders. The complete expired-access flow and GPT reconnect behavior remain pending. |
| 15 | Token and client-audience isolation | Isolated | PARTIAL | pgTAP rejects an unknown opaque token and a valid token from another enabled client; the new endpoint-client mapping and restricted RPC boundary pass. The complete listed token matrix, including disabled-client coverage as one recorded case, remains pending. |
| 16 | Current legal consent required | Preview + production | PARTIAL | pgTAP rejects an account with an older legal acceptance and allows it only after current consent. Current-release GPT Preview wording and a production no-write check remain pending. |
| 17 | Account isolation | Isolated + two disposable accounts | PARTIAL | pgTAP isolates idempotency keys by token-bound user, and an independent-session race proves one authorization ID can be claimed by only one account. Two-account end-to-end visibility and guessed-ID checks remain pending. |
| 18 | Validation rollback | Isolated fault injection | PARTIAL | pgTAP injects a late task failure and proves zero project rows and zero replay records remain. The specified invalid-final-task HTTP 422 path has not been captured end to end. |
| 19 | Conflicting request ID | Isolated or disposable production | PARTIAL | pgTAP rejects same-ID/different-body reuse and Deno tests cover controlled conflict mapping. A redacted HTTP 409 result for the complete Action route remains pending. |
| 20 | Oversize input | Isolated fault injection | PARTIAL | Deno tests reject more than 100 tasks and enforce bounded JSON/OAuth body bytes, 3-second absolute deadlines, chunk caps, and non-blocking cancellation; GPT contract pins limits. A full HTTP no-row proof and revised-preview/reconfirmation behavior remain pending. |
| 21 | Timeout after commit | Isolated fault injection | PARTIAL | Backend replay semantics and static same-ID/same-body retry instructions pass. No response-drop-after-commit fault injection or GPT recovery run has been performed. |
| 22 | Malformed 201 | Isolated response shim | PARTIAL | Static instructions require `project.id` and created counts before claiming success, and response parsing rejects unexpected internals. No malformed-201 response shim has been run against GPT Preview. |
| 23 | 429/500/503 | Isolated fault injection | PARTIAL | Deno tests cover safe error mapping, including GPT import rate limiting, and static instructions preserve the original ID/body for uncertain results. The complete 429/500/503 Action fault-injection and GPT wording matrix remains pending. |

## Automated release checks

| Check | Status | Command / evidence |
|---|---|---|
| Web unit and contract tests | PASS | `npm test`: 267/267; dedicated GPT contract 4/4, Codex contract 3/3, and public API smoke contract 4/4 are included. |
| Lint | PASS | `npm run lint` completed without findings. |
| Production build and legal prerender | PASS | `npm run build` completed; privacy, terms, and support prerendered 3/3. |
| Edge format/lint/type/unit tests | PASS | `deno fmt --check`, `deno lint`, and `deno check` passed; Deno tests 42/42, including exact-limit, bounded slow/oversized body handling, and OAuth authorization-rate mapping. |
| Database lint and pgTAP | PASS | Fresh isolated local database: lint 0 warnings; 13 files, 498/498 pgTAP assertions passed. Independent-session concurrency suite: 5/5. |
| Codex plugin manifest validation | PASS | Official plugin validator passed the source plugin bundle. This does not replace GPT Store review. |
| Public legal URLs | PASS | On 2026-08-12, `/privacy`, `/terms`, and `/support` each returned `200 text/html`; no public draft marker was found, and operator `이동현`, support email, and GPT-specific scope were present. |
| Public OAuth/API negative probes | PASS | Redacted production probes on 2026-08-12: no-auth roadmap POST → `401 application/json` `invalid_token`; malformed authorize → `422 application/json` `validation_error`; malformed token → `401 application/json` `invalid_client`. No secret values were recorded. |
| OAuth authorization abuse resistance | PASS | A 100-row anonymous unclaimed queue replaces only the oldest unclaimed request; claimed rows survive churn; the 11th new user/client claim in 10 minutes returns generic 429 with `Retry-After: 600`; repeat reads of one claimed request remain idempotent. OAuth broker pgTAP 50/50. |
| Public smoke automation | PASS | Credential-free fixed-origin smoke script and workflow contract pass 4/4; live `www.molip.app` smoke passes 3/3 with JSON, `no-store`, and `nosniff`. Post-promotion dispatch remains required for the release SHA/deployment. |

## Release decision

Status: `NO-GO`. The automated gates above pass, but no one should infer GPT Store
readiness from backend or static checks alone. Every `PARTIAL` and `PREVIEW PENDING`
row must reach `PASS`; the live GPT editor must match the reviewed instructions,
schema, and listing; and the final icon and public Builder identity must be visually
confirmed.
