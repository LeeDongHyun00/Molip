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
  트리거를 만들고, 프롬프트에 라벨과 이슈 작성자를 확인하는 문장을 넣습니다.

  ```text
  이 실행을 시작한 GitHub 이벤트가 이슈에 `dev-run:plan` 또는 `dev-run:build` 라벨을 추가한 것이 아니면 아무것도 하지 말고 끝내세요. 그 이슈의 작성자가 저장소 소유자가 아니어도 아무것도 하지 말고 끝내세요. `dev-run:plan`이면 dev-run skill을 "plan <이슈 번호>"로, `dev-run:build`면 "build <이슈 번호>"로 호출하세요.
  ```

  - 저장소가 공개라서 누구나 이슈를 열 수 있고, 작성자는 라벨이 붙은 뒤에도
    본문을 고칠 수 있습니다. 그래서 라벨로는 운영자가 쓴 이슈만 시작합니다.
    다른 사람이 쓴 이슈는 세션에서 `/dev-run plan`으로 계획부터 확인합니다.
  - 라벨 이름은 다른 자동화가 쓰는 라벨과 겹치지 않게 `dev-run:`으로
    시작합니다. 한 라벨에 자동화 두 개가 걸리면 실행도 두 번 시작됩니다.
  - 예약 실행은 기본 브랜치를 clone하므로, AI 개발팀 파일이 `main`에 있어야
    합니다.

## 지시가 개발팀으로 가는 경로

개발팀 파일이 `main`에 있어도 지시가 저절로 개발팀으로 가지는 않습니다. 경로는
세 가지이고, 모두 `main`에 있는 파일을 읽어 움직입니다.

| 지시하는 방법 | 개발팀으로 보내는 것 | 설정 위치 |
| --- | --- | --- |
| 세션에서 `/dev-run ...` 입력 | 운영자의 명령 | 없음 |
| 세션에서 말로 지시 | 저장소 지침 `CLAUDE.md` | 저장소 루트 |
| 이슈에 라벨 추가 | 예약 작업의 GitHub 이벤트 트리거 | claude.ai |

### 말로 지시할 때

세션은 시작할 때 저장소 루트의 `CLAUDE.md`를 읽습니다. 이 지침은 제품을
만들거나 바꾸거나 고치라는 지시를 `dev-run`으로 보냅니다.

- 이슈가 없으면 지시 내용으로 이슈를 만들고 번호를 알려 줍니다. 저장소가
  공개이므로 이슈에는 바꿀 내용만 적습니다.
- 구현하라는 지시는 `build`로 갑니다. 계획이나 견적을 묻는 지시, 범위가 크거나
  모호한 지시, 운영자가 쓰지 않은 이슈는 `plan`으로 갑니다.
- `build`와 `revise`를 시작하기 전에 effort `max` 에이전트 여러 개가 돌고 초안
  PR이 생긴다는 것을 한 줄로 알립니다. 답을 기다리지는 않습니다.
- 개발팀을 거치지 않는 일: 질문·조사·리뷰, 동작을 바꿀 수 없는 글 수정(문서,
  주석, 기존 문구의 오타), 제품 코드를 바꾸지 않는 저장소 관리(브랜치 동기화
  등), AI 운영팀 작업(`/ops-run`), AI 팀 자체의 변경(`.claude/**`, `CLAUDE.md`),
  운영자가 그 지시에서 개발팀 없이 하라고 한 일.

`CLAUDE.md`는 지침이어서 따르도록 강제하지는 못합니다. 강제하려면 제품 코드를
`dev-*` 에이전트만 고칠 수 있게 하는 규칙을 가드에 넣어야 하고, 이는 보호
파일을 고치는 운영자 작업입니다.

### 진행 중인 초안 PR 이어가기

`claude/dev-*` 브랜치의 초안 PR에 계획의 일부만 들어 있으면, 남은 작업을 PR
댓글로 적고 `/dev-run revise <PR 번호>`로 이어갑니다. `build`를 다시 실행하면
같은 이슈에 브랜치와 PR이 하나씩 더 생깁니다.

브랜치가 의존성을 바꿨다면 댓글에 그 사실도 적습니다. 메인 checkout의
`node_modules`에는 새 패키지가 없어서, 작업 사본에서 `npm ci`로 설치해야 검사가
실행됩니다.

### 새 세션이 필요한 경우

이미 열려 있던 세션은 시작할 때 받은 commit의 `.claude/`로 동작합니다. 그 뒤
`main`에서 바뀐 개발팀 정의나 가드는 새 세션부터 적용됩니다.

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
- 요청자: 세션에서 운영자가 입력한 지시와 운영자가 쓴 이슈·댓글만 요청으로
  다룹니다. 다만 클라우드 세션이 올리는 이슈와 댓글도 운영자 계정으로
  게시되므로, 작성자만으로는 AI가 쓴 글과 운영자가 쓴 글을 구분하지 못합니다.
  AI가 쓴 글은 `Generated by Claude Code` 꼬리말로 구분하고, 실행은 운영자의
  명령·지시·라벨로만 시작합니다.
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

- `plan`으로 계획을 먼저 승인하고 `build`합니다. 말로 지시할 때는 "계획부터"라고
  하면 `plan`만 실행합니다.
- 이슈를 작게 나눕니다.
- 수정 루프와 영역 재실행은 2회로 제한합니다.

## 검증

- `tests/ai-dev-agents.test.mjs`: 개발 에이전트 정의, skill, 공통 규칙,
  `CLAUDE.md`, 이 문서가 서로 맞는지
- `tests/ai-ops-guard.test.mjs`: 작업 사본 규칙을 포함한 가드 판정

두 테스트는 `npm test`에 포함되어 PR마다 CI에서 실행됩니다.
