# Molip planning-to-action UX — 2026-09-16

## Goal

Make the path from a realistic plan to the first action clear and low effort.
The quality target is restrained hierarchy, progressive disclosure, honest
feedback, usable mobile controls, and continuity between GPT and Molip.
This is an implementation acceptance record, not an assertion of Apple-equivalent
quality or GPT Store approval.

## Implemented

- GPT recommended model: GPT-5.6 Sol (`gpt-5-6`). Code Interpreter enabled.
- Planning replies use a feasibility statement, one weekly table, three next
  actions, and no storage colors or exhaustive task catalog by default.
- Instructions require a single integer-minute task ledger, matching task/stage/
  week/project sums, and a 15–20% reserve in every week. Tasks are indivisible
  unless the user says otherwise; unused capacity is acceptable.
- Saving retains the complete preview, explicit confirmation, consequential
  Action, idempotency, and server-receipt verification boundaries.
- A successful save links to `/roadmap/{project.id}` and includes a copyable full
  URL because the live ChatGPT renderer disabled the link in the save test.
- The web roadmap shows the next unfinished, persisted task in the current stage,
  its estimate, details, and the existing focus action. Completed tasks and
  optimistic creates are excluded; an empty early stage does not skip ahead.
- Stage notes and completion criteria are disclosed on demand in the default path
  view. Completed roadmaps have an explicit completion message.
- Today's “see more tasks” is an operable navigation button.
- New controls use 44px minimum targets, semantic buttons/details, a named progress
  indicator, responsive stacking, and translations for the existing four locales.
- Anonymous workspace links open login directly. A validated, tab-local return
  path survives the OAuth round trip, expires after 30 minutes, and is consumed
  once. External URLs, malformed paths, and stale records are rejected.
- Task titles wrap instead of truncating; notes stay above task cards within the
  selected stage. Mobile action buttons stack when text is enlarged.

## Verification

- Web test suite: 285/285 passed, including next-action and login-return cases.
- ESLint, TypeScript and production build passed; built-output tests: 3/3 passed.
- GPT editor preview, GPT-5.6, synthetic portfolio case: eight weekly estimates
  summed to 1,845 minutes, each at or below the 288-minute weekly net limit.
- Detail expansion: week 1 = 45+45+60+30 = 180 minutes; week 7 =
  60+60+45+45+60 = 270 minutes, matching the original weekly summary.
- Overload case: 410 minutes of tasks versus 288 net minutes. The response
  acknowledged overflow and preserved the 72-minute reserve. It proposed a
  partial task with an indivisible alternative; the final instructions were
  tightened to default to indivisible tasks after this observation.
- These preview cases did not invoke the save Action or create Molip records.
- GPT editor displayed “GPT 업데이트됨”; the saved GPT's chat banner confirmed
  GPT-5.6 Sol as both recommended and current model.
- Final saved-GPT regression: 360 minutes available, 72 reserved, 288 net;
  indivisible A/B/C/D = 120/120/90/80. It scheduled A+B = 240, left 48 spare,
  deferred C+D = 170, and did not save. No arbitrary partial task was introduced.
- Browser QA used the actual RoadmapView with an isolated in-memory fixture in
  `tests/browser/roadmap.html`. Desktop and 390px layouts, detail disclosure,
  keyboard Tab/Enter focus action, next-task advance after completion, and final
  100% completion state passed. These checks exercised callbacks, not a live timer.
- At 320px with root text enlarged to 200%, document scrollWidth equals 320px and
  the new action controls remain operable. The table retains its intentional
  internal horizontal scroll. These are browser viewport checks, not physical
  device or screen-reader certification.
- A local unauthenticated project URL visibly opened the login screen and kept
  the project path. Post-login restoration is covered by the helper tests; the
  local login flow was not completed through legal consent.
- Live GPT save: `[TEST] UX 검증 2026-09-16`, one stage `연결 확인`, one task
  `저장된 로드맵 화면 열기`, 5 minutes, no dates. The GPT reported creation and the
  authenticated production web UI independently showed exactly that stage/task.
  The test project was retained; existing projects were not edited.
- Production direct-link check found the current www build still opens Today
  for `/roadmap/{id}`. Source routing and the login-return improvement are local;
  this operational gap needs the controlled web release before end-to-end
  direct navigation can be signed off.

## Boundaries

This work does not replace the release matrix in EVALUATION_RESULTS.md. The live
save happy path passed; revocation, retries, and a complete release sign-off
remain separate. Web changes are local, not deployed to www.molip.app. Production
uses the controlled Vercel/Supabase workflow in docs/DEPLOYMENT.md, not the
alternate Sites host. GPT public sharing was restricted to “Only me” in the
editor; that restriction is not resolved by these changes.
