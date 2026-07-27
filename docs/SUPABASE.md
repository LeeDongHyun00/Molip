# Supabase 프로젝트 연결

이 문서는 GitHub의 `LeeDongHyun00/Molip` 저장소와 이미 구축된 Supabase Auth, Postgres, Edge Function을 운영하는 방법을 설명합니다. 저장소에는 배포 가능한 코드와 설정만 포함하며 계정 비밀번호나 토큰은 포함하지 않습니다.

## 현재 배포 상태

- Project ref: `ttxlbrejhfgiqqdgmfpp`
- Project URL: `https://ttxlbrejhfgiqqdgmfpp.supabase.co`
- DB migrations: `20260726082843`, `20260726084429`,
  `20260727024417`, `20260727034813`
- Edge Function: `api` version 9, `ACTIVE`
- API health: `/functions/v1/api/api/v1/health`
- 프런트엔드: `https://molip-henna.vercel.app`

## 먼저 선택할 것

운영 배포 자동화는 다음 중 **하나만** 사용합니다.

1. **Supabase GitHub Integration — 권장:** Dashboard가 `main`의 `supabase/` 변경을 읽어 마이그레이션과 함수를 배포합니다.
2. **GitHub Actions 대안:** `.github/workflows/supabase.yml`이 Supabase CLI로 동일한 작업을 수행합니다.

두 방식을 함께 켜면 같은 migration/function 배포가 중복 실행될 수 있습니다. GitHub Integration을 쓸 때는 Actions용 Supabase secret 세 개를 등록하지 않는 것이 가장 단순합니다.

## 1. Supabase 프로젝트 확인

