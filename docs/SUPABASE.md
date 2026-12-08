# Supabase 운영 설정

이 문서는 Molip의 Supabase Auth, Postgres, Edge Function 운영 설정을 설명합니다.
현재 공개 프런트엔드는 Vercel의 `https://www.molip.app`이고, production backend
배포의 단일 진입점은 `.github/workflows/supabase.yml`입니다.
`.openai/hosting.json`의 Sites 프로젝트는 구성되어 있지만 현재 www 호스트가
아닙니다. 계정 비밀번호, access token, database password, secret key는 저장소에
넣지 않습니다.

## 운영 구조

```text
Vercel / www.molip.app (React + Vite)
  ├─ Supabase Auth
  ├─ Supabase Edge Function: api
  │    └─ Postgres (호출자 JWT + RLS)
  ├─ Supabase Realtime ← focus_states revision
  └─ /oauth/consent ← Molip OAuth broker 승인 UI

ChatGPT GPT Action
  └─ Edge OAuth broker → opaque roadmap.write token → atomic roadmap import

Postgres pg_cron (할 일 알림, 켰을 때만 매분)
  └─ pg_net → Edge /internal/push/dispatch → 브라우저 푸시 서비스

GitHub main HEAD
  └─ exact-SHA 미승격 Vercel deployment 준비
       └─ backend_handoff 수동 실행
            └─ quality gates → production 승인
                 └─ DB push → Edge Function deploy
                      └─ prepared Vercel deployment handoff
                           └─ 수동 www 승격 → post_promotion_smoke
```

- Supabase project ref: `ttxlbrejhfgiqqdgmfpp`
- Project URL: `https://ttxlbrejhfgiqqdgmfpp.supabase.co`
- 공개 GPT Action base URL: `https://www.molip.app/api/v1`
- Edge upstream(배포 health·운영 진단용):
  `https://ttxlbrejhfgiqqdgmfpp.supabase.co/functions/v1/api`
- 공개 프런트엔드: Vercel의 `https://www.molip.app`
- 구성된 대체 호스트: `.openai/hosting.json`의 기존 Sites `project_id`

배포된 migration 목록, Edge Function version, 활성 상태는 배포 시점마다
달라지므로 문서에 고정하지 않습니다. Supabase Dashboard의 migration history와
Edge Function deployment history와 Vercel deployment의 Source commit에서 확인합니다.

## 1. 단일 backend 배포 경로

Supabase Dashboard의 **Project Settings → Integrations → GitHub Integration**은
비활성화합니다. Dashboard integration과 GitHub Actions를 함께 사용하면 같은
migration과 함수를 중복 배포하거나 의도한 DB → Function → frontend 순서를 우회할
수 있습니다.

GitHub 저장소에서 **Settings → Environments → production**을 만들고, required
reviewer와 `main` branch 제한을 반드시 설정합니다. 보호 규칙이 비어 있으면
backend와 post-promotion job이 승인 없이 실행될 수 있으므로 release를 시작하지
않습니다. 다음 required environment secret 다섯 개와, team project인 경우 선택
secret 한 개를 등록합니다.

2026-09-22 릴리스에 한해 소유자가 GitHub 요금제의 required-reviewer 제한을
확인하고, 대화에서 직접 승인한 뒤 owner-only 수동 workflow로 배포하도록
승인했습니다. 이 예외에서도 `main` 제한과 나머지 배포 검증은 유지합니다.
상세 증거는 `gpt-store/molip-roadmap/DEPLOYMENT_2026-09-22.md`를 참조합니다.

| Secret | 얻는 곳 |
| --- | --- |
| `SUPABASE_ACCESS_TOKEN` | Supabase Account → Access Tokens |
| `SUPABASE_PROJECT_ID` | Dashboard URL의 project ref |
| `SUPABASE_DB_PASSWORD` | 프로젝트 생성 때 저장한 database password |
| `VERCEL_ACCESS_TOKEN` | Vercel Account → Access Tokens |
| `VERCEL_PROJECT_ID` | Vercel project ID |
| `VERCEL_TEAM_ID` (team project만) | Vercel team ID |

`.github/workflows/supabase.yml`은 merge로 자동 실행되지 않습니다. main HEAD와
동일한 source로 미승격 Vercel deployment를 먼저 만든 다음, Actions의
`Controlled Backend Release, Vercel Handoff, and Smoke`를 main ref에서 수동
실행합니다. 먼저 `release_phase=backend_handoff`를 고르고, `release_commit`에는
current main full SHA, `vercel_deployment_id`에는 준비한 `dpl_...` ID를 그대로
입력하며 `handoff_run_id`와 `promotion_confirmation`은 비워 둡니다. workflow는
dispatch actor와 재실행 actor가 모두 repository owner인지, 선택한 ref가 main인지
먼저 검증합니다.

1. workflow가 입력 SHA와 current main HEAD 일치를 검증하고 exact SHA의 Web·Edge
   Function·Database·Cross-device Focus Integration quality gate 실행
2. reviewer가 Vercel deployment ID, Source commit, exact SHA, 미승격 상태를
   Vercel에서 직접 확인한 뒤 production environment 승인
3. protected environment secret으로 fixed
   `api.vercel.com/v13/deployments/{id}`를 조회해 ID, configured project,
   `READY`, `gitSource.sha`, exact main SHA 검증
4. production project link와 pending migration dry-run
5. migration 적용과 RPC·테이블 경계의 legacy timer command fail-closed
6. `api` Edge Function 배포
7. 같은 SHA와 Vercel deployment ID의 handoff artifact 생성
8. 준비한 deployment 자체를 Vercel production으로 승격
9. `release_phase=post_promotion_smoke`, 같은 SHA·ID, 성공한 backend handoff의
   workflow run ID, `promotion_confirmation="PROMOTED <같은 dpl_...>"`로 다시
   dispatch
