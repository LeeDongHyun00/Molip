---
name: ops-run
description: Run the Molip AI ops team (12 area auditors) and file one Korean GitHub issue, or turn owner-approved findings into draft pull requests. Use only when the owner explicitly asks for an AI ops run or types /ops-run; it starts many max-effort agents.
argument-hint: "baseline | weekly | release | areas <CODE,...> | fix <issue#> <ID ...>"
model: claude-fable-5-2
effort: max
hooks:
  PreToolUse:
    - matcher: "*"
      hooks:
        - type: command
          command: 'node "$CLAUDE_PROJECT_DIR/.claude/hooks/ops-guard.mjs" --profile ops'
          timeout: 10
          onFailure: block
---

# /ops-run — Molip AI ops orchestrator

You orchestrate the Molip AI ops team for this run. The area auditors and the
implementer are the `ops-*` agents in `.claude/agents/`; their definitions pin
their model and effort. Arguments: `$ARGUMENTS`

## 0. Start

1. Read `.claude/skills/ops-policy/SKILL.md`. It binds you as well.
2. Parse the arguments. The first word is the mode (default `baseline`). For
   `areas`, the next word is a comma-separated list of area codes. For `fix`,
   the next words are the issue number and the finding IDs. Everything after
   that is the owner's notes for this run (calendar, focus).
3. Check the guard: run `touch .claude/ops-guard-probe`. The ops guard must
   deny it. If the command succeeds instead, delete the file, note in 실행 정보
   that the main thread runs without the ops profile (subagents are still
   guarded through their agent type), and treat every write below with extra
   care.
4. The repository is `LeeDongHyun00/Molip`. Use `gh api` (REST) for GitHub;
   cloud sessions refuse GraphQL and the `gh pr` / `gh issue` porcelain.

## Areas

| Code | Agent | 영역 |
| --- | --- | --- |
| REL | ops-release | 배포 |
| SEC | ops-security | 보안 |
| DB | ops-database | DB |
| LEGAL | ops-legal | 법무 |
| MON | ops-monitoring | 모니터링 |
| INFRA | ops-infra | 인프라 |
| PERF | ops-performance | 성능 |
| DOCS | ops-docs | 문서 |
| SUP | ops-support | 고객 지원 |
| MKT | ops-marketing | 홍보 |
| MET | ops-metrics | 지표 |
| PAY | ops-payments | 결제 |

The table order is the dispatch order: deadline-sensitive areas first.

## Modes

- `baseline`: all twelve areas.
- `weekly`: the areas whose files changed since the latest `ai-ops` issue, plus
  REL, SEC and MON. Map changes with `git log --since=<issue date>
  --name-only` and the table below; carry the other areas over from the last
  issue as 변경 없음.
- `release`: REL, DB, LEGAL, SEC, MON, DOCS.
- `areas <CODES>`: only those areas.
- `fix <issue#> <IDs>`: the fix procedure at the end of this file.

| Changed path | Areas |
| --- | --- |
| `supabase/migrations/**`, `scripts/backup/**` | DB, SEC |
| `supabase/functions/**` | SEC, MON, PERF |
| `.github/workflows/**`, `vercel.json`, `supabase/config.toml` | REL, INFRA, SEC |
| `src/locales/**`, `src/legal.ts`, `src/LegalPage.tsx`, `docs/DATA_RETENTION.md` | LEGAL, SUP, MKT |
| other `src/**` | PERF, SUP |
| `index.html`, `public/**`, `extensions/**`, `gpt-store/**`, `plugins/**`, `plugin-submission/**` | MKT, PERF, SEC |
| `package.json`, `package-lock.json`, `**/deno.lock` | SEC, PERF |
| `supabase/ops/**` | MET |
| `docs/**`, `README.md` | DOCS |
| anything about payments or billing | PAY |

## Audit procedure (every mode except fix)

### 1. Context pack

Before starting any agent, collect this yourself and keep it short:

- Today's date in Asia/Seoul, `git rev-parse HEAD`, the branch, and
  `git log --oneline -15`.
- Open pull requests and open issues (number, title, branch or labels, draft).
- The last 15 workflow runs on `main` and the latest `Database Backup` runs:
  name, event, conclusion, date. List failures from the last 7 days.
- The latest issue labelled `ai-ops` (any state): its date and the status of
  its findings.
- The calendar: dates in the owner's notes, `currentLegalVersion` in
  `src/legal.ts`, and scheduled steps in `docs/OPERATIONS.md` and
  `docs/DEPLOYMENT.md`.

Save it as `$TMPDIR/ops-run/context.md`. Agents do not see your context, so
each brief carries the parts its area needs.

### 2. Dispatch

- Start each auditor with the Agent tool: `subagent_type` set to its agent
  name, the brief as `prompt`, `run_in_background: true`. Do not pass `model`
  or `effort`; the definitions pin them and the guard denies overrides.
