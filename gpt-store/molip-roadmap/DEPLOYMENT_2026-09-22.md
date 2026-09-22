# Production deployment — 2026-09-22

## Authorization and release candidate

The owner explicitly approved replacing the unavailable GitHub environment
required-reviewer feature with approval in this conversation and owner-only
manual workflow dispatch. This is the approved exception for this release, not
an assertion that GitHub environment reviewer protection is enabled.

- PR #19 merged after all required checks passed.
- Main source: `cb7543452b1bbcff4888eacb7cc3d0d55c0d8fd4`.
- Vercel: `dpl_5Zr6oMBUSZS5JcHDkGQYK4um5Vg9`, READY, Production/Staged.
- Dashboard source link matches the full main commit.
- Automatic custom production domain assignment is Disabled; assignment was
  Skipped for this build.
- Supabase GitHub integration had Deploy to production enabled. It was disabled
  before merging, and the dashboard now offers Choose GitHub repository.
- Supabase dashboard reports Tokyo (`ap-northeast-1`), not the Singapore region
  assumed in the older checklist. No project or region migration was attempted.
- GitHub `production` contains VERCEL_ACCESS_TOKEN and VERCEL_PROJECT_ID.
  Token validity is established by the controlled workflow's API check, not by
  presence in the secret list.
- Main protection requires all four quality jobs plus Vercel, with up-to-date
  branches, administrator enforcement, and no force pushes or branch deletion.
- Production environment permits only the `main` branch.

## Execution

Backend handoff run: https://github.com/LeeDongHyun00/Molip/actions/runs/35680079774

This first run passed all four quality jobs and the Vercel API deployment proof,
then stopped before any production DB or Edge change: the fresh-main check used
an unauthenticated git fetch after checkout with persist-credentials disabled.
The correction uses the read-only GitHub token for an API ref lookup. Backend
completion, promotion and post-promotion smoke are not yet established.
Do not treat this record as release sign-off.

GPT Store publication remains separate and subject to the sharing restriction
and outstanding Preview cases recorded in RELEASE_CHECK_2026-09-22.md.