10. 해당 run의 handoff artifact 값이 같은지 자동 대조하고 fixed v13 lookup으로
    `www.molip.app`이 exact ID/project/`gitSource.sha`로 해석되는지 검증
11. 세 공개 API의 credential-free JSON failure smoke와 evidence artifact 확인

required secret 중 하나라도 없으면 backend release는 성공으로 건너뛰지 않고 배포
전에 실패합니다. DB 적용부터 prepared Vercel deployment 승격과 smoke 완료까지는
구버전 timer 조작이 409로 실패하는 maintenance window입니다. Dashboard에서
migration이나 함수를 수동 변경하거나 이전 Edge/web로 rollback하지 말고 current
v2를 재배포하거나 새 forward migration/코드로 복구합니다.

post-promotion smoke는 `https://www.molip.app`만 대상으로 하며 인증 정보 없이
`POST /api/v1/gpt/roadmaps`의 401 JSON, malformed `/oauth/authorize`와
`/oauth/token`의 4xx JSON을 확인합니다. 세 응답 모두 `Cache-Control: no-store`와
`X-Content-Type-Options: nosniff`가 있어야 하고 redirect나 SPA HTML은 실패입니다.
실패 시 이전 release로 rollback하지 않고 www alias와 handoff ID를 재대조한 뒤
current release 재승격 또는 forward-fix 후 smoke를 재실행합니다.

## 2. Vercel 프런트엔드와 Sites 구성

Vercel이 현재 Vite 앱과 `www.molip.app`의 production frontend를 제공합니다.

| 항목 | 값 |
| --- | --- |
| Framework | Vite |
| Root | `/` |
| Build | `npm run build` |
| Output | `dist` |
| Node | `22.13.0` 이상 |
| Canonical URL | `https://www.molip.app` |

Vercel Project Settings에 다음 build 환경 변수를 설정합니다.

```text
VITE_SUPABASE_URL=https://<project-ref>.supabase.co
VITE_SUPABASE_PUBLISHABLE_KEY=<sb_publishable_...>
VITE_GOOGLE_CLIENT_ID=<Google Auth Platform Web client ID>
```

`VITE_*` 변수에는 브라우저에 공개 가능한 project URL, publishable key,
Google Web client ID만 넣습니다. Molip OAuth broker client ID/secret은 프런트에
필요하지 않습니다. `service_role`, secret key, database password, Supabase access
token은 넣지 않습니다.

Vercel의 `main` 자동 production 승격은 비활성화합니다. backend workflow 전에
exact main SHA로 미승격 deployment를 준비하고, workflow handoff가 같은 SHA와
deployment ID를 기록한 뒤에만 그 deployment 자체를 승격합니다. 승격 시 재빌드하거나
이전 deployment로 되돌리지 말고 current deployment 재승격 또는 forward-fix로
복구합니다. 상세 순서는 [배포 체크리스트](DEPLOYMENT.md)를 따릅니다.

`.openai/hosting.json`의 Sites project ID는 대체/검증용 구성을 보존합니다. 현재
Sites URL은 www의 source of truth나 production release gate가 아닙니다. Sites로
호스트를 전환하려면 DNS, 법적 문서, Auth redirect, CORS, release workflow를 함께
변경해야 합니다.

## 3. hosted Auth 설정

### 인증 저장소 전환

포커스 세션 동기화 릴리스는 브라우저 Auth 저장소를 버전 분리합니다. 구형 앱과
신형 앱이 같은 refresh token을 번갈아 갱신하거나 서로의 로그아웃을 되돌리는
경합을 차단하기 위해 기존 main·`-code-verifier`·`-user` 값은 v2 저장소로
복사하지 않습니다. v2가 처음 구형 세션을 발견하면 세 값을 먼저 제거하고 구형
BroadcastChannel에 `SIGNED_OUT`을 전송합니다. 캡처한 access token의 local
서버 폐기는 백그라운드 best-effort로 실행하므로 앱 시작이나 새 로그인을
막지 않습니다.

전환 표식은 `required`와 `completed` 두 상태입니다. 유효한 v2 세션이 저장되기
전에는 로그인 화면에서 한 번의 재로그인을 안내하고, 첫 v2 세션 저장과 동시에
`completed`를 남기고 `required`를 제거합니다. 이후 열려 있던 구형 탭이 값을
다시 써도 즉시 폐기할 뿐 같은 안내를 반복하지 않습니다.

지원 브라우저에서는 Web Locks로 v2의 짧은 저장 연산을 직렬화합니다. Web Locks가
없는 서로 독립된 탭 사이에는 localStorage의 원자적 compare-and-set이 없으므로
완전한 상호 배제를 약속하지 않습니다. 대신 공유 session-id tombstone을 쓰기
전후로 확인하고, 저장 직후 자신의 정확한 값만 조건부 제거하며, 사용자·세션
lineage 검사를 통과하지 못한 API 응답을 버립니다. 구형 저장소 폐기는 중복 실행해도
같은 결과가 되는 방식이라 여러 탭이 동시에 시작해도 토큰이 v2로 복원되지 않습니다.

### URL

Dashboard의 **Authentication → URL Configuration**에서 설정합니다.

- **Site URL:** `https://www.molip.app`
- **Redirect URLs:** 일반 로그인용 `https://www.molip.app`을 정확히 등록하고,
  OAuth 동의 중 Google 로그인 복귀용
  `https://www.molip.app/oauth/consent\?authorization_id=*`를 추가 등록. Supabase
  glob의 `?` wildcard와 구분하려고 literal query separator를 `\?`로 escape함
- 로컬 redirect OAuth 검증이 필요할 때만 `http://localhost:3000`과
  `http://127.0.0.1:3000`을 별도로 등록

서로 다른 Vercel preview URL과 custom domain은 서로 다른 origin입니다.
불필요하게 넓은 wildcard는 사용하지 않습니다. `https://molip.app`과
`https://www.molip.app`도 서로 다른 origin이므로 non-www가 www로 이동하는지만
호스팅 계층에서 검사하고 Auth의 canonical origin은 www 하나로 유지합니다.

