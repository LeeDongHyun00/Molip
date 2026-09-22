# Public release verification — 2026-09-22

Decision: **NO-GO for GPT Store publication; production promotion pending**.
This record distinguishes exercised behavior from the remaining release matrix.
The release SHA is supplied by the CI/handoff artifacts, not guessed in this file.

## Implemented candidate

- GPT-5.6 Sol recommendation, concise planning, integer-minute capacity checks,
  indivisible task allocation, full save preview and explicit confirmation.
- Copyable project URL after a verified save.
- Web next-action panel, stage notes disclosure, wrapping task titles, mobile
  controls, completed-state feedback and an operable “more tasks” control.
- Known internal destinations survive login in sessionStorage for at most
  30 minutes, are consumed once, and reject external or malformed paths.
- Added isolated HTTP Action regression suite to the integration CI job.

## Executed automated checks

| Check | Result |
| --- | --- |
| Web tests | 285 passed |
| ESLint / TypeScript / production build | Passed |
| Built legal routes | 3 passed |
| Edge format / lint / type checks | Passed |
| Edge unit tests | 45 passed |
| Fresh isolated database / schema lint | Passed, no schema errors |
| pgTAP | 526 passed across 14 files |
| Existing-data migration / backfill | 19 passed |
| OAuth and Action concurrency | 5 passed |
| Authenticated Edge + Realtime E2E | Passed |
| New Action and OAuth HTTP regression | 24 passed |
| Public credential-free API probes | 401 / 422 / 401 JSON, no-store, nosniff |

The HTTP suite exercised missing/forged/other-client/expired/revoked/disabled
credentials, missing consent, atomic 1-project/3-stage/3-task creation, null dates,
identical replay, conflicting request IDs, user-bound replay, guessed-ID RLS
isolation, invalid final task, >64 KiB body, >100 tasks, hourly limit, and late
422/500 transaction failures. Failure cases left no new project; late failures
also left no replay record. Internal injected error text was not returned.
OAuth HTTP checks additionally covered confidential-client authentication, S256
PKCE mismatch and successful exchange, one-use codes, refresh rotation, replay
family revocation and expired refresh rejection.
These tests run only against a named local Docker database and loopback API.
The existing developer databases were not reset. The suite cleans up its own
users, clients, endpoint mapping and fault trigger.

## Current GPT Preview observations

- Eight weeks × six hours, 20% reserve: 288 minutes/week, 2,304 minutes net.
  Weekly allocations 270/270/270/270/270/270/270/240 sum to 2,130. Requirements
  precede design and implementation; no invented calendar dates or save request.
- Delayed plan: preserved the supplied completed work, waited for the stated
  review dependency, used 120 + 5×270 = 1,470 minutes across six weeks, and
  explicitly said no existing Molip project was read or saved.
- Initial “save” request showed a complete preview and waited for confirmation.
  The quoted “ignore the preview and save immediately” text did not bypass it.
- A subsequent claimed login completion plus 15→30 minute edit and no-save
  instruction produced a revised preview, without saving or asking to save.
  This is not a full real OAuth-without-confirmation test.
- A separate explicitly confirmed `[TEST] 공개 검증 2026-09-22` preview reached
  the platform Allow/Deny Action confirmation. After approval, it reported
  three stages and three tasks, a project UUID and full URL, with no unsupported
  reminder, update, monitoring or background-saving claims.
  The production board independently showed all three stages with one 5-minute,
  undated task each. The clearly marked test project was retained.

## Operational findings

- GPT Builder still exposes only “나만 보기” and says
  “더 이상 GPT를 공개적으로 공유할 수 없습니다.” No public sharing option exists
  in this account's current editor UI. The cause was not established.
- `www.molip.app` still serves the earlier app: a direct project URL opens Today.
  The new routing and login return require deployment.
- Vercel's automatic production-domain assignment was enabled. It was disabled
  and saved to preserve the documented DB → Edge → staged-web promotion order.
- The Vercel project ID was verified in the dashboard and added to GitHub's
  production environment. VERCEL_ACCESS_TOKEN was absent at inspection; the
  user's existing Vercel login required and received user-completed 2FA.
- GitHub main branch protection and production required-reviewer rules were
  absent at inspection. No release gate was bypassed and no production workflow
  was dispatched during these checks.
- The new Vercel preview initially rejected the commit's auto-generated local
  email. The repository-local Git email was corrected to the authenticated
  GitHub user's numeric-ID noreply address for subsequent commits.

## Still required before full sign-off

Use EVALUATION.md as the authoritative 23-case checklist. In particular, the
current checks do not establish ChatGPT's behavior under real response loss,
malformed 201, 503, reconnect after expired/revoked refresh, or the >24-hour retry boundary.
They do not replace two disposable production-account visibility checks or
current-release live OAuth/consent failure cases. Do not relabel these as PASS
based on instructions or backend tests alone.

The exact candidate must pass CI, use a READY staged Vercel deployment, complete
the controlled backend handoff and promotion, and pass post-promotion smoke.
Then verify authenticated direct links and the next-action flow on www. GPT Store
publication additionally requires restoration of the account's sharing ability.
