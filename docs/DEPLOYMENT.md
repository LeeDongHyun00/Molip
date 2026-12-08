# Molip 배포 체크리스트

현재 공개 production은 `https://www.molip.app`의 Vercel 프런트엔드와
Supabase Auth + Postgres + Edge Function으로 구성됩니다. `.openai/hosting.json`의
Sites 프로젝트는 구성된 대체/검증 대상일 뿐 현재 www 공개 호스트가 아닙니다.
활성 웹 소스는 `src/`와 `supabase/`이며 `apple/`은 별도 프로토타입입니다.

2026-09-22 릴리스 예외: 현재 GitHub 요금제는 environment required reviewer를
지원하지 않아, 저장소 소유자가 대화에서 직접 배포를 승인했습니다. 이번 릴리스는
그 승인과 owner-only `workflow_dispatch`를 승인 단계로 사용합니다. `main` 제한,
필수 CI, exact-SHA 검증, DB → Edge → 웹 수동 승격 및 후속 smoke는 유지합니다.
이 예외는 GitHub의 required-reviewer 보호가 활성화됐다는 뜻이 아닙니다.
실행 증거는 `gpt-store/molip-roadmap/DEPLOYMENT_2026-09-22.md`에 기록합니다.

## 배포 흐름

```text
GitHub PR ──→ Web + Edge + Database + cross-device integration quality gates

GitHub main HEAD
  └─ exact source로 미승격 Vercel deployment 준비
       └─ 소유자가 backend_handoff 수동 실행
            └─ exact-SHA quality gates
                 └─ Supabase Postgres migration
                      └─ Supabase api Edge Function
                           └─ Vercel handoff 확인
                                └─ 준비한 deployment만 www로 승격
                                     └─ 소유자가 post_promotion_smoke 수동 실행
                                          └─ public JSON failure gate

Browser ──→ Supabase Auth
Browser ──→ /functions/v1/api/api/v1/... ──→ Postgres (user JWT + RLS)
ChatGPT ──→ Molip OAuth broker ──→ opaque token ──→ /api/v1/gpt/roadmaps
```

`.github/workflows/supabase.yml`이 유일한 production backend 배포 경로이며
`workflow_dispatch`로만 실행합니다. merge만으로 production을 바꾸지 않습니다.
Supabase Dashboard GitHub Integration과 Vercel의 `main` 자동 production 승격은
끕니다. 동일 main SHA의 Vercel deployment를 먼저 준비하되 www로 승격하지 않고,
소유자가 실행한 workflow의 DB → Function 단계가 성공한 직후 그 deployment만 수동
승격합니다. 같은 SHA와 deployment ID로 post-promotion 단계를 다시 dispatch하고
public www smoke artifact가 생성되어야 release를 완료로 봅니다.

2026-07-29 포커스 동기화 릴리스에만 해당하던 재로그인, maintenance window,
rollback 제한은 [릴리스 기록](releases/2026-07-29-focus-sync.md)에 있습니다.

## 사용자 개입이 필요한 항목

- [ ] Supabase project가 `ttxlbrejhfgiqqdgmfpp`인지 확인
- [ ] Dashboard에서 실제 Region이 Tokyo (`ap-northeast-1`)인지 확인
- [ ] Supabase Dashboard GitHub Integration 비활성화
- [ ] GitHub `production` environment에 `main` 제한 설정(required reviewer를
      둘지는 저장소 소유자가 결정)
- [ ] `SUPABASE_ACCESS_TOKEN`, `SUPABASE_PROJECT_ID`, `SUPABASE_DB_PASSWORD`
      secret 설정
- [ ] GitHub Actions secret `VERCEL_ACCESS_TOKEN`, `VERCEL_PROJECT_ID` 설정 및
      team 소유 project면 `VERCEL_TEAM_ID`도 설정