Supabase의 로그인 후 redirect와 Google provider callback은 서로 다른 값입니다.

| 용도 | 등록 위치 | 운영 값 |
| --- | --- | --- |
| 로그인 완료 뒤 앱으로 복귀 | Supabase URL Configuration | `https://www.molip.app` |
| GPT OAuth 동의 중 Google 로그인 복귀 | Supabase URL Configuration | `https://www.molip.app/oauth/consent\?authorization_id=*` |
| Google이 Supabase로 돌려보내는 callback | Google Authorized redirect URIs | `https://ttxlbrejhfgiqqdgmfpp.supabase.co/auth/v1/callback` |
| 브라우저에서 Google Identity Services 실행 | Google Authorized JavaScript origins | `https://www.molip.app` |

origin에는 path와 trailing slash를 넣지 않고 callback은 위 전체 경로를 정확히
등록합니다.

### Google 로그인

이 프런트는 `VITE_GOOGLE_CLIENT_ID`가 있으면 Google Identity Services의 공식
팝업과 `signInWithIdToken`을 사용하고, 없으면 Supabase redirect OAuth로
fallback합니다.

Google Auth Platform에서 다음을 설정합니다.

- 운영 Web client의 Authorized JavaScript origins에는
  `https://www.molip.app`을 등록
- 운영 Web client의 Authorized redirect URIs에는 Dashboard의 Google provider가
  보여 주는 callback인
  `https://ttxlbrejhfgiqqdgmfpp.supabase.co/auth/v1/callback`을 정확히 등록
- 앱 이름, 로고, 홈페이지, 개인정보처리방침을 브랜딩에 등록
- 로컬 Google 검증은 별도 OAuth client를 권장합니다. 해당 client에
  `http://localhost:3000` origin과
  `http://127.0.0.1:54321/auth/v1/callback` redirect URI를 등록합니다

Hosted Supabase Dashboard에서 다음 provider 계약을 유지합니다.

1. **Authentication → General Configuration**의 **Allow new users to sign
   up**을 켭니다. 이 전역 값을 끄면 Google을 처음 사용하는 사람도 생성되지
   않습니다.
2. **Authentication → Sign In / Providers → Google**을 켜고 운영 Web client의
   Client ID와 Client Secret을 저장합니다.
3. **Authentication → Sign In / Providers → Email**의 **Enable Email
   provider**를 끕니다. 이메일 가입뿐 아니라 비밀번호 로그인, OTP, magic link,
   비밀번호 복구를 운영 진입점에서 함께 제거합니다.
4. Anonymous sign-in과 manual linking은 계속 끕니다.

Dashboard 또는 Management API로 확인할 때 기대 상태는
`disable_signup=false`, `external_google_enabled=true`,
`external_email_enabled=false`입니다.

#### www 인증 설정 검증

1. Supabase URL Configuration의 Site URL과 redirect allowlist가 모두
   `https://www.molip.app`인지 확인합니다.
2. Google Auth Platform의 운영 Web client에서 JavaScript origin이
   `https://www.molip.app`, redirect URI가 Supabase Dashboard에 표시된 hosted
   callback과 글자 단위로 같은지 확인합니다.
3. Vercel의 `VITE_GOOGLE_CLIENT_ID`가 같은 운영 Web client의 ID인지 확인하고
   Edge Function의 `ALLOWED_ORIGINS`에 `https://www.molip.app`이 있는지 확인합니다.
4. 로그아웃된 시크릿 창에서 `https://www.molip.app`을 직접 열고 한 번도 Molip을
   사용하지 않은 Google 계정으로 로그인합니다.
5. 완료 뒤 `window.location.origin`이 `https://www.molip.app`인지, Supabase
   **Authentication → Users**의 새 사용자 identity provider가 `google`인지
   확인합니다.
6. `https://molip.app` 직접 접근은 로그인 UI를 렌더링하기 전에 www로 이동하고,
   email/password·OTP·magic link·recovery 요청은 제공되지 않는지 확인합니다.

### GPT Store OAuth Action

Supabase Auth의 OAuth Server는 사용하지 않고 비활성 상태로 둡니다. 해당 서버의
access token은 일반 Supabase 사용자 세션이어서 GPT Action에 필요한 save-only
권한보다 넓습니다. 대신 `api` Edge Function 안의 Molip broker를 사용합니다.

| 용도 | URL/값 |
| --- | --- |
| Authorization endpoint | `https://www.molip.app/api/v1/oauth/authorize` |
| Token endpoint | `https://www.molip.app/api/v1/oauth/token` |
| Consent page | `https://www.molip.app/oauth/consent?authorization_id=...` |
| Action endpoint | `POST https://www.molip.app/api/v1/gpt/roadmaps` |
| Scope | `roadmap.write` |

GPT Builder와 OpenAPI에는 위 `www.molip.app` URL만 입력합니다. Vercel의 exact
external rewrite가 세 공개 경로를 다음 내부 upstream으로 전달하며, rewrite는
SPA catch-all보다 먼저 평가되어야 합니다.

| Public exact path | Supabase Edge upstream |
| --- | --- |
| `/api/v1/oauth/authorize` | `https://ttxlbrejhfgiqqdgmfpp.supabase.co/functions/v1/api/api/v1/oauth/authorize` |
| `/api/v1/oauth/token` | `https://ttxlbrejhfgiqqdgmfpp.supabase.co/functions/v1/api/api/v1/oauth/token` |
| `/api/v1/gpt/roadmaps` | `https://ttxlbrejhfgiqqdgmfpp.supabase.co/functions/v1/api/api/v1/gpt/roadmaps` |

