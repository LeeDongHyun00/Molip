# Molip

Molip은 오늘 할 일과 프로젝트를 관리하고, 서버 기준 타이머와 일·주·월간 기록을 제공하는 웹 애플리케이션입니다.

## 현재 운영 구조

```text
React + Vite (Vercel / www.molip.app)
        │
        ├── Supabase Auth
        └── Supabase Edge Function: api
                    └── Supabase Postgres + RLS
```

- 프런트엔드: React, TypeScript, Vite
- 인증: 운영은 Supabase Auth의 Google 로그인만 제공하며, 로컬 이메일·비밀번호
  Auth는 자동화 테스트 전용
- API: Supabase Edge Function `api`
- 데이터베이스: Supabase Postgres, 사용자별 Row Level Security(RLS)
- 운영 배포 소스: `src`, `supabase`, `vercel.json`
- 대체 호스트 구성: `.openai/hosting.json`의 Sites 프로젝트(현재 www 아님)

`apple/`은 별도 Apple 프로토타입이며 웹 production 배포 대상이 아닙니다.

## 구현 범위

- 계정: Google 회원가입·로그인, 로그아웃, 계정 삭제, 사용자 시간대와
  한국어·영어·일본어·중국어(간체) 표시 언어 동기화
- 프로젝트: 생성, 조회, 수정, 삭제
- 할 일: CRUD, 완료·완료 취소, 오늘 보기, 계획 날짜, 시작·종료 또는 duration
  입력, 알림 설정, 반복 일정, 자동 계산 예상 시간, 우선순위, 검색·필터
- 타이머: 시작, 일시정지, 재개, 종료, 새로고침 복구, 할 일별 누적 시간
- 기록: 사용자 시간대를 적용한 일간·주간·월간 업무 요약과 인접 기간
  메모리 프리패치
- 공통 API: `/api/v1`, 입력 검증, 사용자 격리, 일관된 오류, 멱등성,
  task version 충돌 감지, bounded pagination
- GPT Store 연결: 사용자가 검토한 roadmap을 `roadmap.write` 한정 opaque OAuth
  token으로 Molip에 원자적으로 저장

## Quiet Focus 프런트엔드

웹 화면은 Figma의 `몰입 Web — Quiet Focus v1`을 기준으로 구현합니다.

- 오늘 화면: 어제·오늘·내일 드래그 전환, 우선순위 표시, 빠른 편집 패널, 하단 타이머 dock
- 할 일 추가: 월·일 캘린더 스핀 입력, 이전·다음 날짜 이동, 시·분·AM/PM
  직접 입력과 방향키 조작, 종료 시각 또는 소요 시간 입력, 알림·반복 설정
- 집중 화면: 계획 시간부터 0까지 내려가는 원형 카운트다운,
  일시정지·재개·종료, 실행 상태를 반영하는 브라우저 탭 제목
- 찾기·기록·설정: 데스크톱 우측 편집 패널을 포함한 검색·필터, 중요도와 현재 시각
  근접도로 고른 중요 업무 Top 4, 즉시 전환 가능한 일·주·월간 업무 캘린더,
  프로젝트·계정 기능
- 공개 문서: Vercel static routing이 적용된 `/privacy`, `/terms`, `/support`
- 반응형: 데스크톱 사이드바를 모바일 하단 내비게이션으로 전환
- 접근성: semantic HTML, 키보드 포커스, skip link, 네이티브 dialog, 상태 텍스트
- 모션: 선택·패널·타이머 상태를 설명하는 짧은 전환만 사용하고 `prefers-reduced-motion`에서 비활성화

Figma export 자산은 만료되는 원격 URL을 사용하지 않고
`public/assets/figma`에 저장합니다. 알림 필요 여부와 반복 규칙은 task API와
DB에 저장하며, 반복 task 완료 시 다음 일정을 생성합니다. 할 일 알림은 Web
Push로 보냅니다. 서버가 `/health`의 `push_reminders`를 켜야 설정에 알림 구역이
나타나고, 이용자가 그 기기에서 "알림 켜기"를 눌러야 service
worker(`public/sw.js`)가 등록됩니다. 기본값은 꺼짐이며 켜는 순서는
`docs/PUSH_REMINDERS.md`에 있습니다.

결제·구독과 네이티브 래퍼는 포함하지 않습니다. GPT는 사용자의 ChatGPT 사용량을
쓰며 Molip 서버는 OpenAI API를 호출하지 않습니다.

## 저장소 구조

