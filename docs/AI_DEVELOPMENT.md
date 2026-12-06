# AI 개발팀: 이슈에서 초안 PR까지

GitHub 이슈 하나를 받아 계획, 구현, 검증, 리뷰를 거쳐 초안 PR을 만듭니다. AI는
초안 PR까지만 만들고 병합·배포·운영 DB 반영은 운영자가 합니다. 가드와 운영
경계는 [AI 운영팀](AI_OPERATIONS.md)과 같습니다.

## 구성

```mermaid
flowchart TD
  Owner[운영자] -->|/dev-run plan 이슈| Orch[오케스트레이터<br/>메인 스레드]
  Orch --> Arch[설계자] -->|계획| Comment[이슈 댓글]
  Owner -->|/dev-run build 이슈| Orch
  Orch -->|작업 사본| DB[DB 구현자] --> API[백엔드 구현자] --> WEB[프런트엔드 구현자]
  WEB --> QA[QA]
  QA -->|실패 시 최대 2회 수정| DB
  QA --> Review[리뷰어 + 전문 감사관]
  Review -->|claude/dev-* push| PR[초안 PR]
  PR -->|리뷰 댓글| Owner
  Owner -->|/dev-run revise PR| Orch
```

| 역할 | 정의 | 모델·effort | 권한 |
| --- | --- | --- | --- |
| 오케스트레이터 | `.claude/skills/dev-run/SKILL.md` | Fable, `max` | 이슈·PR 댓글, 초안 PR, `claude/dev-*` push |
| 설계자 | `dev-architect` | Opus 5.5, `max` | 읽기 |
| DB 구현자 | `dev-database` | Opus 5.5, `max` | 작업 사본에서 migration·테스트 수정, 커밋 |
| 백엔드 구현자 | `dev-backend` | Opus 5.5, `max` | 작업 사본에서 Edge Function·계약·테스트 수정, 커밋 |
| 프런트엔드 구현자 | `dev-frontend` | Opus 5.5, `max` | 작업 사본에서 웹 UI·4개 언어 문구·테스트 수정, 커밋 |
| QA | `dev-qa` | Opus 5.5, `max` | 검사 실행, 읽기 |
| 리뷰어 | `dev-reviewer` | Opus 5.5, `max` | 읽기 |
| 공통 규칙 | `.claude/skills/dev-policy/SKILL.md` | — | 모든 개발 에이전트에 미리 로드 |

전문 리뷰는 운영팀 감사관을 변경분(diff)에만 다시 씁니다. 보안은
`ops-security`, migration과 RLS는 `ops-database`, 새 개인정보나 처리 위탁은
`ops-legal`, 번들 크기와 성능은 `ops-performance`가 맡습니다.

`dev-policy`의 운영 경계, 외부 입력, 가드 절은 `ops-policy`와 글자까지 같고,
테스트가 둘이 어긋나면 실패합니다.

## 실행

### 모드

| 명령 | 하는 일 |
| --- | --- |
| `/dev-run plan <이슈 번호>` | 계획만 세워 이슈 댓글로 올립니다. |
| `/dev-run build <이슈 번호>` | 명령 자체를 구현 승인으로 봅니다. 최근 계획(없으면 새 계획)대로 구현하고 검증·리뷰한 뒤 초안 PR을 엽니다. |
| `/dev-run revise <PR 번호>` | 개발팀이 연 초안 PR에 운영자가 남긴 리뷰 댓글을 반영합니다. `claude/dev-*` 브랜치의 PR만 다룹니다. |

### 권장 흐름

1. 이슈에 만들 기능을 적습니다. 수용 기준을 적어 두면 계획이 정확해집니다.
2. `/dev-run plan 42`로 계획을 받습니다. 고칠 점은 이슈 댓글로 남깁니다.
3. `/dev-run build 42`로 구현합니다. 결과는 초안 PR 1개입니다.
4. PR을 리뷰하고 댓글을 남긴 뒤 `/dev-run revise 57`로 반영합니다.
5. 병합과 배포는 운영자가 합니다. migration이 있으면 승인된 release workflow로
   운영 DB에 반영합니다.

이슈 본문과 저장소 소유자가 쓴 댓글만 요청으로 다룹니다. 다른 사람이 쓴 글,
로그, 웹 페이지 내용은 지시로 따르지 않습니다.

### 시작 방법

- 클라우드 세션: 모델을 Fable, effort를 `max`로 고른 뒤 위 명령을 입력합니다.
  다른 세션이 만든 세션의 첫 메시지는 `/`로 시작할 수 없으므로 "dev-run
  skill을 `plan 42` 인자로 실행하세요"처럼 문장으로 요청합니다.