퍼블리셔 확인 도메인, Action server, OAuth endpoint를 일치시키기 위한 경계입니다.
넓은 `/api/(.*)` rewrite는 만들지 않고 query string과 요청 인증·멱등성 header,
upstream의 `no-store` 응답을 보존합니다. Supabase upstream URL은 deployment health,
로그 상관관계 확인과 장애 진단에만 직접 사용합니다.

1. GPT Builder에서 Action schema를 먼저 저장하고, Builder가 표시한 callback URL을
   글자 단위로 복사합니다. 추측한 ChatGPT URL을 등록하지 않습니다.
2. Supabase Dashboard SQL Editor의 운영자 세션에서 아래 admin-only 함수를 한 번
   실행합니다.

   ```sql
   select public.api_oauth_register_action_client(
     client_name  => 'Molip Roadmap GPT',
     redirect_uri => '<GPT Builder exact callback URL>',
     client_uri   => 'https://www.molip.app',
     logo_uri     => null
   );
   ```

3. 결과의 `client_id`와 일회 표시되는 `client_secret`을 즉시 GPT Builder OAuth
   설정에 입력합니다. secret 원문은 DB에 저장되지 않으며 source, Vercel,
   `VITE_*`, SQL seed, 이슈, 채팅, 로그에 복사하지 않습니다. 분실하면 기존 client를
   `enabled=false`로 폐기하고 새 client를 등록합니다.
4. broker는 등록된 exact HTTPS callback, `response_type=code`, state,
   `scope=roadmap.write`를 검증합니다. GPT가 PKCE를 제공하면 S256만 허용하고
   token 교환에서 verifier를 검증합니다. PKCE 유무와 관계없이 confidential
   client secret은 항상 검증합니다. 공개 authorize 요청은 IP/proxy header를
   신뢰해 식별하지 않습니다. client별 미청구 pending queue는 100개로 제한하고
   초과 시 가장 오래된 미청구 요청만 교체하므로, 공개 client metadata를 아는
   공격자가 client 전체를 429로 잠그지 못합니다. 로그인 사용자가 처음 요청을
   claim하는 동작은 details 조회와 approve/deny 직접 호출 모두 Google
   사용자/client 단위 10회/10분이며 같은 요청 details 재조회는 멱등입니다.
   운영에서는 원문 state·토큰· authorization ID·IP 없이 queue 교체율과 claim 429
   비율만 모니터링합니다.
5. 사용자는 www 동의 화면에서 Google Molip 계정, 요청 client, scope, callback을
   확인하고 허용 또는 거부합니다. 승인 code는 한 번만 사용할 수 있습니다.
6. access/refresh token은 충분한 엔트로피의 opaque 값이며 DB에는 SHA-256 hash만
   남습니다. access token은 원자적 roadmap import 외에는 사용할 수 없고 refresh
   token은 사용할 때마다 회전합니다. grant/client 폐기 또는 만료도 fail-closed로
   검증합니다.
7. 공개 전에 GPT Preview에서 승인·거부, 잘못된 callback/scope/secret, code 재사용,
   optional PKCE, refresh 회전, 실제 저장, 24시간 request ID 재시도를 확인합니다.

Molip 서버는 OpenAI API를 호출하지 않으므로 이 연결에 OpenAI API key나 별도 API
사용료가 필요하지 않습니다. 사용자 ChatGPT 이용 조건과 Supabase/Vercel 트래픽
요금·무료 한도는 별개이므로 운영 사용량 알림을 설정합니다.

Supabase project domain 대신 소유한 auth domain을 표시하려면 Supabase Custom
Domain과 Google OAuth callback을 함께 변경해야 합니다.

### 이메일·SMTP

운영은 Google-only이므로 Email provider를 비활성화하고 custom SMTP를 구성하지
않습니다. Supabase 기본 메일 발송 제한을 늘려 우회하지 않으며 이메일 확인,
magic link와 비밀번호 복구를 제품 기능으로 제공하지 않습니다. Google 가입은
Auth 메일을 발송하지 않으므로 이 제한의 영향을 받지 않습니다.
기본 제한은 생성 가능한 계정 수가 아니라 Auth 메일 발송 rate limit입니다.

`supabase/config.toml`의 `auth.email.enable_signup=true`와
`enable_confirmations=false`는 로컬 Edge E2E 전용입니다. 로컬 Mailpit이 메시지를
가로채므로 외부로 메일을 발송하지 않습니다. 이 값을 hosted 설정과 동기화하거나
운영 정책의 증거로 사용하지 않습니다.

향후 이메일 기반 Auth를 다시 도입한다면 별도 보안 변경으로 처리하고 Email
provider를 켜기 전에 custom SMTP, SPF, DKIM, DMARC, 발신자 평판, link tracking,
Auth rate limit과 비밀번호 복구 시나리오를 검증합니다. SMTP 자격 증명은
Dashboard secret으로만 관리합니다.

## 4. Edge Function 인증과 RLS

보호 경로는 다음 순서로 호출자를 확인합니다.

1. `Authorization: Bearer <JWT>`를 읽고 이 JWT를 담은 Supabase client를
   만듭니다.
2. `auth.getClaims(token)`으로 claims를 검증합니다. `sub`는 UUID이고 `role`과
   `aud`는 `authenticated`여야 합니다.
3. Google-only identity인지 확인하고, `client_id` claim이 있는 OAuth action
   token은 거부합니다.
4. 같은 client로 RPC와 query를 실행합니다. RLS와 `api_*` 함수가 호출자 JWT로
   다시 판단하고, `_molip_require_user()`가 계정과 프로필이 실제로 있는지
   확인합니다.
5. 법률 문서 동의는 동의 게이트(`api_require_current_consent`)가 확인합니다.
   `/auth/me`, `/auth/me/preferences/claim`, `/auth/me/consent`,
   `/oauth/authorization/*`, `/oauth/grants/revoke`, `/push/subscriptions/:id`,
   `DELETE /plans/generation/consent`는 동의 전에도 쓸 수 있어야 하므로 이
   게이트를 거치지 않습니다.