- [ ] Branch protection에서 PR의 모든 CI check를 required로 설정
- [ ] Vercel의 `main` 자동 production 승격을 비활성화하고 수동 승격 경로 확인
- [ ] main HEAD와 동일한 source로 미승격 Vercel deployment 준비
- [ ] Vercel deployment ID·source commit과 full main SHA를 글자 단위로 대조
- [ ] Vercel Production/Preview 환경 변수 값을 production 계약과 일치시킴
- [ ] `.openai/hosting.json`의 Sites 프로젝트가 현재 www 호스트가 아님을 확인
- [ ] hosted Auth의 전역 **Allow new users to sign up** 활성화
- [ ] Google provider 활성화와 운영 Client ID·Client Secret 저장
- [ ] Email provider 자체 비활성화와 anonymous·manual linking 비활성화
- [ ] Auth Site URL과 Redirect URL을 `https://www.molip.app`으로 설정
- [ ] Google 로그인 복귀용 Redirect URL에
      `https://www.molip.app/oauth/consent\?authorization_id=*`를 추가
- [ ] Google Authorized JavaScript origin을 `https://www.molip.app`으로 설정
- [ ] Google Authorized redirect URI를 hosted Supabase callback과 정확히 대조
- [ ] Google-only 정책에서는 custom SMTP를 사용하지 않음을 확인
- [ ] Edge Function secret `ALLOWED_ORIGINS` 설정
- [ ] 서버 AI 계획 생성을 쓸 때만 GitHub `production` environment secret
      `CLAUDE_API`에 Anthropic API 키 설정. 배포 workflow가 Edge Function secret
      `ANTHROPIC_API_KEY`로 동기화하며, 기능은 `PLAN_GENERATION_ENABLED=true`
      전까지 꺼져 있음 (`docs/PLAN_GENERATION.md`)
- [ ] `PLAN_GENERATION_ENABLED=true` 전에 새 처리방침·약관 개정이 시행되어
      `currentLegalVersion`(`src/legal.ts`)과 `_molip_current_legal_version()`이
      새 버전인지, 서버 AI 동의 문구를 네 언어 모두 고치고(지금 ko·ja·zh-CN은
      목표 원문을 저장하지 않는 주체가 몰입이라고 밝히지 않음)
      `_molip_plan_generation_consent_version()`을 올리는 새 migration을
      배포했는지 확인
- [ ] 할 일 알림을 쓸 때만, 처리방침·약관 개정 시행 뒤 Data API 노출
      스키마(`supabase/config.toml`의 `[api] schemas`와 대시보드의 Data API
      설정)에 `net`과 `vault`가 없는지 확인하고, 운영자 기기에서
      `node scripts/generate-push-keys.mjs`로 만든 값을 Edge Function secret
      `PUSH_VAPID_PUBLIC_KEY`, `PUSH_VAPID_PRIVATE_KEY`, `PUSH_DISPATCH_SECRET`과
      Vault `molip_push_dispatch_url`, `molip_push_dispatch_secret`에 넣고
      `_molip_set_push_dispatch(true)` 뒤 마지막으로
      `PUSH_REMINDERS_ENABLED=true` 설정 (`docs/PUSH_REMINDERS.md`)
- [ ] 프런트 호스트에 `VITE_SUPABASE_URL` 설정
- [ ] 프런트 호스트에 `VITE_SUPABASE_PUBLISHABLE_KEY` 설정
- [ ] 프런트 호스트에 운영 OAuth client의 `VITE_GOOGLE_CLIENT_ID` 설정
- [ ] Supabase 자체 OAuth Server가 비활성 상태인지 확인
- [ ] GPT Builder가 표시한 callback과 정확히 일치하는 Molip broker client를
      `api_oauth_register_action_client`로 한 번 등록
- [ ] 등록 결과의 client secret을 GPT Builder에 즉시 옮긴 뒤 재표시·로그·저장소
      복사를 하지 않음
- [ ] GPT Preview에서 authorization code, opaque access/refresh token 회전,
      scope `roadmap.write`, 실제 원자적 저장과 멱등 재시도를 검증
- [ ] 기존 이메일 전용 테스트 사용자의 데이터 필요 여부 확인 후 Auth user 삭제
- [ ] Docker 환경에서 public schema lint, pgTAP, Auth·Edge·Realtime E2E 통과
- [ ] workflow 배포 뒤 migration/Edge deployment history와 commit SHA 대조
- [ ] www 승격 뒤 같은 SHA·deployment ID로 `post_promotion_smoke` 통과 및
      `production-smoke-<commit SHA>` artifact 확인

