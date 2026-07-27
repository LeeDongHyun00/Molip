# Molip

Molip은 오늘 할 일과 프로젝트를 관리하고, 서버 기준 타이머와 일·주·월간 기록을 제공하는 웹 애플리케이션입니다. 페이지 안의 웹 펫과 지원 브라우저용 Document Picture-in-Picture 펫 창도 포함합니다.

## 현재 운영 구조

```text
React + Vite (Vercel)
        │
        ├── Supabase Auth
        └── Supabase Edge Function: api
                    └── Supabase Postgres + RLS
```

- 프런트엔드: React, TypeScript, Vite
- 인증: Supabase Auth의 Google OAuth 및 이메일·비밀번호 로그인
- API: Supabase Edge Function `api`
- 데이터베이스: Supabase Postgres, 사용자별 Row Level Security(RLS)
- 운영 배포 소스: `supabase/migrations`, `supabase/functions`, `supabase/config.toml`

기존 `backend/`의 Rust/Axum API, `backend/migrations/`, `Dockerfile`, `cloudbuild.yaml`, `compose.yaml`은 로컬·레거시 구현 참고용으로 남겨 둡니다. 현재 운영 서버와 데이터베이스 배포 대상은 Cloud Run/Neon이 아니라 Supabase입니다. `apple/`은 별도 Apple 프로토타입이며 웹 배포 대상이 아닙니다.

## 구현 범위

- 계정: 회원가입, 로그인, 로그아웃, 현재 사용자와 시간대
- 프로젝트: 생성, 조회, 수정, 삭제
- 할 일: CRUD, 완료·완료 취소, 오늘 보기, 계획 날짜, 시작·종료 시각,
  자동 계산 예상 시간, 우선순위, 검색·필터
- 타이머: 시작, 일시정지, 재개, 종료, 새로고침 복구, 할 일별 누적 시간
- 기록: 사용자 시간대를 적용한 일간·주간·월간 업무 요약과 앞뒤 5개 기간
  메모리 프리패치
- 공통 API: `/api/v1`, 입력 검증, 사용자 격리, 일관된 오류, 멱등성
- 실험 기능: 코드 기반 웹 펫, Document PiP, 미지원 환경 fallback

## Quiet Focus 프런트엔드

웹 화면은 Figma의 `몰입 Web — Quiet Focus v1`을 기준으로 구현합니다.

- 오늘 화면: 어제·오늘·내일 드래그 전환, 우선순위 표시, 빠른 편집 패널, 하단 타이머 dock
- 할 일 추가: 월·일 캘린더 스핀 입력, 이전·다음 날짜 이동, 시·분·AM/PM
  직접 입력과 방향키 조작
- 집중 화면: 계획 시간부터 0까지 내려가는 원형 카운트다운,
  일시정지·재개·종료, 실행 상태를 반영하는 브라우저 탭 제목
- 찾기·기록·설정: 편집 패널 없는 단일 열 검색·필터, 중요도와 현재 시각
  근접도로 고른 중요 업무 Top 4, 즉시 전환 가능한 일·주·월간 업무 캘린더,
  프로젝트·계정·웹 펫 기능
- 공개 문서: Vercel SPA rewrite가 적용된 `/privacy`, `/terms`
- 반응형: 데스크톱 사이드바를 모바일 하단 내비게이션으로 전환
- 접근성: semantic HTML, 키보드 포커스, skip link, 네이티브 dialog, 상태 텍스트
- 모션: 선택·패널·타이머 상태를 설명하는 짧은 전환만 사용하고 `prefers-reduced-motion`에서 비활성화

Figma export 자산은 만료되는 원격 URL을 사용하지 않고 `public/assets/figma`에 저장합니다. 디자인에 없는 알람·반복 필드는 현재 API가 지원하지 않으므로 저장 가능한 기능으로 표시하지 않습니다.

방해 앱 차단, GPT 계획 생성, 결제·구독, ChatGPT Apps/MCP, 네이티브 래퍼는 포함하지 않습니다.

## 저장소 구조

```text
.
├── src/                         React/Vite 프런트엔드
├── tests/                       프런트엔드 테스트
├── supabase/
│   ├── config.toml              로컬 Supabase 및 함수 배포 설정
│   ├── migrations/              운영 DB 스키마, 제약, RLS
│   ├── functions/api/           버전형 제품 API Edge Function
│   └── seed.sql                 로컬 reset용 안전한 빈 seed
├── .github/workflows/
│   └── supabase.yml             선택형 Supabase CLI 배포
├── backend/                     레거시/로컬 Rust 참고 구현
└── docs/
    ├── SUPABASE.md              Supabase 설정과 사용자 작업
    └── DEPLOYMENT.md            전체 배포·검증 체크리스트
```

## 로컬 실행

### 준비물

- Node.js `>=22.13.0`
- Docker Desktop 또는 호환 Docker 런타임
- Supabase CLI (`npx supabase`를 사용하므로 전역 설치는 선택 사항)

### 1. Supabase 시작

저장소 루트에서 실행합니다.

```bash
npx supabase start
npx supabase db reset --local
npx supabase status
```

첫 실행은 이미지를 내려받아 시간이 걸릴 수 있습니다. 기본 포트는 API `54321`, Postgres `54322`, Studio `54323`, 로컬 메일함 `54324`이며 기존 웹 `3000`·Rust API `8080`과 겹치지 않습니다.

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
npx supabase db lint --local --level warning
npx supabase test db
node supabase/tests/edge_e2e.mjs
```

Edge Function은 별도 전역 설치 없이 고정 Deno 버전으로 검사할 수 있습니다.

```bash
npx -y deno@2.5.6 fmt --check supabase/functions
npx -y deno@2.5.6 lint supabase/functions
npx -y deno@2.5.6 check \
  supabase/functions/api/index.ts \
  supabase/functions/api/api_test.ts
