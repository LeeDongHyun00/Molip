# GPT Store listing

## Name

Molip Roadmap

## Builder

Public builder display: `molip.app` through the verified `www.molip.app` website.

Legal operator and support contact: `이동현`.

OAuth consent client name: `Molip Roadmap GPT`.

Keep this mapping explicit everywhere. `molip.app` is the public product website,
`이동현` is the named legal operator, and `Molip Roadmap GPT` is the OAuth client.
Do not imply that `Molip` or `molip.app` is a separate incorporated legal entity.

## Description

목표와 쓸 수 있는 시간을 알려주세요. 무리 없는 주차별 계획과 오늘 할 일로 나누고, 확인한 계획은 Molip에 저장할 수 있어요.

## Recommended model and capabilities

- Recommended model: `GPT-5.6 Sol (gpt-5-6)` in the GPT editor.
- Enable Code Interpreter & Data Analysis for integer-minute capacity checks.
- Keep web search and image generation off; retain the existing OAuth Action.

## Category

Productivity

## Conversation starters

1. 퇴근 후 주 6시간으로 사이드 프로젝트를 완성하고 싶어.
2. 8주 안에 포트폴리오를 만들고 싶어. 오늘 무엇부터 할까?
3. 계획이 2주 밀렸어. 남은 일을 알려줄 테니 다시 정리해줘.
4. 목표와 마감일을 줄게. 실행 계획을 만들고 확인 후 Molip에 저장해줘.

Conversation starters may mention saving, but they never count as the post-preview
confirmation required by `GPT_INSTRUCTIONS.md`.

## Accurate capability statement

Molip Roadmap applies a capacity-first method to goals, projects, learning plans,
launches, and user-described delayed plans. It reserves 15–20% of stated capacity,
creates dependency-ordered milestones with entry and exit criteria, and turns
them into prioritized, time-estimated tasks, next actions, and risks. After showing
the complete plan and receiving explicit confirmation, its OAuth Action can
atomically create one new project with those stages and tasks in the user's own
Molip account. It cannot read or update existing Molip projects, create calendar
events or reminders, monitor progress, or save in the background or without
confirmation.

## Public URLs

- Website: https://www.molip.app
- Privacy policy: https://www.molip.app/privacy
- Terms of service: https://www.molip.app/terms
- Support: https://www.molip.app/support

## Data-handling summary for review

The Action sends Molip only the structured project, stage, and task fields shown in
the user's confirmed preview, plus a random request ID used for safe retries. Those
fields can contain the free-text names, descriptions, and notes visible in the
preview. Content from chat is included only when it appears in one of those shown
fields; the Action does not send the full conversation, hidden reasoning, ChatGPT
credentials, or unrelated account data. The user authenticates through Molip's
first-party OAuth broker, which gives ChatGPT an opaque token limited to
`roadmap.write`; no Supabase web-session or Google token is shared with ChatGPT.
Molip stores the confirmed roadmap in the user's account and processes limited
OAuth, security, and idempotency records as described by its privacy policy.
ChatGPT processing remains governed by OpenAI's applicable terms, privacy policy,
user settings, and data controls.

## Builder checklist

- [ ] The public Builder displays the verified website `molip.app`; the legal and
      support pages name `이동현` as operator; OAuth consent names
      `Molip Roadmap GPT`; and no page implies a nonexistent corporate entity.
- [ ] Builder profile domain is verified as `www.molip.app` in the same OpenAI
      organization that owns this GPT.
- [ ] Profile image is the existing 1024×1024 RGBA asset at
      `plugins/molip-roadmap/assets/icon.png`.
- [ ] Name, description, profile image, and category do not imply unsupported
      reminders, calendar integration, monitoring, or updates to existing projects.
- [ ] `GPT_INSTRUCTIONS.md` is pasted without removing the confirmation and
      result-verification rules.
- [ ] `openapi.json` imports without warnings and exposes only
      `saveMolipRoadmap`.
- [ ] Apps are not enabled; this GPT uses its single Action instead, and Preview
      uses a model that supports Actions rather than Pro mode.
- [ ] OAuth uses the registered confidential broker client, the exact
      verified-domain authorization/token URLs under
      `https://www.molip.app/api/v1`, the exact editor callback, only the
      `roadmap.write` scope, and a tested token exchange method from `SETUP.md`.
- [ ] The OpenAPI server, authorization URL, and token URL all use
      `www.molip.app`; no raw Supabase origin is configured in the GPT editor.
- [ ] Each public API URL reaches the Edge API through Vercel and never returns the
      SPA `index.html` fallback or a `text/html` success response.
- [ ] The Action remains marked consequential and ChatGPT displays its own
      confirmation prompt.
- [ ] Privacy URL is public, returns HTTP 200 without login, and explicitly covers
      the OAuth-connected GPT Action, data fields, purpose, recipients/processors,
      retention, deletion, and user rights.
- [ ] Terms URL is public, returns HTTP 200 without login, and describes direct
      save accurately.
- [ ] Support URL is public, returns HTTP 200 without login, names the operator,
      and provides a working support contact.
- [ ] The previous skills-only statements saying Molip receives no plugin input
      and never saves tasks have been revised or clearly separated from this GPT
      Action. There is no contradictory public copy.
- [ ] A Preview request that says "미리보기만, 저장하지 마" produces a plan,
      does not ask a save question, does not label items as destined for storage,
      makes no Action call, and explicitly says the plan was not saved.
- [ ] OAuth consent names `Molip Roadmap GPT`, shows requested access, and offers
      both approve and deny paths.
- [ ] Every test in `EVALUATION.md` passes in its designated environment: GPT
      Preview and safe production probes for ordinary behavior, and isolated
      local/staging fault injection for controlled failures.
- [ ] A fresh test account can authorize, save, view the new project in Molip,
      revoke access, and reconnect.
- [ ] No test credential, client secret, bearer token, service-role key, or private
      Supabase value appears in the schema, instructions, listing, screenshots, or
      knowledge files.

## Reviewer notes

- Authentication: Molip's confidential OAuth broker, user-specific, with opaque
  access/refresh tokens limited to `roadmap.write`.
- Public Action domain: verified `https://www.molip.app/api/v1`; Vercel forwards
  requests server-side to Molip's Supabase Edge implementation.
- Write behavior: creates one new project and nested stages/tasks atomically.
- User control: complete preview, explicit conversational confirmation, and the
  platform's consequential-action confirmation are required before the write.
- Existing data: never updated or deleted by this Action.
- Existing-data access: the Action cannot list or read existing Molip projects or
  tasks; delayed-plan input must be supplied by the user in chat.
- Automatic-saving boundary: there is no background sync. One confirmed Action
  call creates one new project.
- Differentiation: the GPT combines a 15–20% capacity reserve, dependency-ordered
  milestone gates, an exact reviewable storage preview, and a confirmed atomic
  Molip import with duplicate-safe retry behavior.
- Idempotency: for 24 hours after the first call, a UUID request ID prevents
  duplicate projects on safe retries; the retained response contains only the
  project receipt and counts rather than copied stage/task IDs or task text.
- Demo account: provide one only if the review portal explicitly requests it; never
  place credentials in public GPT instructions or knowledge files.