각 Dashboard 클릭 경로와 값 형식은 [SUPABASE.md](SUPABASE.md)를 따릅니다.
체크 상태는 환경마다 다르므로 저장소 문서에 배포 완료를 미리 표시하지 않습니다.

## 배포 전 검사

`.github/workflows/quality-gates.yml`은 다음 네 job을 항상 모두 성공시켜야 합니다.

1. Web: Node 의존성 고정 설치, lint, test, build
2. Edge Function: Deno format, lint, type-check, unit test
3. Database: 기존 활성 timer fixture 위 upgrade/backfill 검증, 빈 Postgres
   재적용, `public` schema lint, pgTAP
4. Cross-device Focus Integration: Auth·Edge·Postgres·Realtime을 함께
   실행해 revision CAS, 레거시 command fail-closed, 실제 `focus_states` 변경 전달 검증

Docker가 있는 로컬 환경에서 같은 검사를 재현하려면:

```bash
npx supabase start --exclude \
  imgproxy,logflare,mailpit,postgres-meta,storage-api,studio,supavisor,vector
npx supabase db reset --local --version 20260727120000 \
  --sql-paths fixtures/focus_sync_upgrade.sql
npx supabase migration up --local
npx supabase test db supabase/upgrade-tests/focus_sync_upgrade.test.sql
npx supabase db reset --local
npx supabase db lint --local --schema public --level warning --fail-on warning
npx supabase test db
node supabase/tests/edge_e2e.mjs

npm ci
npm run lint
npm test
npm run build
```

Edge Function 정적 검사와 단위 테스트:

```bash
npx -y deno@2.5.6 fmt --check supabase/functions
npx -y deno@2.5.6 lint supabase/functions
npx -y deno@2.5.6 check \
  supabase/functions/api/index.ts \
  supabase/functions/api/api_test.ts
npx -y deno@2.5.6 test --allow-env \
  supabase/functions/api/api_test.ts
```

확인 사항:

- migration이 빈 DB에 순서대로 적용됨
- 모든 사용자 테이블에 RLS와 사용자 소유 정책이 있음
- 사용자당 활성 타이머 1개 제약이 DB에서 보장됨
- build output에 `.env`, access token, DB password, secret/service-role key가 없음
- `VITE_*`에는 project URL, publishable key, Google Web client ID처럼 브라우저에
  공개 가능한 값만 있음

## GitHub Actions backend release

main HEAD를 확정한 뒤 그 exact SHA로 Vercel deployment를 만들되 www에는 아직
승격하지 않습니다. 그 다음 Actions에서
`Controlled Backend Release, Vercel
Handoff, and Smoke`를 main ref로 수동
실행합니다. 첫 dispatch의 `release_phase`는 `backend_handoff`,
`release_commit`은 현재 main의 full SHA, `vercel_deployment_id`는 준비한
`dpl_...` ID이며 `promotion_confirmation`은 비워 두고 `handoff_run_id`도 비워
둡니다. workflow는 SHA가 현재 main HEAD와 정확히 일치하는지 확인하고 quality
gate를 실행합니다. dispatch와 재실행 actor도 repository owner와 정확히 같아야
하며 main 이외의 workflow ref는 시작 단계에서 거부됩니다. production
environment에는 지금 required reviewer가 없어 quality gate가 끝나면 승인 대기
없이 DB·Edge job이 시작됩니다. 승인 단계는 저장소 소유자가 직접 실행하는 두 번의
dispatch(`backend_handoff`, `post_promotion_smoke`)이므로 Vercel deployment의
Source commit·ID·미승격 상태는 첫 dispatch 전에 소유자가 직접 대조합니다.
reviewer를 둘지는 소유자가 정할 일로 남아 있습니다. workflow도 고정된
`https://api.vercel.com/v13/deployments/{id}` API를 Bearer token으로 조회해
deployment ID, `VERCEL_PROJECT_ID`, `READY`, `gitSource.sha`가 입력 SHA와 모두
일치하는지 확인합니다. team 소유 project는 `VERCEL_TEAM_ID` query parameter가
필요합니다. API token이나 응답 원문은 출력·artifact에 기록하지 않습니다. 세
Supabase secret 또는 필요한 Vercel secret 중 하나라도 없으면 적용 전에
실패합니다.