npx -y deno@2.5.6 test --allow-env \
  supabase/functions/api/api_test.ts
```

## Supabase 운영 배포

현재 백엔드는 Supabase 프로젝트 `ttxlbrejhfgiqqdgmfpp`에 배포되어 있습니다.

- Project URL: `https://ttxlbrejhfgiqqdgmfpp.supabase.co`
- Edge API: `https://ttxlbrejhfgiqqdgmfpp.supabase.co/functions/v1/api`
- 적용 migration: `20260726082843`, `20260726084429`
- 추가 적용 migration: `20260727024417`(업무 기록),
  `20260727034813`(할 일 시작·종료 시각)
- Edge Function: `api` version 9, `ACTIVE`
- 프런트엔드와 Auth redirect/CORS production origin: Vercel 연결 때 설정

업무 기록과 시간 범위 DB migration, 해당 API 라우트는 Supabase MCP로 운영에
반영하고 제약 검증까지 완료했습니다. 이후 `main` 변경을 자동 배포하려면
Supabase Dashboard의 GitHub Integration을 다음처럼 연결합니다.

1. GitHub 저장소 `LeeDongHyun00/Molip`을 선택합니다.
2. Working directory를 `.`으로, production branch를 `main`으로 설정합니다.
3. **Deploy to production**을 활성화합니다.
4. Vercel production 주소가 정해지면 hosted Auth URL, SMTP, 함수 secret `ALLOWED_ORIGINS`를 설정합니다.
5. Vercel에 `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`,
   `VITE_GOOGLE_CLIENT_ID`를 설정합니다.

GitHub Integration은 `supabase/`의 마이그레이션과 선언된 Edge Function을 배포하지만 hosted Auth 설정과 production seed는 자동 적용하지 않습니다.

Dashboard GitHub Integration 대신 `.github/workflows/supabase.yml`을 사용할 수도 있습니다. 두 자동 배포 방식을 동시에 켜지 마세요. Actions 방식에는 production 환경 또는 저장소 secret으로 다음 세 값이 모두 필요합니다.

- `SUPABASE_ACCESS_TOKEN`
- `SUPABASE_PROJECT_ID` — 프로젝트 URL에 보이는 project ref
- `SUPABASE_DB_PASSWORD`

세 값이 없으면 workflow는 배포하지 않고 안전하게 종료됩니다. `ALLOWED_ORIGINS`는 GitHub에 넣지 않고, Vercel 주소가 확정된 뒤 Supabase Edge Function secret으로 설정합니다.

시간 범위 변경은 항상 **DB migration → `api` Edge Function → 프런트엔드**
순서로 배포합니다. 순서가 바뀌면 배포 중간 상태에서 `start_time`과
`end_time`이 거부될 수 있습니다.

전체 클릭 경로, 보안 이유, 배포 후 확인 절차는 [Supabase 설정 문서](docs/SUPABASE.md)와 [배포 문서](docs/DEPLOYMENT.md)에 있습니다.

## Document Picture-in-Picture 웹 펫

펫은 모든 브라우저에서 페이지 안 fallback으로 동작합니다. “데스크톱에 띄우기”는 secure context와 `documentPictureInPicture` 지원을 런타임에서 확인합니다.

- 데스크톱 Chrome/Edge 계열의 지원 환경이 필요합니다.
- 사용자가 버튼을 직접 눌러야 하며 자동으로 열 수 없습니다.
- 운영은 HTTPS가 필요하고, localhost는 로컬 secure context로 취급됩니다.
- Safari, Firefox, 모바일 또는 정책상 미지원 환경은 페이지 안 펫을 유지합니다.
- 브라우저와 원본 탭이 열려 있어야 합니다.
- 브라우저 관리 always-on-top 창이며 투명 자유 이동형 오버레이나 브라우저 종료 후 상주는 지원하지 않습니다.

## 보안 원칙

- 브라우저에는 project URL과 publishable key만 넣습니다. publishable key는 공개 가능한 식별 키이며 데이터 보호는 사용자 JWT와 RLS가 담당합니다.
- secret key, `service_role`, DB 비밀번호, access token은 소스·Vite 환경 변수·로그에 넣지 않습니다.
- 모든 제품 테이블은 RLS가 켜져 있고 사용자 소유 행만 접근할 수 있어야 합니다.
- `functions.api.verify_jwt=false`는 인증 생략이 아닙니다. 최신 키 형식과 오류 응답을 함수가 직접 처리하기 위한 설정이며, 함수 내부에서 보호 경로마다 `auth.getUser()`로 토큰을 검증합니다.
- `ALLOWED_ORIGINS`에는 실제 프런트 origin을 쉼표로 구분해 넣습니다. 운영은
  HTTPS origin을 사용하고, 로컬 검증이 필요하면 `http://localhost:3000`을
  명시적으로 추가합니다. 경로, wildcard, trailing slash는 넣지 않습니다.
- 로그인 직후 서버 연결 오류가 나타나면 현재 브라우저의 정확한 origin이
  `ALLOWED_ORIGINS`에 있는지 먼저 확인합니다. Vercel production alias와
  Preview URL은 서로 다른 origin입니다.

공식 참고:

- [Supabase GitHub Integration](https://supabase.com/docs/guides/deployment/branching/github-integration)
- [Supabase CLI config](https://supabase.com/docs/guides/local-development/cli/config)
- [Supabase Edge Function secrets](https://supabase.com/docs/guides/functions/secrets)
- [Supabase publishable keys](https://supabase.com/docs/guides/getting-started/api-keys)