JWT는 탈퇴한 계정보다 오래 남을 수 있으므로 계정이 있는지는 DB가 판정합니다.
오류는 다음과 같이 나눕니다. 4xx는 보고하지 않고, 5xx는 `errorResponse`가
분류와 함께 로그와 Sentry에 남깁니다.

| 상황 | 응답 | 분류 |
| --- | --- | --- |
| 토큰 없음, 서명 오류, 만료 | 401 `unauthorized` | 없음 |
| Google-only가 아닌 세션 | 401 `authentication_provider_not_allowed` | 없음 |
| 탈퇴한 계정에 남은 토큰(`28000 MOLIP_AUTH:`, 아래 이메일 경우 제외) | 401 `unauthorized` | 없음 |
| 계정에 이메일이 없음(`28000 MOLIP_AUTH: Authenticated email is unavailable`, 다시 로그인해도 고쳐지지 않음) | 500 `internal_error` | `database:28000` |
| auth 사용자는 있는데 프로필 행만 없음(`28000 MOLIP_PROFILE_MISSING:`, 옛 문구 `MOLIP_AUTH: Authenticated profile is unavailable` 포함) | 500 `profile_missing` | `database:profile_missing` |
| Auth 일시 장애와 기한 초과 | 503 `authentication_unavailable`, `retry-after: 3` | 기한 초과는 `upstream_timeout` |
| DB·PostgREST 일시 장애(`57014`, `53300`, class `08`, `PGRST000`–`PGRST003`), 전송 실패, 기한 초과 | 503 `unavailable`, `retry-after: 3` | `database:<code>`, `database:fetch_failed`, `upstream_timeout` |

`GET /auth/me`는 프로필 읽기와 동의 상태 RPC를 함께 보냅니다. 둘 다 실패하면
`_molip_require_user()`를 거치는 동의 RPC의 오류가 이깁니다. 웹은
`/auth/me`의 401에서 세션을 정리합니다.

Auth와 PostgREST 호출에는 기한이 있습니다. 값은
`supabase/functions/_shared/upstream-deadline.ts` 한 곳에만 둡니다.

- 요청 예산: 요청을 받은 뒤 12초가 지나면 새 호출을 시작하지 않습니다. 웹의
  요청 제한(`src/api.ts`의 `DEFAULT_REQUEST_TIMEOUT_MS`, 15초)보다 먼저
  503으로 답하기 위한 값이며, `tests/upstream-deadline-contract.test.mjs`가 두
  값을 비교합니다.
- 호출당 기한: 호출 하나는 응답 헤더를 8초까지만 기다립니다.
- 기한을 넘긴 호출은 재시도하지 않습니다. postgrest-js의 GET 재시도도 남은
  예산 안에서만 일어납니다.
- `/plans/generate`의 결과 기록(`complete`)과 할당량 반환(`release`)은 모델
  호출 뒤에 시작하므로 호출당 기한만 받습니다.
- OAuth token 교환(`/oauth/token`, `/mcp/oauth/token`)에는 기한을 두지
  않습니다. DB가 커밋한 뒤에 끊으면 일회용 code가 소비되거나 refresh token
  재사용 감지가 grant 전체를 폐기하기 때문입니다.
- push dispatch는 Supabase client를 쓰지 않고 자체 기한(요청당 5초, 배치
  20초)을 씁니다. 모델 호출(45초)과 Sentry 전송(3초)도 각자의 기한을 씁니다.

기한으로 끊긴 호출의 DB transaction이 취소됐는지는 알 수 없으므로 결과를 모르는
것으로 다룹니다. 대부분의 쓰기는 `Idempotency-Key`로 같은 결과를 재생합니다.
계정 삭제는 RPC 자체의 멱등성에 기대고, 커밋 뒤에 끊긴 OAuth 승인은 사용자가
연결을 다시 시작해야 합니다. MCP 저장은 기한 초과를 `unconfirmed`로 알립니다.

## 브라우저 오류 리포팅

`src/observability.ts`는 SDK 없이 Sentry envelope 또는 임의의 HTTPS 엔드포인트로
클라이언트 오류를 보냅니다. 아래 Vite 변수를 비워 두면 오류는 브라우저 콘솔에만
남고 네트워크 요청은 발생하지 않습니다.

| 변수 | 값 | 비고 |
| --- | --- | --- |
| `VITE_SENTRY_DSN` | Sentry 프로젝트 DSN | 공개 키만 포함하며 secret이 아닙니다 |
| `VITE_ERROR_REPORT_URL` | 리포트를 받을 HTTPS 엔드포인트 | Sentry 대신 또는 함께 사용 |
| `VITE_APP_RELEASE` | 릴리스 식별자(예: git SHA) | 리포트에 태그로 붙습니다 |

리포트에는 오류 이름·메시지·스택 프레임·`source` 태그·쿼리를 제거한 경로만
담습니다. 메시지, 경로, `extra` 문자열의 이메일, UUID, 토큰, 긴 숫자와 큰따옴표
JSON 값은 `[email]`, `[id]` 같은 표시로 가립니다. `extra`의 원시값이 아닌 값은
타입 이름으로 치환하고 문자열은 200자로 자르므로 할 일 제목이나 메모 같은 사용자
내용은 전송되지 않습니다. 세션당 전송 상한과 중복 억제 창이 있어 오류 루프가
사용자 네트워크를 소모하지 않습니다.

## Edge Function 오류 리포팅

`supabase/functions/_shared/error-reporting.ts`는 `errorResponse`가 5xx 또는
예상하지 못한 오류를 기록할 때 같은 필드를 Sentry envelope로 보냅니다. 아래
Function secret이 없으면 아무것도 보내지 않습니다.