workflow의 직렬 순서:

1. exact main SHA와 준비된 Vercel deployment ID 형식·official API의
   project/READY/source-SHA 검증
2. exact SHA의 quality gate
3. `production` environment의 DB·Edge job 시작 — required reviewer가 없어
   대기하지 않음(승인은 저장소 소유자의 dispatch)
4. production project link와 pending migration dry-run
5. migration 적용
6. `api` Edge Function 배포
7. 같은 SHA와 Vercel deployment ID의 handoff artifact 생성
8. 준비한 deployment만 Vercel에서 production으로 승격
9. 같은 workflow를 `post_promotion_smoke`, 같은 SHA·ID, 성공한
   `backend_handoff`의 workflow run ID,
   `promotion_confirmation="PROMOTED <같은 dpl_...>"`로 다시 dispatch
10. 해당 run의 `vercel-handoff-<commit SHA>` artifact를 내려받아 provider·SHA·
    deployment ID가 입력과 같은지 자동 대조
11. fixed Vercel API로 `www.molip.app`이 exact deployment ID·project·source
    SHA로 해석되는지 검증한 뒤 무자격 GPT 저장 401 JSON, malformed authorize 4xx
    JSON, malformed token 4xx JSON과 `no-store`·`nosniff`를 자동 확인
12. `production-smoke-<commit SHA>` artifact 확인

post-promotion job은 smoke 전에 고정된 Vercel API v13 deployment lookup으로
`www.molip.app` alias가 handoff deployment ID, configured project, `READY`,
exact `gitSource.sha`를 가리키는지 다시 확인합니다. 이 lookup은 redirect를
허용하지 않고 Vercel access token을 로그·artifact에 남기지 않습니다. 이어지는
공개 probe는 Authorization, Cookie, 사용자 식별자·입력, OAuth client 정보나
secret을 보내지 않고 body도 `{}` 또는 `grant_type=invalid`뿐입니다. redirect는
따라가지 않으며 200 HTML, 3xx, 5xx, JSON이 아닌 SPA shell, 기대한 오류 code가
아닌 응답은 모두 release 실패입니다. 로컬에서 같은 public 경계를 확인하려면
`node scripts/smoke-public-gpt-api.mjs`를 실행합니다.

DB 적용부터 준비한 deployment 승격까지는 www와 열려 있는 탭의 이전 웹 코드가 새
DB와, 6단계 뒤에는 새 `api` Edge Function을 호출합니다. 승격 전에 연 탭은 승격
뒤에도 새로고침할 때까지 이전 코드로 동작합니다. 이 사이 기존 탭에서 무엇이
실패하는지는 릴리스의 DB·API 변경이 이전 웹과 호환되는지에 따라 다릅니다.
2026-07-29 포커스 동기화 릴리스에서는 구버전 timer 조작이 의도적으로 실패하는
maintenance window가 생겼고, 그 내용은
[릴리스 기록](releases/2026-07-29-focus-sync.md)에 있습니다.

배포 후 확인:

1. migration history에 해당 커밋의 새 migration이 기록됨
2. Edge Functions의 `api` deployment가 해당 release 시각에 생성됨
3. `vercel-handoff-<commit SHA>` gate artifact가 Edge Function 이후 생성됨
4. `production-smoke-<commit SHA>` artifact가 www 승격 이후 생성됨
5. 함수 endpoint가 `https://<project-ref>.supabase.co/functions/v1/api`
6. 함수 설정의 legacy JWT verification이 꺼져 있음
7. 함수 내부 인증 실패가 제품 API 형식의 401을 반환함
8. Function secret에 exact `ALLOWED_ORIGINS`가 있음

`verify_jwt=false`는 gateway의 legacy 검사를 끄는 설정일 뿐입니다. 함수는 보호
경로마다 Supabase Auth `getClaims()`로 JWT claims를 검증하고, 같은 caller
JWT로 query/RPC를 실행해 RLS를 적용합니다.