```text
.
├── src/                         React/Vite 프런트엔드
├── tests/                       프런트엔드 테스트
├── .openai/hosting.json         구성된 대체 Sites 프로젝트 식별자
├── vercel.json                  현재 www 정적 routing·보안 header
├── supabase/
│   ├── config.toml              로컬 Supabase 및 함수 배포 설정
│   ├── migrations/              운영 DB 스키마, 제약, RLS
│   ├── functions/api/           버전형 제품 API Edge Function
│   ├── ops/product_metrics.sql  운영자용 집계 지표 쿼리
│   └── seed.sql                 로컬 reset용 안전한 빈 seed
├── .github/workflows/
│   ├── ci.yml                   PR 품질 게이트
│   ├── quality-gates.yml        Web·Edge·DB 재사용 검사
│   ├── backup.yml               매일 암호화 DB 백업과 복원 연습
│   └── supabase.yml             production backend release와 Vercel handoff
├── .claude/
│   ├── agents/                  AI 운영팀(ops-*) 13개와 AI 개발팀(dev-*) 6개
│   ├── skills/                  /ops-run·/dev-run 오케스트레이터와 공통 규칙
│   ├── hooks/ops-guard.mjs      운영 경계 가드(PreToolUse hook)
│   └── settings.json            가드 등록과 운영자 전용 명령 차단
├── CLAUDE.md                    세션 지침: 개발 지시를 AI 개발팀으로 보냄
├── apple/                       별도 Apple 프로토타입
└── docs/
    ├── SUPABASE.md              Supabase 설정과 사용자 작업
    ├── DEPLOYMENT.md            전체 배포·검증 체크리스트
    ├── DATA_RETENTION.md        데이터별 보유·파기 기준과 운영 확인 항목
    ├── OPERATIONS.md            백업·오류 모니터링·가동 감시·지표 운영
    ├── AI_OPERATIONS.md         AI 운영팀 구성·실행·안전장치
    ├── AI_DEVELOPMENT.md        AI 개발팀 구성·실행·작업 사본 규칙
    ├── DESIGN_REFERENCES.md     레퍼런스 조사와 채택·배제 결정
    └── STATE_SYNC.md            Task 상태·자동 저장·충돌 계약
```

## 로컬 실행

### 준비물

- Node.js `^22.23.4 || ^24.22.1 || >=26.12.1` (2026년 10월 21일 보안 릴리스 이후 버전)
- Docker Desktop 또는 호환 Docker 런타임
- Supabase CLI (`npx supabase`를 사용하므로 전역 설치는 선택 사항)

### 1. Supabase 시작

저장소 루트에서 실행합니다.

```bash
npx supabase start
npx supabase db reset --local
npx supabase status
```

첫 실행은 이미지를 내려받아 시간이 걸릴 수 있습니다. 기본 포트는 API `54321`, Postgres `54322`, Studio `54323`, 로컬 메일함 `54324`이며 웹 개발 서버 `3000`과 겹치지 않습니다.

`npx supabase status`가 출력한 local API URL과 publishable key를 `.env.local`에 넣습니다. 비밀키나 `service_role` 키는 브라우저 변수로 넣지 마세요.

```bash
cp .env.example .env.local
```

```dotenv
VITE_SUPABASE_URL=http://127.0.0.1:54321
VITE_SUPABASE_PUBLISHABLE_KEY=<npx supabase status의 publishable key>
VITE_GOOGLE_CLIENT_ID=<Google Auth Platform의 Web client ID>
```

`npx supabase start`가 Auth, API와 Edge Function을 함께 띄웁니다. 로컬 함수 CORS 기본값은 `localhost:3000`과 `127.0.0.1:3000`을 허용합니다.
Google Client ID가 있으면 공식 Google Identity Services 팝업과 ID 토큰
검증을 사용하며, 없으면 Supabase redirect OAuth를 fallback으로 사용합니다.

`supabase/config.toml`의 전역 가입과 이메일 가입은 로컬 Edge E2E가 일회성
사용자를 만들기 위해 의도적으로 켜 둡니다. 이 설정은 hosted Auth에 적용하는
운영 정책이 아닙니다. 운영 Supabase는 전역 **Allow new users to sign up**을 켜
Google 첫 로그인이 사용자를 만들 수 있게 하고, Google provider만 활성화하며
Email provider는 비활성화합니다. 프런트엔드는 이메일·비밀번호 입력을 제공하지
않습니다.

### 2. 프런트엔드 시작

```bash
npm ci
npm run dev
```

`http://localhost:3000`을 엽니다. 종료할 때는 `npx supabase stop`을 실행합니다.

## 검사

```bash
npm run lint
npm test
npm run build

npx supabase db reset --local
npx supabase db lint --local --schema public --level warning --fail-on warning
npx supabase test db
node supabase/tests/edge_e2e.mjs
```