| Secret | 값 | 비고 |
| --- | --- | --- |
| `SENTRY_DSN` | Sentry 프로젝트 DSN | HTTPS DSN만 받습니다 |
| `SENTRY_ENVIRONMENT` | 환경 이름 | 기본 `production` |
| `SENTRY_RELEASE` | 릴리스 식별자 | 선택 |

이벤트에는 요청 ID, 메서드, 식별자를 `:id`로 바꾼 경로, 상태, 오류 코드와 분류,
스택 프레임, 처리 시간만 담습니다. 예상하지 못한 오류의 원문 메시지는 DB나
이용자 내용을 인용할 수 있으므로 보내지 않고, `ApiError`의 개발자 작성 메시지도
다시 가린 뒤 보냅니다. 전송은 `EdgeRuntime.waitUntil`로 응답 뒤에 끝나며 실패해도
API 응답에 영향을 주지 않습니다. 켜는 순서는 [운영 문서](OPERATIONS.md)를
따릅니다.

`vercel.json`의 `Content-Security-Policy`는 강제 적용됩니다. 새 리포트 host를
쓰려면 그 origin을 `connect-src`에 먼저 추가해야 하며, 추가하지 않으면 브라우저가
전송을 차단합니다.

`[functions.api] verify_jwt=false`는 보호 API를 익명 공개한다는 뜻이 아닙니다.
Edge gateway의 legacy JWT verifier 대신 함수가 모든 보호 경로에서 다음
절차를 수행합니다.

1. `Authorization: Bearer <JWT>`를 읽습니다.
2. `auth.getClaims(token)`으로 JWT claims를 검증하고 `sub`, 그리고 `role`과
   `aud`가 모두 `authenticated`인지 확인합니다.
3. `app_metadata.provider=google`이고 `providers=[google]`인 Google-only
   identity인지 확인하며 기존 email 또는 혼합 provider 세션은 401로 폐기합니다.
4. 같은 caller JWT를 가진 Supabase client로 RPC와 query를 실행합니다.
5. Postgres RLS가 JWT의 사용자 소유 행만 허용합니다.

일반 웹 API는 `service_role`로 사용자 데이터 접근을 우회하지 않습니다. 예외는
Molip OAuth broker endpoint뿐입니다. broker는 hosted function의 service-role
client로 admin-only RPC를 호출하지만, RPC가 opaque token hash·client·scope·만료·
grant를 검증하고 transaction-local 사용자 claims를 바인딩한 뒤 제한된 roadmap
import만 실행합니다. service-role client로 임의 제품 query를 추가하지 않습니다.

인증 서비스의 일시 장애는 503, 유효하지 않은 자격 증명은 401로 구분합니다.
`getClaims()`와 RLS 중 하나만으로 보호된다고 가정하지 말고 두 계층을 함께
유지합니다.
로컬 Edge E2E는 우회 헤더나 운영 예외를 두지 않고, service role로 disposable
fixture의 `app_metadata`만 Google-only 형태로 설정한 뒤 새 JWT를 발급해 같은
provider 검사를 통과시킵니다.

## 5. CORS와 Function secret

Dashboard의 **Edge Functions → Secrets**에서 다음 값을 설정합니다.

| 이름 | 값 |
| --- | --- |
| `ALLOWED_ORIGINS` | 실제 frontend origin의 쉼표 구분 목록 |

예:

```text
https://www.molip.app,http://localhost:3000
```

origin은 `scheme://host[:port]` 형식으로만 쓰고 path, query, wildcard,
trailing slash를 넣지 않습니다. 인증 요청에 allow-origin `*`를 사용하지
않습니다. 함수의 preflight는 `Authorization`, `apikey`, `Content-Type`,
`Idempotency-Key`를 포함한 실제 요청 헤더를 허용해야 합니다. 허용 메서드는
`GET, POST, PUT, PATCH, DELETE, OPTIONS`이며, `PUT`은 기기 알림 구독
(`PUT /push/subscriptions`)에만 씁니다.

할 일 알림(Web Push)을 켤 때만 `PUSH_REMINDERS_ENABLED`,
`PUSH_VAPID_PUBLIC_KEY`, `PUSH_VAPID_PRIVATE_KEY`, `PUSH_DISPATCH_SECRET`(선택
`PUSH_VAPID_SUBJECT`)을 넣고, 같은 dispatch 비밀과 발송 주소를 Vault에도
둡니다. 형식과 순서는 [PUSH_REMINDERS.md](PUSH_REMINDERS.md)를 따릅니다. 값이
없거나 틀리면 기능은 꺼진 채로 동작합니다. 켜기 전과 Data API 설정을 바꿀 때마다
노출 스키마(대시보드의 Data API 설정과 `supabase/config.toml`의 `[api] schemas`)에
`net`과 `vault`가 없는지 확인합니다. pg_net 대기열에는 dispatch 비밀과 구독
정보가 평문으로 머물고, 로그인할 수 있는 모든 DB 역할이 읽을 수 있으며, `net`을
노출하면 `anon`과 `authenticated`도 읽게 됩니다. 권한 회수로는 막을 수 없습니다.

Hosted Edge Function에는 `SUPABASE_URL`, 공개 키와 예약
`SUPABASE_SERVICE_ROLE_KEY`가 플랫폼 환경 변수로 제공됩니다. broker는 마지막
값을 admin-only OAuth RPC에만 읽습니다. 알림 경로와 내부 발송 경로는 이 값을
읽지 않습니다. 별도의 service-role 값을 생성하거나
Vercel, `VITE_*`, GitHub secret, GPT Builder, 저장소, 로그에 복사하지 않습니다.
로컬 `supabase functions serve`도 CLI가 제공하는 로컬 값만 사용합니다.
비공개 `oauth_action_endpoint_clients`의 `gpt.roadmaps.create` 행은 실제 GPT
Builder에 등록한 confidential client ID를 가리켜야 합니다. 저장 RPC가 access token
grant의 client audience를 이 binding과 비교하므로 다른 `roadmap.write` client의
토큰은 사용할 수 없습니다.

