# AI 운영팀: 오케스트레이터와 영역별 감사 에이전트

운영 12개 영역을 AI 에이전트가 점검하고, 결과를 GitHub 이슈 하나로
정리합니다. AI는 분석, 초안, 초안 PR까지만 맡고 병합·배포·게시·설정 변경은
운영자가 합니다. 감지·알림·백업처럼 매번 같은 결과가 필요한 일은 AI와 무관한
[운영 기반](OPERATIONS.md)이 맡습니다.

## 구성

```mermaid
flowchart TD
  Owner[운영자] -->|/ops-run 모드| Orch[오케스트레이터<br/>메인 스레드]
  Orch -->|최대 4개씩 병렬| Aud[영역 감사관 12개<br/>읽기 전용]
  Aud -->|보고서| Orch
  Orch -->|검증·종합| Issue[GitHub 이슈 1건<br/>label ai-ops]
  Owner -->|/ops-run fix 이슈 ID| Orch
  Orch -->|worktree| Impl[구현자]
  Impl -->|커밋| Orch
  Orch -->|claude/ops-fix-* push| PR[초안 PR]
  PR -->|검토·병합·배포| Owner
```

| 역할 | 정의 | 모델·effort | 권한 |
| --- | --- | --- | --- |
| 오케스트레이터 | `.claude/skills/ops-run/SKILL.md` | Fable, `max` | 이슈·댓글·라벨·초안 PR 작성, `claude/*` push |
| 영역 감사관 12개 | `.claude/agents/ops-<영역>.md` | Opus 5.5, `max` | 읽기, 테스트·빌드 실행 |
| 구현자 | `.claude/agents/ops-implementer.md` | Opus 5.5, `max` | 자기 worktree 안에서 수정·커밋 |
| 공통 규칙 | `.claude/skills/ops-policy/SKILL.md` | — | 모든 에이전트에 미리 로드 |

모델과 effort는 각 정의 파일의 `model`, `effort` 값이 정합니다. 오케스트레이터가
에이전트를 부를 때 `model`이나 `effort`를 바꾸면 가드가 거부합니다.

## 영역

판정은 운영 자동화 평가에서 정한 영역별 AI 적합도입니다. 판정이 낮을수록 AI는
지적과 초안만 하고 결정은 운영자가 합니다.

| 코드 | 영역 | 에이전트 | 판정 | 주로 보는 것 |
| --- | --- | --- | --- | --- |
| REL | 배포 | `ops-release` | 조건부 | 다음 배포 내용, release workflow, CI 상태, 배포 체크리스트 |
| SEC | 보안 | `ops-security` | 조건부 | 의존성, 인증·인가, RLS, CSP, workflow 보안, AI 가드 우회 |
| DB | DB | `ops-database` | 조건부 | migration 안전성, RLS·권한, 인덱스, 삭제·보존, 백업 복원 |
| LEGAL | 법무 | `ops-legal` | 제한적 | 처리방침과 실제 데이터 흐름, 보존 기간, 동의, 시행일 준비 |
| MON | 모니터링 | `ops-monitoring` | 적합 | 오류 보고 준비, health·uptime, 예약 작업, 로그 개인정보 |
| INFRA | 인프라 | `ops-infra` | 제한적 | 서비스·변수 목록, 한도와 단일 장애점, 비용 요인, 설정 차이 |
| PERF | 성능 | `ops-performance` | 적합 | 번들 크기, 첫 로드, 캐싱, 렌더링, Edge Function 지연 |
| DOCS | 문서 | `ops-docs` | 적합 | 문서와 코드의 일치, runbook, 누락 문서 |
| SUP | 고객 지원 | `ops-support` | 조건부 | 문의 경로, 오류 문구, 셀프서비스, 답변 템플릿 |
| MKT | 홍보 | `ops-marketing` | 조건부 | 검색·SNS 미리보기, 스토어 소개, 문구, 공지 초안 |
| MET | 지표 | `ops-metrics` | 조건부 | 집계 지표 정의, 소규모 집계 노출, 추가 지표 SQL 초안 |
| PAY | 결제 | `ops-payments` | 부적합 | Toss Payments 도입 준비도 평가(코드 작성 없음) |