브라우저 테스트는 운영 빌드를 `vite preview`로 띄워 Chromium에서 실행합니다. 앱 밖으로
나가는 요청은 테스트의 가짜 백엔드가 답하거나 막으므로 실제 계정과 외부 네트워크가 필요
없습니다.

```bash
npx playwright install chromium
npm run test:browser
```

Chromium을 따로 갖춘 환경에서는 설치 대신 `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH`에 실행 파일
경로를 지정합니다. CI는 운영자가 workflow에 브라우저 테스트 단계를 추가하기 전까지 이
테스트를 실행하지 않습니다.

Edge Function은 별도 전역 설치 없이 고정 Deno 버전으로 검사할 수 있습니다.

```bash
npx -y deno@2.5.6 fmt --check supabase/functions
npx -y deno@2.5.6 lint supabase/functions
npx -y deno@2.5.6 check \
  supabase/functions/api/index.ts \
  supabase/functions/api/api_test.ts \
  supabase/functions/api/mcp_test.ts \
  supabase/functions/api/plan_generation_test.ts \
  supabase/functions/api/error_reporting_test.ts
npx -y deno@2.5.6 test --allow-env \
  supabase/functions/api/api_test.ts \
  supabase/functions/api/mcp_test.ts \
  supabase/functions/api/plan_generation_test.ts \
  supabase/functions/api/error_reporting_test.ts
```

GitHub의 `.github/workflows/quality-gates.yml`은 같은 검사를 네 job으로
실행합니다.

- Web: `npm ci` 후 lint, test, production build
- Edge Function: Deno format, lint, type-check, unit test
- Database: 운영 fixture 기반 upgrade 리허설, 빈 로컬 Postgres에 migration
  적용, schema lint, pgTAP, 제품 지표 쿼리 실행, OAuth 동시성 테스트
- Cross-device Focus Integration: 로컬 Supabase에 대한 Auth·Edge·Realtime E2E

PR과 `main`이 아닌 branch push는 `.github/workflows/ci.yml`에서 이 게이트를
실행합니다. `main`의 production 코드 변경은 release workflow가 동일한 게이트를
다시 통과한 커밋만 배포합니다. Branch protection에서는 PR의 모든 CI check를
required로 지정합니다.

## 운영 기반

운영 장애를 먼저 알아차리고 데이터를 되살리기 위한 장치는
[운영 문서](docs/OPERATIONS.md)에 정리합니다.

- 백업: `backup.yml`이 매일 DB를 dump해 age로 암호화한 파일만 7일 보관하고, 빈
  로컬 Supabase에 복원해 테이블별 행 수를 비교합니다. 운영 백업은 저장소
  variable `BACKUP_ENABLED`로 켜며, PR에서는 같은 스크립트로 합성 데이터를
  백업·복원하는 리허설이 돕니다.
- 오류 모니터링: 브라우저와 Edge Function이 SDK 없이 Sentry envelope를 보냅니다.
  DSN이 없으면 꺼져 있고, 메시지의 이메일·식별자는 가린 뒤 보냅니다.
- 가동 감시: 외부 uptime 서비스가 웹과 `/health`를 5분마다 확인합니다.
- 지표: `supabase/ops/product_metrics.sql`이 활성 사용자, 집중 시간, 계획 생성
  토큰 같은 집계 수치만 반환합니다.

## AI 운영팀

운영 12개 영역을 AI 에이전트가 점검하고 결과를 GitHub 이슈 하나로 정리합니다.
Claude Code에서 `/ops-run baseline`으로 시작하며, AI는 분석과 초안 PR까지만 맡고
병합·배포는 운영자가 합니다. 가드 hook이 배포, 병합, 비밀값 변경, main push를
막습니다. 구성과 안전장치는 [AI 운영 문서](docs/AI_OPERATIONS.md)에 정리합니다.

## AI 개발팀

GitHub 이슈 하나를 받아 계획, DB·Edge Function·웹 구현, 검증, 리뷰를 거쳐 초안
PR을 만듭니다. `/dev-run plan <이슈>`로 계획을 받고 `/dev-run build <이슈>`로
구현하며, 메인 checkout은 그대로 둔 채 별도 작업 사본에서 일합니다. 세션에서 말로
한 개발 지시는 저장소 지침 `CLAUDE.md`가 같은 절차로 보냅니다. 운영팀과 같은
가드가 적용되고 병합·배포는 운영자가 합니다. 자세한 내용은
[AI 개발 문서](docs/AI_DEVELOPMENT.md)에 정리합니다.

## Supabase 운영 배포

production backend 대상은 Supabase 프로젝트 `ttxlbrejhfgiqqdgmfpp`입니다.

- Project URL: `https://ttxlbrejhfgiqqdgmfpp.supabase.co`
- Edge API: `https://ttxlbrejhfgiqqdgmfpp.supabase.co/functions/v1/api`
- 프런트엔드: Vercel의 `https://www.molip.app`
- 대체 호스트 구성: `.openai/hosting.json`의 기존 Sites 프로젝트