## 프런트 배포 — Vercel

| 항목 | 값 |
| --- | --- |
| Framework | Vite |
| Root | `/` |
| Build | `npm run build` |
| Output | `dist` |
| Node | `22.13.0` 이상 |
| Canonical URL | `https://www.molip.app` |
| Production trigger | 소유자가 실행한 backend release 직후 준비된 deployment 수동 승격 |

Production 환경 변수:

```text
VITE_SUPABASE_URL=https://<project-ref>.supabase.co
VITE_SUPABASE_PUBLISHABLE_KEY=<sb_publishable_...>
VITE_GOOGLE_CLIENT_ID=<Google Auth Platform Web client ID>
```

Vercel 환경 변수는 저장소나 GitHub secret이 아니라 Vercel Project Settings에서
관리합니다. main HEAD의 exact SHA로 deployment를 준비하되 production alias를
붙이지 않습니다. 수동 backend workflow에는 그 full SHA와 immutable deployment
ID를 그대로 입력합니다. handoff artifact의 두 값이 일치한 뒤 준비된 deployment
자체를 승격합니다. 승격 시 재빌드하거나 다른 SHA/deployment를 대신 쓰지 않습니다.

`.openai/hosting.json`은 이미 구성된 Sites 프로젝트를 보존하기 위한 메타데이터입니다.
현재 `www.molip.app`의 DNS·production 배포는 Vercel이 담당하므로 Sites version을
만들거나 배포하는 작업은 이 release workflow의 필수 단계가 아닙니다. 향후 호스트를
Sites로 바꾸려면 DNS, 법적 문서의 수탁자 표기, CORS, Auth redirect, release gate를
한 릴리스에서 함께 변경하고 별도 검증합니다.

## Auth와 CORS

- Auth Site URL과 일반 앱 복귀 Redirect URL은 `https://www.molip.app`입니다.
- OAuth 동의 중 Google 로그인 복귀를 위해 Redirect URL allowlist에
  `https://www.molip.app/oauth/consent\?authorization_id=*`를 추가합니다. Supabase
  glob에서 `?`는 wildcard이므로 `\?`로 literal query separator를 고정합니다.
  origin, path와 query 이름을 고정하고 제한된 ID 값만 허용하기 위한 패턴입니다.
- 운영 전역 signup은 켜 Google 첫 로그인이 사용자를 만들 수 있게 합니다.
- Google provider만 켜고 Email provider, anonymous sign-in, manual linking은
  끕니다. Google-only 운영에는 custom SMTP를 설정하지 않습니다.
- Google 운영 Web client의 Authorized JavaScript origins에는
  `https://www.molip.app`을 등록합니다.
- Google Authorized redirect URIs에는
  `https://ttxlbrejhfgiqqdgmfpp.supabase.co/auth/v1/callback`을 정확히 등록합니다.
- Supabase 로그인 후 앱 복귀 URL과 Google이 Supabase로 보내는 provider callback을
  서로 혼동하지 않습니다.
- `ALLOWED_ORIGINS`는 `scheme://host[:port]` 형식의 정확한 origin 목록입니다.
- Production `ALLOWED_ORIGINS`에는 `https://www.molip.app`을 포함하고 non-www,
  preview URL은 실제로 별도 지원할 때만 명시적으로 추가합니다.
- Edge Function은 `OPTIONS` preflight를 처리하고 `Authorization`, `apikey`, `Content-Type`, `Idempotency-Key` 등 실제 요청 헤더를 허용해야 합니다.
- allow-origin `*`와 인증 요청을 조합하지 않습니다.
- publishable key는 공개 가능하지만 사용자 데이터 권한을 부여하지 않습니다. JWT와 RLS가 반드시 함께 적용되어야 합니다.

## GPT Store OAuth broker