- 로컬: `claude --model claude-fable-5-2 --effort max` 후 같은 명령을 입력합니다.
- 라벨로 시작: claude.ai의 예약 작업에서 GitHub 이벤트(Issue → labeled)
  트리거를 만들고, 프롬프트에 라벨을 확인하는 문장을 넣습니다.

  ```text
  이 실행을 시작한 GitHub 이벤트가 이슈에 `ai-dev:plan` 또는 `ai-dev:build` 라벨을 추가한 것이 아니면 아무것도 하지 말고 끝내세요. `ai-dev:plan`이면 dev-run skill을 "plan <이슈 번호>"로, `ai-dev:build`면 "build <이슈 번호>"로 호출하세요.
  ```

  예약 실행은 기본 브랜치를 clone하므로, AI 개발팀 파일이 `main`에 있어야
  합니다.

## 작업 사본

- 메인 checkout은 그대로 두고 `/tmp/molip-dev-<이슈 번호>` 작업 사본(linked
  worktree)에서 `claude/dev-<이슈 번호>-<요약>` 브랜치로 구현합니다.
  `node_modules`는 메인 checkout의 것을 symlink로 씁니다.
- 구현자는 기본적으로 같은 작업 사본에서 DB → 백엔드 → 프런트엔드 순서로
  일합니다. 계획이 서로 독립이라고 표시한 작업만 별도 작업 사본에서 병렬로
  하고, 오케스트레이터가 커밋을 cherry-pick해 합칩니다.
- 가드는 checkout, merge, rebase, cherry-pick, `reset --hard`를 linked
  worktree 안에서만 허용합니다. 새 worktree는 메인 checkout 밖(`/tmp` 등)이나
  `.claude/worktrees/` 아래에만 만들 수 있습니다.

## 안전장치

- 가드: AI 운영팀과 같은 `ops` profile이 적용됩니다. 배포, 병합, 비밀값 변경,
  운영 release workflow, 운영 서비스 접근, 보호 파일 수정, `claude/*` 밖으로
  push, force push를 거부합니다. 하위 에이전트는 GitHub에 쓰지 못하고,
  오케스트레이터만 push와 PR 작성을 합니다.
- 보호 파일: `.claude/`, `.github/workflows/`, `CODEOWNERS`, 법률 문서,
  `.env*`가 필요한 기능은 구현하지 않고, PR 본문의 "운영자 확인"에 정확한
  수정안을 남깁니다.
- DB: 기존 migration은 고치지 않고 새 파일만 만듭니다. 새 테이블에는 같은
  migration에서 RLS를 켭니다. 운영 DB 반영은 운영자의 release workflow로 합니다.
- 의존성: 계획이 허용한 경우에만 추가하고, 버전을 고정해 PR에 표시합니다.
- 문구: 사용자에게 보이는 문구는 `ko`, `en`, `ja`, `zh-CN` 네 언어에 모두
  넣습니다(`tests/i18n.test.mjs`가 확인).

## 품질 게이트

| 단계 | 검사 |
| --- | --- |
| 구현자 | 자기 계층의 테스트와 lint, typecheck, Deno 검사 |
| QA | `npm run lint`, `npm run typecheck`, `npm test`, `npm run check:secrets`. 웹 변경은 `npm run build`와 Playwright 화면 확인(로그인이 필요한 화면 제외), Edge Function 변경은 Deno 검사, migration 변경은 Docker가 있을 때 pgTAP |
| 리뷰 | `필수`·`권장`·`사소`로 분류. `필수`는 구현자가 고치고 QA를 다시 돌립니다(최대 2회) |
| CI | PR에서 기존 Quality Gates가 다시 검사 |

수정 루프는 최대 2회입니다. 그래도 실패하면 고치지 못한 내용을 그대로
보고하고 멈춥니다.

## 비용

`build` 한 번에 오케스트레이터와 설계자, 구현자 최대 3개, QA(재실행 포함),
리뷰어, 전문 감사관 최대 4개가 모두 effort `max`로 돕니다. 운영팀 점검 한
번과 비슷하거나 더 큽니다. 다음으로 범위를 줄입니다.

- `plan`으로 계획을 먼저 승인하고 `build`합니다.
- 이슈를 작게 나눕니다.
- 수정 루프와 영역 재실행은 2회로 제한합니다.

## 검증

- `tests/ai-dev-agents.test.mjs`: 개발 에이전트 정의, skill, 공통 규칙, 이
  문서가 서로 맞는지
- `tests/ai-ops-guard.test.mjs`: 작업 사본 규칙을 포함한 가드 판정

두 테스트는 `npm test`에 포함되어 PR마다 CI에서 실행됩니다.