현재 적용된 migration과 Edge Function deployment version은 Supabase
Dashboard의 history에서 확인합니다. 문서의 고정된 version이나 status를 배포
증거로 사용하지 않습니다.

Production backend 자동 배포의 단일 진입점은
`.github/workflows/supabase.yml`입니다. GitHub `production` environment에
가능하면 required reviewer와 `main` branch 제한을 설정하고 다음 secret을
모두 등록합니다.

- `SUPABASE_ACCESS_TOKEN`
- `SUPABASE_PROJECT_ID` — 프로젝트 URL에 보이는 project ref
- `SUPABASE_DB_PASSWORD`
- `VERCEL_ACCESS_TOKEN`
- `VERCEL_PROJECT_ID`

workflow는 production 데이터를 바꾸기 전에 이 secret을 모두 검사하며, 하나라도
없으면 성공으로 건너뛰지 않고 명시적으로 실패합니다.
검증 후 `release` job은 다음 순서를 직렬 실행합니다.

1. 준비된 Vercel deployment를 Vercel API로 증명하고 `main`이 움직이지 않았는지 재확인
2. linked DB migration dry-run
3. 마이그레이션 직전 schema·role snapshot을 artifact로 보관(운영 플랜에 자동
   백업과 PITR이 없으므로 릴리스마다 복원 기준을 남깁니다. 행 데이터는 포함하지
   않습니다.)
4. DB migration 적용
5. `api` Edge Function 배포
6. 배포된 `/health` capability 계약 확인

이어지는 `vercel-handoff` job이 같은 commit의 Vercel deployment promotion
gate를 만들고, 승격 후 두 번째 dispatch가 `post_promotion_smoke`를 실행합니다.

Vercel production 승격은 backend release와 handoff job이 모두 성공한 exact main
commit의 미승격 deployment만 대상으로 수행합니다. Vercel의 `main` 자동 production
승격과 Supabase Dashboard GitHub Integration은 이 순서를 우회하지 않도록
비활성화합니다. `ALLOWED_ORIGINS`는 GitHub secret이 아니라 Supabase Edge Function
secret으로 관리합니다. Sites 프로젝트는 구성되어 있지만 현재 www 배포 경로가
아닙니다.

Auth·secret 값은 [Supabase 설정 문서](docs/SUPABASE.md)를, production의 단일
배포 순서와 확인 절차는 [배포 문서](docs/DEPLOYMENT.md)를 기준으로 합니다.

현재 Google-only 운영에는 이메일 확인, magic link, 비밀번호 복구를 사용하지
않으므로 custom SMTP가 필요하지 않습니다. 이메일 기반 Auth를 다시 도입할 때는
Email provider를 켜기 전에 custom SMTP, 발신 도메인 인증과 rate limit을 먼저
검토합니다.

## 보안 원칙

- 브라우저에는 project URL과 publishable key만 넣습니다. publishable key는 공개 가능한 식별 키이며 데이터 보호는 사용자 JWT와 RLS가 담당합니다.
- secret key, `service_role`, DB 비밀번호, access token은 소스·Vite 환경 변수·로그에 넣지 않습니다.
- 모든 제품 테이블은 RLS가 켜져 있고 사용자 소유 행만 접근할 수 있어야 합니다.
- `functions.api.verify_jwt=false`는 인증 생략이 아닙니다. 함수 내부에서 보호
  경로마다 `auth.getClaims()`로 JWT와 Google-only provider claims를 검증하고
  같은 caller JWT로 query/RPC를 실행하므로 RLS가 사용자 행을 제한합니다.
- `ALLOWED_ORIGINS`에는 실제 프런트 origin을 쉼표로 구분해 넣습니다. 운영은
  HTTPS origin을 사용하고, 로컬 검증이 필요하면 `http://localhost:3000`을
  명시적으로 추가합니다. 경로, wildcard, trailing slash는 넣지 않습니다.
- 로그인 직후 서버 연결 오류가 나타나면 현재 브라우저의 정확한 origin이
  `ALLOWED_ORIGINS`에 있는지 먼저 확인합니다. Vercel preview URL과 custom
  domain은 서로 다른 origin으로 취급합니다.

공식 참고:

- [Supabase GitHub Integration](https://supabase.com/docs/guides/deployment/branching/github-integration)
- [Supabase CLI config](https://supabase.com/docs/guides/local-development/cli/config)
- [Supabase Edge Function secrets](https://supabase.com/docs/guides/functions/secrets)
- [Supabase publishable keys](https://supabase.com/docs/guides/getting-started/api-keys)