GPT Action에는 Supabase Auth access token을 직접 발급하지 않습니다. Molip Edge
Function의 첫-party broker가 authorization code와 불투명 access/refresh token을
발급하며, DB에는 client secret·code·token 원문 대신 SHA-256 hash만 저장합니다.
허용 scope는 `roadmap.write` 하나이고 opaque access token은
`POST /api/v1/gpt/roadmaps`의 원자적 import에만 사용할 수 있습니다.

GPT Builder에 입력할 값:

| 항목 | 값 |
| --- | --- |
| Authorization URL | `https://www.molip.app/api/v1/oauth/authorize` |
| Token URL | `https://www.molip.app/api/v1/oauth/token` |
| Action server | `https://www.molip.app/api/v1` |
| Scope | `roadmap.write` |
| Client authentication | confidential client secret |

GPT와 GPT Store 심사자에게 Supabase project URL을 노출하지 않습니다. `vercel.json`은
위 authorize/token 경로와 `/api/v1/gpt/roadmaps`를 다음 Supabase Edge upstream의
같은 버전 경로로 exact rewrite하고, 이 규칙을 SPA catch-all보다 앞에 둡니다.

```text
https://ttxlbrejhfgiqqdgmfpp.supabase.co/functions/v1/api/api/v1/...
```

넓은 `/api/(.*)` proxy를 만들지 말고 공개 GPT 계약의 세 경로만 전달합니다.
query string, `Authorization`, `Content-Type`, `Idempotency-Key`를 보존하고 OAuth
응답의 `Cache-Control: no-store`를 덮어쓰지 않습니다. OpenAPI `servers`, OAuth
설정, GPT Builder 모두 `www.molip.app` 주소만 사용해야 퍼블리셔 도메인과
Action/OAuth 도메인이 일치합니다. upstream 주소는 배포 health와 운영 진단에만
사용합니다.

먼저 GPT Action schema를 저장해 Builder가 callback URL을 표시하게 한 뒤, 그 값을
글자 단위로 복사하여 Supabase Dashboard SQL Editor에서 다음 service-role 전용
등록 함수를 한 번 호출합니다.

```sql
select public.api_oauth_register_action_client(
  client_name  => 'Molip Roadmap GPT',
  redirect_uri => '<GPT Builder가 표시한 exact callback URL>',
  client_uri   => 'https://www.molip.app',
  logo_uri     => null
);
```

결과의 `client_id`와 `client_secret`을 즉시 GPT Builder에 입력합니다. secret은
이 응답에서만 원문으로 보이고 DB에는 hash만 남으므로 분실하면 기존 client를
비활성화하고 새로 등록합니다. SQL 결과를 문서·이슈·로그에 붙여 넣거나 secret을
Vite 변수에 넣지 않습니다. callback은 등록 행의 exact HTTPS URI와 완전히 같아야
하며, callback이 바뀌면 새 client를 등록합니다. PKCE가 전달되면 S256 verifier를
검증하지만 confidential client 인증은 항상 필요합니다.

Edge Function은 hosted Supabase가 예약 환경 변수로 제공하는
`SUPABASE_SERVICE_ROLE_KEY`를 broker RPC에만 사용합니다. 이를 별도의 Vercel
변수, `VITE_*`, GitHub secret, GPT Builder, 로그에 복사하지 않습니다. 일반 웹
경로는 사용자 JWT와 RLS를 유지하며, broker 토큰 원문은 로그에 남기지 않습니다.
비공개 `oauth_action_endpoint_clients`의 `gpt.roadmaps.create` 행은 GPT
Builder와 동일한 Molip Roadmap GPT confidential client ID를 가리켜야 합니다.
Action import는 토큰의 발급 client와 이 binding이 일치할 때만 허용하므로, 동일
scope를 가진 다른 client 토큰도 거부됩니다.