1. [Supabase Dashboard](https://supabase.com/dashboard)에 로그인합니다.
2. 프로젝트 ref가 `ttxlbrejhfgiqqdgmfpp`인지 확인합니다.
3. 프로젝트 상태가 healthy인지 확인합니다.
4. Region은 MCP가 노출하지 않으므로 Dashboard에서 Singapore로 생성됐는지 확인합니다.
5. database password는 비밀번호 관리자에만 보관하고 소스나 `.env.example`에 넣지 않습니다.

## 2. GitHub Integration 연결 — 권장 경로

프로젝트 Dashboard에서 다음을 수행합니다.

1. **Project Settings → Integrations → GitHub Integration**으로 이동합니다.
2. **Authorize GitHub**를 누르고 Supabase GitHub App을 승인합니다.
3. 접근 가능한 저장소에서 **`LeeDongHyun00/Molip`**을 선택합니다.
4. Production branch를 **`main`**으로 선택합니다.
5. **Working directory**를 **`.`**으로 입력합니다. `supabase/`가 저장소 루트에 있기 때문입니다.
6. **Deploy to production**을 활성화합니다.
7. 필요하면 Automatic branching을 활성화합니다. Preview branching은 플랜에 따라 제한될 수 있으며 필수는 아닙니다.
8. **Enable integration**으로 저장합니다.

이후 `main`에 반영된 다음 항목이 production에 배포됩니다.

- `supabase/migrations`의 새 migration
- `supabase/config.toml`에 선언된 `api` Edge Function
- config에 선언된 Storage bucket이 생길 경우 그 선언

Hosted API/Auth 설정과 `seed.sql`은 production에 자동 적용되지 않습니다. 아래 Auth·secret 단계는 별도로 해야 합니다. Preview branching을 사용하면 저장소의 branch protection에서 Supabase Preview check를 required check로 설정하는 것을 권장합니다.

## 3. hosted Auth 설정

### URL

Dashboard의 **Authentication → URL Configuration**에서 다음을 설정합니다.

- **Site URL:** 최종 production 프런트 주소 하나. 예: `https://app.example.com`
- **Redirect URLs:** 실제로 로그인·메일 링크가 돌아올 HTTPS 주소만 추가
- 로컬 검증이 필요하면 `http://localhost:3000/**`를 별도로 추가

Production Site URL은 정확한 주소를 사용하고 불필요하게 넓은 wildcard를 두지 않습니다. Vercel preview URL은 production과 분리된 Supabase branch를 사용하거나 신뢰하는 주소만 명시적으로 추가합니다.

### Google 로그인에 표시되는 Supabase 주소

Google 로그인 화면의 `<project-ref>.supabase.co 서비스로 로그인` 문구는
`redirectTo`가 아니라 Google에서 Supabase Auth로 돌아오는 OAuth callback
host를 표시한 것입니다. 프런트 코드만으로 이 도메인을 바꿀 수 없습니다.

- 이 프런트는 `VITE_GOOGLE_CLIENT_ID`가 있으면 Google Identity Services의
  공식 팝업 버튼과 `signInWithIdToken`을 사용합니다. 이 경로는 브라우저가
  Supabase callback 화면으로 이동하지 않으므로 기본 로그인 흐름에서
  프로젝트 ref를 노출하지 않습니다. Google OAuth Client의 Authorized
  JavaScript origins에 production과 localhost를 모두 등록해야 합니다.
- Google Auth Platform의 **브랜딩**에서 앱 이름, 로고, 홈페이지,
  개인정보처리방침을 등록하고 브랜드 검증을 받으면 `몰입` 이름과 로고를
  표시할 수 있습니다.
- 주소 자체를 없애려면 소유 도메인을 Supabase Custom Domain으로 연결하고
  Google OAuth callback도 `https://auth.example.com/auth/v1/callback`처럼
  변경해야 합니다.

### 이메일 로그인과 확인

Dashboard의 **Authentication → Sign In / Providers → Email**에서 이메일 로그인을 활성화합니다.

`supabase/config.toml`의 `enable_confirmations=false`는 로컬 개발 전용입니다. 공개 운영에서는 **Confirm email을 켜는 것을 권장**합니다. 확인을 켜면 회원가입 뒤 메일 확인 전까지 로그인 흐름이 달라지므로 배포 후 실제 메일 주소로 검사합니다.

### SMTP

Dashboard의 **Authentication → Emails → SMTP Settings**에서 운영 SMTP 공급자를 연결합니다.

- SMTP host와 port
- user와 password
- 발신 주소와 sender name
- 공급자에 맞는 SPF, DKIM, DMARC

Supabase 기본 메일 서비스는 팀에 등록된 주소 중심의 시험용이며 낮은 rate limit과 best-effort 전송만 제공합니다. 공개 사용자를 받기 전에 custom SMTP와 Auth rate limit을 설정합니다.

## 4. Edge Function secret

Dashboard의 **Edge Functions → Secrets**에서 다음 값을 추가합니다.

| 이름 | 값 |
| --- | --- |
| `ALLOWED_ORIGINS` | 최종 프런트 origin의 쉼표 구분 목록 |

현재 production과 로컬 개발을 함께 허용하는 예시:

```text
https://molip-henna.vercel.app,http://localhost:3000
```

origin에는 path, query, wildcard, trailing slash를 넣지 않습니다. Vercel
Preview에서 로그인할 경우 해당 Preview origin도 정확히 쉼표로 추가해야
합니다. 허용되지 않은 origin은 브라우저에서 `Failed to fetch`처럼 보일 수
있습니다. 값 변경은 함수 재배포 없이 적용됩니다.

Hosted Edge Function에는 `SUPABASE_URL`과 Supabase 키 관련 기본 환경 변수가 자동 제공되므로 저장소에서 secret key나 `service_role` 값을 만들 필요가 없습니다. 현재 함수는 service role을 사용하지 않고 호출자의 JWT를 전달해 RLS를 적용합니다.

`[functions.api] verify_jwt=false`는 의도된 설정입니다. Edge gateway의 legacy verifier 대신 함수가 `Authorization` 값을 받아 `auth.getUser()`로 검증하므로 새 publishable key·비대칭 signing key와 호환되고 API의 401 형식을 유지할 수 있습니다. 보호 경로를 익명으로 공개하는 설정이 아닙니다.

## 5. Vercel 연결 준비

Dashboard의 Project **Connect** 또는 **Project Settings → API Keys**에서 다음을 확인합니다.

- Project URL → `VITE_SUPABASE_URL`
- `sb_publishable_...` publishable key → `VITE_SUPABASE_PUBLISHABLE_KEY`
- Google Auth Platform의 Web client ID → `VITE_GOOGLE_CLIENT_ID`

publishable key는 브라우저 번들에 포함 가능한 키입니다. secret key, legacy `service_role`, database password는 절대 Vite 변수로 만들지 않습니다. Vercel 연결은 현재 백엔드 구축 범위에 포함하지 않으며, 나중에 다음 값으로 구성합니다.

| 항목 | 값 |
| --- | --- |
| Production branch | `main` |
| Framework preset | Vite |
| Root directory | `/` |
| Build command | `npm run build` |
| Build output directory | `dist` |
| Node | `22.13.0` 이상 |
| Environment | 위의 `VITE_*` 두 값 |

운영 주소가 정해진 후 프런트엔드를 다시 배포합니다. Edge Function base URL은 다음 형식이며 프런트 코드가 project URL에서 계산합니다.

```text
https://<project-ref>.supabase.co/functions/v1/api
```

## 6. GitHub Actions 대안

Dashboard GitHub Integration을 사용하지 않을 경우 GitHub 저장소에서 **Settings → Environments → production**을 만들고, 가능하면 required reviewer를 지정한 뒤 다음 environment secrets를 추가합니다.

| Secret | 얻는 곳 |
| --- | --- |
| `SUPABASE_ACCESS_TOKEN` | Supabase Account → Access Tokens |
| `SUPABASE_PROJECT_ID` | Dashboard URL의 project ref |
| `SUPABASE_DB_PASSWORD` | 프로젝트 생성 때 저장한 DB password |

Repository secrets로도 동작하지만 production environment가 승인과 범위 제어에 유리합니다. `ALLOWED_ORIGINS`는 Actions secret이 아니라 앞 단계의 hosted Function secret으로 설정합니다.

세 값이 모두 있으면 다음 시점에 `.github/workflows/supabase.yml`이 실행됩니다.

- `main`에서 `supabase/config.toml`, migration 또는 function이 바뀐 push
- Actions 화면의 수동 **Run workflow**

workflow는 프로젝트를 link하고 migration dry-run, migration 적용, 전체 로컬 Edge Function 배포 순서로 진행합니다. 세 값 중 하나라도 없으면 배포 단계를 건너뛰며, 이는 Dashboard GitHub Integration을 선택한 저장소의 정상 상태입니다.

## 7. 로컬 Supabase

Docker를 실행한 뒤 저장소 루트에서 시작합니다.

```bash
npx supabase start
npx supabase db reset --local
npx supabase status
```

`supabase/config.toml`은 Supabase CLI `2.109.x` 형식을 바탕으로 하며 다음 포트를 사용합니다.

| 서비스 | 포트 |
| --- | ---: |
| API/Auth/Functions gateway | 54321 |
| Postgres | 54322 |
| Studio | 54323 |
| local SMTP inbox | 54324 |
| Analytics | 54327 |
| DB pooler(현재 비활성) | 54329 |
| Edge inspector | 8083 |

웹 `3000`, 레거시 Rust `8080`, 기존 로컬 Postgres `5432`와 충돌하지 않습니다.

`supabase start`가 `api` 함수도 함께 제공합니다. 전체 Supabase 보조 서비스를 쓰지 않는 API 전용 검증에서 Analytics/Vector health check가 로컬 Docker 자원 때문에 실패한다면 다음처럼 제품에 필요한 최소 서비스만 시작할 수 있습니다.

```bash
npx supabase start -x \
  logflare,vector,studio,storage-api,imgproxy,realtime,mailpit,postgres-meta
```

실제 secret을 담은 `.env.local` 또는 `supabase/functions/.env`는 Git에 올리지 않습니다. 최소 서비스 모드는 로컬 테스트 편의 기능이며 hosted 배포 구성에는 영향을 주지 않습니다.

## 8. 운영 확인

배포 후 다음을 순서대로 확인합니다.

1. 회원가입, 이메일 확인(활성화한 경우), 로그인, 로그아웃
2. 사용자 A와 B의 프로젝트·할 일·타이머·보고 데이터 격리
3. 할 일 CRUD, 완료 취소, 오늘/검색/필터
4. 두 탭의 동시 타이머 시작에서 활성 타이머가 하나만 남는지
5. pause/resume/stop 및 새로고침 뒤 wall-clock 복구
6. 사용자 시간대의 일·주간 경계
7. Edge Function logs에 secret/JWT/개인 데이터가 기록되지 않는지
8. Database Security Advisor의 RLS 관련 경고
9. HTTPS Chrome/Edge의 Document PiP와 Safari/Firefox fallback

공식 참고:

- [GitHub Integration](https://supabase.com/docs/guides/deployment/branching/github-integration)
- [CLI configuration](https://supabase.com/docs/guides/local-development/cli/config)
- [Edge Function secrets](https://supabase.com/docs/guides/functions/secrets)
- [Auth redirect URLs](https://supabase.com/docs/guides/auth/redirect-urls)
- [Custom SMTP](https://supabase.com/docs/guides/auth/auth-smtp)
- [API keys](https://supabase.com/docs/guides/getting-started/api-keys)
- [Edge Function authentication](https://supabase.com/docs/guides/functions/auth)