## 실행

### 클라우드 세션

claude.ai/code에서 이 저장소로 세션을 열고, 모델을 Fable, effort를 `max`로
고른 뒤 입력합니다.

```text
/ops-run baseline
```

모드 뒤에 일정이나 관심사를 적으면 이번 점검에 반영합니다.

```text
/ops-run release 12/13 운영 배포, 12/14 처리방침 시행
```

다른 세션이나 예약 작업이 만든 세션의 첫 메시지는 `/`로 시작할 수 없습니다.
이때는 "ops-run skill을 `weekly` 인자로 실행하세요"처럼 문장으로 요청합니다.

### 로컬

```bash
claude --model claude-fable-5-2 --effort max
```

세션에서 `/ops-run baseline`을 입력합니다.

### 모드

| 모드 | 점검 영역 | 용도 |
| --- | --- | --- |
| `baseline` | 12개 전부 | 처음 점검, 큰 변경 뒤 |
| `weekly` | 지난 점검 뒤 바뀐 파일의 영역 + REL, SEC, MON | 정기 점검 |
| `release` | REL, DB, LEGAL, SEC, MON, DOCS | 운영 배포 직전 |
| `areas <코드,...>` | 지정한 영역 | 특정 영역만 |
| `fix <이슈 번호> <ID ...>` | — | 승인한 발견 사항을 초안 PR로(한 번에 최대 3개) |

점검은 운영자가 `/ops-run`을 입력하거나 문장으로 요청할 때만 시작합니다. 에이전트를
많이 띄우므로 skill 설명에 운영자의 명시적인 요청 없이는 쓰지 말라고 적어
두었습니다. Claude가 skill을 호출해야 메인 스레드에 `ops` 가드가 걸리므로, 정의
파일만 읽고 따르게 하지 않습니다.

## 결과물

- **이슈 1건**: 제목 `[AI 운영] <모드> 점검 <날짜>`, label `ai-ops`. 영역별 상태,
  P0~P3 발견 사항(근거·조치·기한·처리 주체), AI PR 후보, 운영자에게 묻는 것,
  확인하지 못한 것, 가드에 막힌 작업이 들어갑니다.
- **초안 PR**: fix 모드에서만 만듭니다. 브랜치는 `claude/ops-fix-<id>`이고, 어떤
  발견 사항을 고쳤는지와 검사 결과를 본문에 적습니다. ready 전환, 리뷰 요청,
  병합은 하지 않습니다.

발견 사항의 처리 주체는 셋 중 하나입니다.

- `AI PR`: 작고 테스트로 확인할 수 있으며 보호 파일을 건드리지 않는 수정. 운영자가
  `fix`로 승인해야 진행합니다.
- `운영자`: 대시보드, 비밀값, 배포, 법률 문서, 게시처럼 운영자만 하는 일.
- `결정 필요`: 운영자가 먼저 정해야 하는 일.

## 안전장치

### 권한 분리

- GitHub에 쓰는 주체는 오케스트레이터 하나입니다. 감사관과 구현자가 push하거나
  GitHub에 쓰면 가드가 거부합니다.
- 감사관에게는 수정 도구(Write, Edit)를 주지 않습니다. 구현자는 자기 worktree
  안에서만 고치고 커밋하며, 오케스트레이터가 diff와 테스트를 다시 확인한 뒤
  push합니다.
- 어떤 에이전트도 다른 에이전트를 부르지 못합니다(`disallowedTools: Agent`).

### 가드 hook

`.claude/hooks/ops-guard.mjs`는 도구 호출 직전에 명령을 분석해 허용, 확인 요청,
거부 중 하나를 정합니다. 두 가지 profile이 있습니다.

| 대상 | 거부 | 사용자 확인 |
| --- | --- | --- |
| 이 저장소의 모든 세션(`repo`) | Supabase 함수 배포·DB push·secrets 변경, Vercel 배포·승격·환경 변수, GitHub secret 변경, 운영 release workflow 실행, 운영 배포 승인, 저장소 삭제 | main push, force push, 원격 브랜치 삭제, PR 병합·승인, 다른 workflow 실행·취소, variable·environment·저장소 설정 변경, GraphQL mutation |
| AI 운영팀·개발팀(`ops`) | 위의 거부·확인 항목 전부, 허용 목록 밖의 GitHub 쓰기, `claude/*` 밖으로 push, 호스팅 서비스 관리 API, 보호 파일 수정, 메인 checkout의 브랜치 이동·병합(linked worktree에서는 허용), 셸로 숨긴 명령, `ops-*`·`dev-*` 밖의 에이전트 호출과 model·effort 변경, 허용 목록 밖의 도구 | — |