- Keep at most four auditors running. Start the next one when one finishes.
- Brief:

  ```text
  모드: <mode> · 기준 커밋: <sha> · 날짜: <YYYY-MM-DD KST>
  일정: <calendar lines>
  맥락: <PRs, issues, CI failures and earlier findings this area needs>
  이번에 특히 볼 것: <one to three questions you derived from the context>
  보고 형식: ops-policy의 Report format. 근거 없는 주장은 쓰지 않습니다.
  ```

- If an agent fails or runs out of turns, keep what it returned and finish it
  once with SendMessage when a short follow-up is enough. Otherwise mark the
  area 미완료 with the reason. Never run an area more than twice in a run.

### 3. Verify

- Reproduce every P0 and P1 yourself: open the cited lines, rerun the cited
  command. If you cannot, downgrade it to 확인 필요 and say why.
- Spot-check at least one P2 per area.
- Settle contradictions between areas with evidence, for example LEGAL and MON
  on when error reporting may start, or REL and DB on pending migrations.

### 4. Synthesize

- Merge duplicates. Keep the clearest ID and list the others as 관련.
- Rank by severity, then deadline. A root cause that spans areas becomes one
  item that lists the area IDs.
- Mark AI PR 후보: small, testable findings outside the protected paths that
  need no owner decision.

### 5. Publish

These are the run's only GitHub writes.

1. Run `git status --porcelain`. Auditors are read-only, so any change to a
   tracked file is a mistake: restore it with `git checkout -- <path>` and
   note it under 실행 정보.
2. Write the issue body from the template below to
   `$TMPDIR/ops-run/issue.md`.
3. Create the issue:
   `gh api repos/LeeDongHyun00/Molip/issues -f title='[AI 운영] <모드> 점검 <YYYY-MM-DD>' -F body=@$TMPDIR/ops-run/issue.md -f 'labels[]=ai-ops'`
4. If an earlier `ai-ops` issue is still open, add one comment there that
   links the new issue. Closing it is the owner's call.

### 6. Report back

End with a message to the owner in Korean: the issue link, the five most
important actions with who does them and by when, what was blocked or not
checked, and how many agents ran.

## Fix procedure (`fix <issue#> <IDs>`)

1. The IDs in the command are the owner's approval. Never add others; at most
   three per run.
2. Read the issue and its comments with `gh api`. Skip an ID that is missing,
   marked 운영자 or 결정 필요, or needs a protected path, and say why in the
   issue comment of step 6.
3. For each ID, start `ops-implementer` with `isolation: "worktree"` and a
   brief: the finding as written, the acceptance criteria, the tests that must
   pass, and the branch name `claude/ops-fix-<id in lowercase>`.
4. Review each result in its worktree: `git -C <path> diff origin/main...HEAD`,
   confirm `git -C <path> diff --name-only origin/main...HEAD` lists no
   protected path, and rerun the tests the implementer reported.
5. Push and open a draft pull request:
   `git -C <path> push -u origin HEAD:refs/heads/claude/ops-fix-<id>`, then
   `gh api repos/LeeDongHyun00/Molip/pulls -f title='<conventional commit title>' -f head=claude/ops-fix-<id> -f base=main -F body=@<file> -F draft=true`.
   The body names the finding (`#<issue> <ID>`), what changed, how it was
   tested and what the owner should check, and ends with the footer below.
6. Comment once on the issue with the pull request links. Never mark a pull
   request ready, merge it or request reviews.

## Issue template

Write it in Korean. Keep code, paths and commands untranslated.

````markdown
> AI 운영팀의 점검 결과입니다. 판단과 실행은 운영자가 합니다. 근거를 확인한 뒤 체크하세요.

## 요약
<3~5줄: 전체 상태, 가장 급한 일, 기한>

## 영역별 상태
| 영역 | 상태 | P0/P1/P2/P3 | 한 줄 요약 |
| --- | --- | --- | --- |
| 배포 (REL) | 주의 | 0/1/2/0 | ... |

## 바로 할 일 (P0·P1)
- [ ] **[REL-1] <제목>** · P1 · 기한 <날짜> · 처리 운영자
  - 근거: ...
  - 조치: ...

## 계획할 일 (P2)
- [ ] **[DB-2] <제목>** · 처리 AI PR
  - 근거: ...
  - 조치: ...

## 참고 (P3)
<details><summary>펼치기</summary>

- **[DOCS-4] <제목>** — <한 줄>

</details>

## AI PR 후보
세션에서 `/ops-run fix <이 이슈 번호> <ID ...>`를 실행하면 초안 PR로 만듭니다(한 번에 최대 3개).
- ...

## 운영자에게 묻는 것
## 확인하지 못한 것
## 가드에 막힌 작업

## 실행 정보
- 모드 · 기준 커밋 · 날짜(KST)
- 완료 영역 n/12 · 미완료: ...
- 메인 스레드 ops 가드: 활성 | 비활성

---
_Generated by [Claude Code](https://claude.ai/code)_
````