`/oauth/authorize`는 pre-login 경로라 공개 client ID와 exact callback만으로
접근할 수 있습니다. 출처 IP나 `X-Forwarded-For`를 사용자 identity로 신뢰하지
않습니다. 대신 client별 미청구 pending 요청을 미리 등록한 client는 최대 100개,
metadata client는 최대 500개로 유지하고, 초과 시 가장 오래된 미청구 요청만 새
요청으로 교체합니다. metadata client는 이후 Edge 릴리스가 이 방식을 켠 뒤에만
생깁니다. 로그인 사용자가 이미 연 요청과
승인·거부· 사용된 요청은 anonymous traffic으로 제거하지 않습니다. signed-in
Google 사용자가 처음 consent 요청을 claim하는 동작은 details 조회뿐 아니라
approve/deny RPC를 직접 호출하는 경우에도 client별 사용자당 10분에 10회로
제한하며, 이미 claim한 요청의 details 재조회는 추가 횟수를 소비하지 않습니다.
Supabase 자체 OAuth Server는 이 구성에서 사용하지 않고 비활성 상태로 둡니다.

Molip 서버는 OpenAI API를 호출하지 않으므로 이 기능에 OpenAI API key나 별도
API 사용료가 필요하지 않습니다. 다만 사용자는 자신의 ChatGPT 이용 조건·한도를
따르며, Molip 운영자는 트래픽에 따라 Supabase/Vercel 요금 또는 초과 사용 비용이
발생할 수 있으므로 각 서비스의 사용량 알림과 한도를 설정합니다.

## 배포 후 기능 점검

1. 시크릿 창의 www origin에서 새 Google 사용자의 첫 가입·로그인·로그아웃
2. 로그인 뒤 www origin으로 복귀하고 Google identity로 저장되는지
3. 이메일·비밀번호, OTP, magic link와 비밀번호 복구가 비활성화됐는지
4. 두 사용자 데이터 격리
5. 프로젝트와 할 일 CRUD·완료 취소
6. 종료 시각과 duration 입력의 계획 시각·예상 시간 일관성
7. 알림 필요 여부·오프셋 저장과 잘못된 조합 거부
8. 반복 일정 완료 시 다음 task 1회 생성과 종료 조건
9. 두 탭 동시 수정의 stale `base_version` 충돌과 복구
10. mutation 재시도의 `Idempotency-Key` 멱등성과 잘못된 재사용 거부
11. 100개를 넘는 task 목록의 `has_more`·`next_offset` 페이지 수집
12. 실행 중 task 완료 시 timer segment·누적 시간·stop의 원자적 반영
13. 완료·삭제 task에 timer 시작·재개 거부
14. 오늘 보기와 IANA 시간대 날짜 경계
15. 중요 업무 Top 4 후보·정렬
16. 동시 타이머 시작 경쟁
17. countdown, pause/resume/stop 누적 시간과 탭 제목
18. 새로고침·백그라운드 후 타이머 복구
19. 일간·주간·월간 집계
20. HTTPS Chrome/Edge Document PiP
21. Safari/Firefox 페이지 내 펫 fallback
22. GPT OAuth 동의 화면의 등록 client·계정·`roadmap.write`·callback 표시와 거부
23. GPT Preview의 code 1회 사용, optional S256 PKCE, opaque token 회전·폐기
24. GPT 저장의 원자성, 24시간 멱등 재시도, Molip에서 실제 프로젝트·할 일 확인
25. 켜기 전에는 `/health`의 `push_reminders`·`plan_generation`이 `false`이고
    SQL 편집기의 `select jobname from cron.job;`에 `molip-push-dispatch`가 없음.
    켠 뒤에는 본인 기기로 할 일 알림 1건 수신. 꺼져 있어도 기기 알림 끄기와 서버
    AI 동의 철회는 동작

## 롤백과 운영

- 복구 방법은 릴리스마다 정해 기록합니다. 직전 Vercel/Edge deployment로 되돌릴
  수 있는지는 그 릴리스의 migration과 API 변경에 따라 다릅니다. 다만 2026-07-29
  포커스 동기화 릴리스의 timer revision 전환 이전 Vercel/Edge는 fresh timer
  command를 보낼 수 없으므로 어느 릴리스에서도 rollback 대상이 아닙니다. 그
  릴리스의 rollback 제한은 [릴리스 기록](releases/2026-07-29-focus-sync.md)에
  있습니다.
- migration은 이미 적용된 파일을 수정하지 않고 새 forward migration으로 복구합니다.
- release가 DB 또는 Edge 단계 이후 실패하면 원인 수정 후 같은 workflow를
  재실행하거나 forward-fix합니다. DB push는 이미 적용된 migration을 다시 만들지
  않습니다.