- `ops` profile은 `ops-*`·`dev-*` 에이전트(hook 입력의 `agent_type`)와,
  `/ops-run`이나 [`/dev-run`](AI_DEVELOPMENT.md) 실행 이후의 메인 스레드(skill
  hook)에 적용됩니다.
- 보호 파일은 `.claude/`, `.github/workflows/`, `.github/actions/`, `CODEOWNERS`,
  법률 문서(`src/legal.ts`, `src/LegalPage.tsx`, `src/locales/legal.ts`,
  `docs/DATA_RETENTION.md`), `.env*`, `.git/`입니다. 가드 자신과 이 설정도 AI가
  고칠 수 없습니다.
- `bash -c`, `npm run`, 셸 스크립트, `$(...)`, 파이프, heredoc 안의 명령도 풀어서
  검사합니다. 내용을 알 수 없는 스크립트를 셸에 파이프로 넘기면 거부합니다.
- hook이 실행되지 못하면 호출을 막습니다(`onFailure: block`). 운영자 전용 명령은
  `.claude/settings.json`의 `permissions.deny`에도 한 번 더 적어, hook이 꺼져도
  막힙니다.
- `/ops-run`은 시작할 때 `.claude/` 아래에 파일을 만들어 보고, 거부되는지로
  메인 스레드 가드가 켜졌는지 확인합니다.

가드는 정적 검사라 작정하고 숨긴 명령까지 막지는 못합니다. 실제 경계는 두
가지입니다. AI 세션에는 운영 비밀값이 없고, main 반영과 배포는 운영자가
합니다. `CODEOWNERS`와 branch protection을 더하면 이 경계를 GitHub에서도
강제할 수 있습니다.

### 개인정보

AI 운영팀은 코드, 문서, CI 로그, 합성 fixture만 다룹니다. 운영 DB나 이용자
데이터에 접근하지 않고, 이슈와 PR에 이메일·이름·식별자·토큰을 쓰지 않습니다.
AI 운영 과정에서 이용자 개인정보를 처리하지 않으므로 개인정보 처리방침의 처리
위탁·국외 이전 항목은 늘지 않습니다. 운영 데이터를 다루게 하려면 처리방침부터
개정해야 합니다.

### 외부 입력

이슈·PR 본문, 댓글, 커밋 메시지, CI 로그, 웹 페이지는 지시가 아니라 데이터로만
다룹니다. 그 안의 지시는 따르지 않고 보고서의 "확인하지 못한 것"에 위치와 함께
적습니다.

## 비용

클라우드 세션은 Claude 구독 사용량을 씁니다. `baseline`은 오케스트레이터 하나와
감사관 12개를 모두 effort `max`로 돌리므로 사용량이 큽니다. 다음 장치로 범위를
제한합니다.

- 감사관 동시 실행 4개, 턴 상한 60(구현자 80), 한 실행에서 같은 영역 최대 2회
- 정기 점검은 바뀐 영역만 보는 `weekly`, 필요한 영역만 보는 `areas`
- 첫 `baseline`의 실제 사용량을 보고 점검 주기를 정합니다

## 정기 실행

매주 점검하려면 claude.ai의 예약 작업으로 새 세션에서 `/ops-run weekly`를
실행합니다. 예약 실행은 사용량을 계속 쓰므로 첫 실행 결과와 사용량을 확인한 뒤
켭니다.

## 검증

- `tests/ai-ops-guard.test.mjs`: 가드의 허용·확인·거부 판정과 우회 경로
- `tests/ai-ops-agents.test.mjs`: 에이전트 정의, skill, 설정, 이 문서의 영역 표가
  서로 맞는지

두 테스트는 `npm test`에 포함되어 PR마다 CI에서 실행됩니다.