## 6. 현재 task API와 DB 계약

`20260727090000_task_consistency_and_pagination.sql`과
`20260729010000_overnight_and_recurrence_lookahead.sql`,
`20260729011000_today_carryover_pagination.sql`,
`20260729011500_recurrence_upgrade_repairs.sql`,
`20260729012000_active_recurrence_delete_semantics.sql`,
`20260729012500_timer_effective_intents.sql`은 다음 규칙을 DB와 API 양쪽에
반영합니다.

- 일정: `scheduled_date`, `start_time`, `end_time`,
  `end_day_offset=0|1`과 `schedule_input_mode=end_time|duration`을
  저장합니다. 종료 시각이 시작 시각보다 이르면 다음 날(`end_day_offset=1`)로
  정규화하며, duration 입력은 1–1439분 범위에서 종료 시각·날짜 오프셋과
  저장된 `duration_minutes`를 일관되게 계산합니다. 시작·종료 시각이 같으면
  0분/24시간의 의미가 모호하므로 거부합니다.
- 알림 설정: `reminder_enabled`, `reminder_offset_minutes`를 저장합니다. 알림을
  켜려면 계획 날짜와 시작 시각이 필요합니다. 발송은 기본으로 꺼져 있는 Web Push
  알림이 맡습니다([PUSH_REMINDERS.md](PUSH_REMINDERS.md)).
- 반복: `daily|weekly|monthly|yearly`, 간격, 날짜 또는 횟수 종료 조건을
  저장합니다. 저장 직후 시스템 생성 후속 task를 정확히 하나만 선생성하고,
  현재 task를 완료하면 그 후속 task를 활성 항목으로 승격한 뒤 다시 하나만
  보충합니다. 자동 생성 후속 항목은 명시적으로 표시해 반복 규칙 변경 시
  안전하게 다시 계산하되, 사용자가 수정하거나 timer를 연결한 후속 항목은
  자동으로 덮어쓰지 않습니다. 기존 설치를 업그레이드할 때도 아직 완료하지
  않은 반복 task의 누락된 후속 항목을 하나만 보충합니다. 아직 선행 항목이
  완료되지 않은 preview 삭제는 conflict로 거부합니다. 활성 루트 또는 승격된
  occurrence를 삭제하면 반복 종료로 처리해 완료된 선행 링크와 손대지 않은
  미래 preview를 함께 정리하되, 사용자가 편집한 미래 occurrence가 있으면
  암묵적으로 삭제하지 않고 conflict로 보호합니다.
- 낙관적 동시성: task의 모든 변경은 `version`을 증가시킵니다. 수정, 삭제,
  완료 변경은 클라이언트가 읽은 `base_version`을 보내며, 오래된 version은
  conflict로 거부합니다.
- 멱등성: task 생성·수정·삭제·완료와 timer 명령은
  `Idempotency-Key`를 사용합니다. 같은 키와 같은 요청의 재시도는 같은 결과를
  반환하고, 같은 키를 다른 요청에 재사용하면 conflict가 발생합니다.
- 페이지네이션: `GET /tasks`는 `limit` 1–100과 `offset` 또는
  `cursor`를 받고 `tasks`, `has_more`, `next_offset`, `next_cursor`를
  반환합니다. Today 필터의 전날 미완료 야간 일정도 같은 정렬·페이지 후보
  집합에 포함되므로 어떤 페이지도 `limit`을 넘지 않습니다. 전체 목록이
  필요한 클라이언트는 `has_more=false`까지 페이지를 순차 수집합니다.
- timer 일관성: 완료되거나 삭제된 task에는 timer를 시작·재개할 수 없습니다.
  실행 또는 일시정지 중인 task를 완료하면 timer segment 정리, 누적 시간 반영,
  timer stop, task 완료가 하나의 transaction에서 처리됩니다.
- timer 유효 의도: revisioned v3 요청은 `effective_at`과
  `effective_elapsed_seconds`를 항상 함께 보냅니다. `effective_at`은
  start/pause/resume/stop을 누른 의미 시각이며, 서버는 이 시각으로 segment
  경계를 기록합니다. `effective_elapsed_seconds`는 그 시점의 화면 경과 시간으로
  두 값이 어긋난 요청을 거부하는 검증값입니다. 클라이언트는 임의의 로컬 벽시계가
  아니라 최근 `server_now`와 단조 시계의 차이로 `effective_at`을 계산합니다.
  두 필드가 없는 기존 요청은 revisioned v2로 계속 처리하고, 한 필드만 있는
  요청은 validation error로 거부합니다. 최대 5초의 일시적인 미래 추정 오차는
  화면의 정수 경과 초가 나타내는 millisecond 구간과 실제 서버 처리 시각의
  교집합으로 정규화하고, 그 하나의 값으로 검증·누적·segment 저장을 모두
  수행합니다. 5초보다 먼 미래는 거부합니다. 새 start가 같은 사용자의 직전
  `stopped_at`보다 이르면 timer 간 구간 중첩을 막기 위해 거부합니다.

`end_day_offset`을 사용하는 웹 릴리스는 반드시 위 migration과 Edge Function을
먼저 배포한 뒤 배포합니다. 기존 웹은 응답의 추가 필드를 허용하므로 백엔드
우선 배포는 호환되지만, 이전 Edge Function은 새 요청 필드를 허용하지 않습니다.

timer v3 릴리스도 **DB migration → Edge Function → frontend** 순서로
배포합니다. migration은 별도 `api_timer_action_v3` RPC만 추가하므로 기존
3-argument replay RPC와 5-argument v2 RPC가 유지되고, Edge 배포 뒤에도 새
필드가 없는 기존 frontend는 v2를 계속 사용할 수 있습니다.