- post-promotion smoke가 실패하면 먼저 www alias가 handoff의 exact deployment를
  가리키는지 확인합니다. smoke는 www가 그 exact deployment로 해석될 때만
  통과하므로 다른 deployment를 승격하거나 재빌드해서는 통과시킬 수 없습니다.
  이전 deployment로 되돌릴지는 그 릴리스가 기록한 복구 방법을 따르고, 되돌리지
  않으면 같은 current deployment 재승격 또는 새 forward-fix를 거친 뒤 smoke
  phase를 같은 값으로 다시 실행합니다.
- 운영 플랜에는 Supabase 자동 백업과 PITR이 없습니다. 대신
  `.github/workflows/backup.yml`이 매일 암호화 백업을 만들어 7일 보관하고, 빈
  로컬 DB에 복원해 행 수까지 확인합니다. 설정과 복원 절차는
  [운영 문서](OPERATIONS.md)를 따릅니다.
- release job은 migration 직전 schema·role snapshot(`schema-before-<commit>`
  artifact, 30일 보관)을 따로 남기므로, 함수·정책·권한이 깨진 경우 그 파일로
  복구 SQL을 만들 수 있습니다. 이 snapshot은 행 데이터를 포함하지 않습니다.
- 기존 행을 바꾸거나 지우는 migration을 배포하기 전에는 Database Backup
  workflow를 수동 실행해 "Restore verified"를 확인한 뒤 배포합니다. 평문 데이터
  dump는 artifact, 저장소, 공유 드라이브에 올리지 않습니다. 운영자가 직접
  export를 떠야 할 때는 운영자 관리 기기에만 두고, 데이터 보유·파기 기준
  (`docs/DATA_RETENTION.md`)에 맞춰 시험이 끝나면 삭제합니다.

  ```bash
  supabase link --project-ref "$SUPABASE_PROJECT_ID"
  supabase db dump --linked --data-only -f molip-data-$(date +%Y%m%dT%H%M%SZ).sql
  ```

- 할 일 알림을 급히 멈출 때는 SQL 편집기에서
  `select public._molip_set_push_dispatch(false);`를 실행한 뒤
  `PUSH_REMINDERS_ENABLED=false`로 바꿉니다. 서버 AI 계획 생성은
  `PLAN_GENERATION_ENABLED=false`로 멈춥니다. 잠시 멈출 때는 여기까지이고, 기능을
  아주 접을 때는 저장된 구독(`delete from public.push_subscriptions;`, 전송 기록은
  연쇄 삭제)과 서버 AI 동의·초안도 지웁니다. 어느 쪽이든 기기 알림 끄기
  (`DELETE /push/subscriptions/:id`)와 서버 AI 동의 철회
  (`DELETE /plans/generation/consent`)는 계속 동작하며, 철회는 그 이용자의 초안도
  바로 지웁니다. 자세한 SQL, 복원 뒤 다시 켜는 절차, 비밀 교체, pg_net 대기열
  노출 대응은 [할 일 알림 문서](PUSH_REMINDERS.md)와
  [서버 AI 계획 생성 문서](PLAN_GENERATION.md)를 따릅니다.
- Supabase Auth logs, Edge Function logs, Postgres logs, Security Advisor를 확인하되 JWT·키·개인정보를 로그에 남기지 않습니다.
- OAuth abuse 모니터링은 원문 `state`, authorization ID, client secret, IP를 수집하지
  않고 `/oauth/authorize` 요청량·미청구 queue 교체율과 authenticated consent claim의
  429 비율만 집계합니다. queue 교체율 또는 사용자별 429가 급증하면 client 비활성화,
  Edge/CDN의 platform-native volumetric protection, incident review 순서로 대응합니다.
- Google-only 동안 Email provider와 custom SMTP를 계속 끄고, 이메일 Auth를
  재도입하는 변경에서만 SMTP·발신 도메인·Auth email rate limit을 함께 검토합니다.
- Auth/Function rate limit, 예산 알림, 백업 보존 정책을 확인합니다.
