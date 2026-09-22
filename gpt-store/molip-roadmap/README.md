# Molip Roadmap GPT Store bundle

This directory contains the paste-ready GPT configuration for the OAuth-connected
Molip Roadmap GPT. The Action creates one new Molip project and its roadmap stages
and tasks in a single, idempotent, all-or-nothing request. It cannot read or modify
existing Molip projects and does not run as a background sync.

This is the only bundle to use in the ChatGPT GPT editor and GPT Store review. The
separate `plugin-submission/molip-roadmap` directory describes a Codex skills-only
plugin with no account connection or storage; never mix that listing, screenshots,
or data-handling statement into this OAuth-connected GPT submission.

The connection uses Molip's first-party confidential OAuth broker. ChatGPT receives
only an opaque token scoped to `roadmap.write`; it never receives a Supabase web
session, Google token, or service-role credential.

Every URL configured in the GPT editor is on the verified Molip domain:
`https://www.molip.app/api/v1`. Vercel reverse-proxies those requests to Molip's
Supabase Edge Function; the raw Supabase origin is an operator-only implementation
detail and is not part of the GPT's public configuration.

## Files

- `openapi.json` — OpenAPI 3.1 schema for the production GPT Action.
- `GPT_INSTRUCTIONS.md` — instructions to paste into the GPT editor.
- `STORE_LISTING.md` — public listing copy, conversation starters, and publication checklist.
- `SETUP.md` — OAuth, backend, GPT editor, privacy, and rollout setup.
- `EVALUATION.md` — required Preview and failure-path tests.

## Safety contract

The GPT must show a complete preview and obtain a new, explicit confirmation from
the user before calling `saveMolipRoadmap`. The operation is marked consequential.
The GPT may report success only after the Action returns the documented 201 result
with a project ID and server-authored `created.stages`/`created.tasks` counts. A
timeout, malformed response, or error is never treated as a successful save.

## Public URLs

- Product: https://www.molip.app
- Privacy: https://www.molip.app/privacy
- Terms: https://www.molip.app/terms
- Support: https://www.molip.app/support

Do not publish until every go/no-go item in `SETUP.md` and `STORE_LISTING.md` is
complete. In particular, the deployed privacy and terms language must describe the
OAuth Action, the exact editor callback must be registered, and the complete
broker authorization, token, refresh, revocation, and save flow must pass in
Preview.