제품 `api_*` RPC는 `SECURITY DEFINER`이고 `authenticated` 역할에 실행 권한이
있으므로, 로그인한 사용자는 Edge Function을 거치지 않고 PostgREST로 직접 호출할
수 있습니다(OAuth broker 전용 함수는 `service_role`만 실행합니다). 그래서 각
함수가 신원(`_molip_require_user()`), 입력 검증, 소유권을 DB 안에서 다시
검사합니다. 법률 문서 동의는 Edge의 동의 게이트가 먼저 확인하고, 가져오기,
계획 생성, 알림 같은 일부 함수는 DB 안에서도 다시 확인합니다. Google-only
provider 검사도 `_molip_require_google_web_user()`를 쓰는 함수(가져오기, 계획
생성, 알림, OAuth)만 DB에서 다시 확인하고, task, project, timer RPC는
`_molip_require_user()`만 부릅니다. Edge Function의 검사는 1차 방어이며 유일한
경계가 아닙니다. 스키마 변경 뒤에는 `public` schema lint와 pgTAP을 모두
통과해야 합니다.

## 7. 로컬 실행과 검증

Docker를 실행한 뒤 저장소 루트에서 시작합니다.

```bash
npx supabase start --exclude \
  imgproxy,logflare,mailpit,postgres-meta,storage-api,studio,supavisor,vector
npx supabase db reset --local
npx supabase status
```

주요 로컬 포트는 API/Auth/Functions gateway `54321`, Postgres `54322`,
Studio `54323`, SMTP inbox `54324`입니다. 실제 secret을 담은 `.env.local`이나
`supabase/functions/.env`는 커밋하지 않습니다.

로컬 Auth는 운영과 의도적으로 다릅니다. `edge_e2e.mjs`가 disposable
email/password 사용자를 생성하므로 `[auth] enable_signup=true`와
`[auth.email] enable_signup=true`를 유지합니다. 운영 Google-only 정책을
재현한다는 이유로 이 값을 끄면 Auth·Edge·Realtime 통합 검사가 깨집니다.

Database 검사는 제품 schema인 `public`만 lint하고 pgTAP으로 행위 계약을
검사합니다. `focus_states` 변경은 빈 DB뿐 아니라 기존 활성 timer가 있는
이전 schema 위에도 적용해 backfill과 trigger 설치를 확인합니다.

```bash
npx supabase db reset --local --version 20260727120000 \
  --sql-paths fixtures/focus_sync_upgrade.sql
npx supabase migration up --local
npx supabase test db supabase/upgrade-tests/focus_sync_upgrade.test.sql
npx supabase db reset --local
npx supabase db lint --local --schema public --level warning --fail-on warning
npx supabase test db
node supabase/tests/edge_e2e.mjs
```

Edge Function 검사는 고정 Deno 버전으로 재현합니다.

```bash
npx -y deno@2.5.6 fmt --check supabase/functions
npx -y deno@2.5.6 lint supabase/functions
npx -y deno@2.5.6 check \
  supabase/functions/api/index.ts \
  supabase/functions/api/api_test.ts
npx -y deno@2.5.6 test --allow-env \
  supabase/functions/api/api_test.ts
```

## 8. 배포 후 확인

1. `production-smoke-<commit SHA>` artifact가 exact Vercel deployment 승격 뒤
   생성됐는지
2. www origin에서 새 Google 계정의 첫 가입, 재로그인, 로그아웃
3. 로그인 완료 뒤 `https://www.molip.app`으로 복귀하고 non-www 또는 preview
   origin으로 이동하지 않는지
4. Supabase 사용자 identity가 Google이고 이메일·비밀번호, OTP, magic link,
   비밀번호 복구 진입점이 비활성화됐는지
5. 사용자 A와 B의 프로젝트·task·timer·report 데이터 격리
6. task CRUD, 검색·필터, `has_more`를 넘는 다중 페이지 조회
7. 종료 시각 입력과 duration 입력의 동일한 저장 결과
8. 알림 설정 저장·해제와 잘못된 날짜/시각 조합 거부
9. 반복 task 완료 시 다음 occurrence 1회 생성과 종료 조건
10. 동일 task를 두 탭에서 수정했을 때 stale `base_version` conflict와 복구
11. 같은 `Idempotency-Key` 재시도의 동일 응답과 다른 payload 재사용 거부
12. 실행 중 task 완료 시 timer의 원자적 종료와 누적 시간 반영
13. 완료·삭제 task에 timer 시작·재개 거부
14. 같은 계정의 모바일·데스크톱에서 start/pause/resume/stop이 Realtime으로
    반영되고, 재연결·화면 복귀 뒤 canonical revision으로 수렴하는지
15. 두 기기의 동시 start 중 하나만 성공하고, 이전 timer의 stale stop이 새
    timer를 중단하지 못하는지
16. 빠른 pause→resume→stop에서 서버 처리 지연과 관계없이 클릭 시각의 segment
    경계와 화면 경과 시간이 보존되는지
17. 사용자 시간대의 일·주간 경계와 report 집계
18. Function log에 secret, JWT, 개인정보가 기록되지 않는지
19. Database Security Advisor의 RLS와 권한 관련 경고
20. 할 일 알림과 서버 AI 계획 생성을 켜기 전에는 `/health`의
    `push_reminders`와 `plan_generation`이 `false`이고,
    `select jobname from cron.job;`에 `molip-push-dispatch`가 없는지, Data API
    노출 스키마에 `net`과 `vault`가 없는지

공식 참고:

- [Supabase CLI configuration](https://supabase.com/docs/guides/local-development/cli/config)
- [Edge Function secrets](https://supabase.com/docs/guides/functions/secrets)
- [Auth redirect URLs](https://supabase.com/docs/guides/auth/redirect-urls)
- [Custom SMTP](https://supabase.com/docs/guides/auth/auth-smtp)
- [API keys](https://supabase.com/docs/guides/getting-started/api-keys)
- [Edge Function authentication](https://supabase.com/docs/guides/functions/auth)
