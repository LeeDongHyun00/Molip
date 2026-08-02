# Supabase 운영 설정

이 문서는 Molip의 Supabase Auth, Postgres, Edge Function 운영 설정을 설명합니다.
프런트엔드의 source of truth는 Sites이고, production backend 배포의 단일
진입점은 `.github/workflows/supabase.yml`입니다. 계정 비밀번호, access token,
database password, secret key는 저장소에 넣지 않습니다.

## 운영 구조

```text
Sites (React + Vite)
  ├─ Supabase Auth
  ├─ Supabase Edge Function: api
  │    └─ Postgres (호출자 JWT + RLS)
  └─ Supabase Realtime ← focus_states revision

GitHub main HEAD
  └─ exact-SHA undeployed Sites version 준비
       └─ Controlled Backend Release 수동 실행
            └─ quality gates → production 승인
                 └─ DB push → Edge Function deploy
                      └─ prepared Sites version handoff
```

- Supabase project ref: `ttxlbrejhfgiqqdgmfpp`
- Project URL: `https://ttxlbrejhfgiqqdgmfpp.supabase.co`
- API base URL: `https://ttxlbrejhfgiqqdgmfpp.supabase.co/functions/v1/api`
- 프런트엔드 project: `.openai/hosting.json`의 기존 Sites `project_id`

배포된 migration 목록, Edge Function version, 활성 상태는 배포 시점마다
달라지므로 문서에 고정하지 않습니다. Supabase Dashboard의 migration history와
Edge Function deployment history, Sites의 saved version에서 확인합니다.

## 1. 단일 backend 배포 경로

Supabase Dashboard의 **Project Settings → Integrations → GitHub
Integration**은 비활성화합니다. Dashboard integration과 GitHub Actions를 함께
사용하면 같은 migration과 함수를 중복 배포하거나 의도한 DB → Function →
frontend 순서를 우회할 수 있습니다.

GitHub 저장소에서 **Settings → Environments → production**을 만들고, 가능하면
required reviewer와 `main` branch 제한을 설정합니다. 다음 environment secret
세 개를 등록합니다.

| Secret | 얻는 곳 |
| --- | --- |
| `SUPABASE_ACCESS_TOKEN` | Supabase Account → Access Tokens |
| `SUPABASE_PROJECT_ID` | Dashboard URL의 project ref |
| `SUPABASE_DB_PASSWORD` | 프로젝트 생성 때 저장한 database password |

`.github/workflows/supabase.yml`은 merge로 자동 실행되지 않습니다. main HEAD와
동일한 source를 Sites에 push해 undeployed saved version을 먼저 만든 다음,
Actions의 `Controlled Backend Release and Sites Handoff`를 수동 실행합니다.
`release_commit`에는 current main full SHA, `sites_version_id`에는 준비한 opaque
version ID를 그대로 입력합니다.

1. reviewer가 `.openai/hosting.json`의 project, saved version ID, exact SHA,
   undeployed 상태를 Sites에서 직접 확인
2. workflow가 입력 SHA와 current main HEAD 일치 검증
3. exact SHA의 Web·Edge Function·Database·Cross-device Focus Integration
   quality gate
4. production environment 승인
5. production project link와 pending migration dry-run
6. migration 적용과 RPC·테이블 경계의 legacy timer command fail-closed
7. `api` Edge Function 배포
8. 같은 SHA와 Sites version ID의 handoff artifact 생성
9. 준비한 saved version을 Sites로 즉시 production 배포하고 smoke test

세 secret 중 하나라도 없으면 backend release는 성공으로 건너뛰지 않고 배포
전에 실패합니다. DB 적용부터 prepared Sites version 배포까지는 구버전 timer
조작이 409로 실패하는 maintenance window입니다. Dashboard에서 migration이나
함수를 수동 변경하거나 이전 Edge/web로 rollback하지 말고 current v2를 재배포하거나
새 forward migration/코드로 복구합니다.

## 2. Sites 프런트엔드

Sites는 Vite 앱의 production frontend source of truth입니다.

| 항목 | 값 |
| --- | --- |
| Framework | Vite |
| Root | `/` |
| Build | `npm run build` |
| Output | `dist` |
| Project | `.openai/hosting.json`의 기존 `project_id` |
| Node | `22.13.0` 이상 |

Sites 프로젝트에 다음 build 환경 변수를 설정합니다.

```text
VITE_SUPABASE_URL=https://<project-ref>.supabase.co
VITE_SUPABASE_PUBLISHABLE_KEY=<sb_publishable_...>
VITE_GOOGLE_CLIENT_ID=<Google Auth Platform Web client ID>
```

`VITE_*` 변수에는 브라우저에 공개 가능한 project URL, publishable key,
Google Web client ID만 넣습니다. `service_role`, secret key, database password,
Supabase access token은 넣지 않습니다.

Sites 배포는 backend workflow 전에 exact main SHA의 source를 push해 undeployed
version으로 저장합니다. workflow handoff가 같은 SHA와 version ID를 확인한 즉시
그 준비된 version만 production에 배포합니다. 배포 실패 동안 maintenance가
계속되므로 이전 version으로 되돌리지 말고 current version 재배포 또는
forward-fix로 복구합니다. 상세 순서는 [배포 체크리스트](DEPLOYMENT.md)를 따릅니다.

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
- **Redirect URLs:** 현재 프런트엔드가 `redirectTo=window.location.origin`을
  사용하므로 `https://www.molip.app`을 정확히 등록
- 로컬 redirect OAuth 검증이 필요할 때만 `http://localhost:3000`과
  `http://127.0.0.1:3000`을 별도로 등록

서로 다른 Sites deployment URL과 custom domain은 서로 다른 origin입니다.
불필요하게 넓은 wildcard는 사용하지 않습니다. `https://molip.app`과
`https://www.molip.app`도 서로 다른 origin이므로 non-www가 www로 이동하는지만
호스팅 계층에서 검사하고 Auth의 canonical origin은 www 하나로 유지합니다.

Supabase의 로그인 후 redirect와 Google provider callback은 서로 다른 값입니다.

| 용도 | 등록 위치 | 운영 값 |
| --- | --- | --- |
| 로그인 완료 뒤 앱으로 복귀 | Supabase URL Configuration | `https://www.molip.app` |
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
3. Sites의 `VITE_GOOGLE_CLIENT_ID`가 같은 운영 Web client의 ID인지 확인하고
   Edge Function의 `ALLOWED_ORIGINS`에 `https://www.molip.app`이 있는지 확인합니다.
4. 로그아웃된 시크릿 창에서 `https://www.molip.app`을 직접 열고 한 번도 Molip을
   사용하지 않은 Google 계정으로 로그인합니다.
5. 완료 뒤 `window.location.origin`이 `https://www.molip.app`인지, Supabase
   **Authentication → Users**의 새 사용자 identity provider가 `google`인지
   확인합니다.
6. `https://molip.app` 직접 접근은 로그인 UI를 렌더링하기 전에 www로 이동하고,
   email/password·OTP·magic link·recovery 요청은 제공되지 않는지 확인합니다.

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

`[functions.api] verify_jwt=false`는 보호 API를 익명 공개한다는 뜻이 아닙니다.
Edge gateway의 legacy JWT verifier 대신 함수가 모든 보호 경로에서 다음
절차를 수행합니다.

1. `Authorization: Bearer <JWT>`를 읽습니다.
2. `auth.getClaims(token)`으로 JWT claims를 검증하고 `sub`를 확인합니다.
3. `app_metadata.provider=google`이고 `providers=[google]`인 Google-only
   identity인지 확인하며 기존 email 또는 혼합 provider 세션은 401로 폐기합니다.
4. 같은 caller JWT를 가진 Supabase client로 RPC와 query를 실행합니다.
5. Postgres RLS가 JWT의 사용자 소유 행만 허용합니다.

함수는 `service_role`로 사용자 데이터 접근을 우회하지 않습니다. 인증 서비스의
일시 장애는 503, 유효하지 않은 자격 증명은 401로 구분합니다. `getClaims()`와
RLS 중 하나만으로 보호된다고 가정하지 말고 두 계층을 함께 유지합니다.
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
https://<sites-production-host>,http://localhost:3000
```

origin은 `scheme://host[:port]` 형식으로만 쓰고 path, query, wildcard,
trailing slash를 넣지 않습니다. 인증 요청에 allow-origin `*`를 사용하지
않습니다. 함수의 preflight는 `Authorization`, `apikey`, `Content-Type`,
`Idempotency-Key`를 포함한 실제 요청 헤더를 허용해야 합니다.

Hosted Edge Function에는 Supabase URL과 공개 키 관련 기본 환경 변수가
제공됩니다. 별도의 `service_role` 값을 만들거나 저장소에 넣지 않습니다.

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
  켜려면 계획 날짜와 시작 시각이 필요합니다. 이 저장 계약은 브라우저/푸시
  알림 발송 서비스 자체를 포함하지 않습니다.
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

task mutation RPC는 `SECURITY DEFINER`이지만 직접 실행 권한을 공개 역할에
노출하지 않고 Edge Function을 제품 API 경계로 사용합니다. 스키마 변경 뒤에는
`public` schema lint와 pgTAP을 모두 통과해야 합니다.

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

1. www origin에서 새 Google 계정의 첫 가입, 재로그인, 로그아웃
2. 로그인 완료 뒤 `https://www.molip.app`으로 복귀하고 non-www 또는 preview
   origin으로 이동하지 않는지
3. Supabase 사용자 identity가 Google이고 이메일·비밀번호, OTP, magic link,
   비밀번호 복구 진입점이 비활성화됐는지
4. 사용자 A와 B의 프로젝트·task·timer·report 데이터 격리
5. task CRUD, 검색·필터, `has_more`를 넘는 다중 페이지 조회
6. 종료 시각 입력과 duration 입력의 동일한 저장 결과
7. 알림 설정 저장·해제와 잘못된 날짜/시각 조합 거부
8. 반복 task 완료 시 다음 occurrence 1회 생성과 종료 조건
9. 동일 task를 두 탭에서 수정했을 때 stale `base_version` conflict와 복구
10. 같은 `Idempotency-Key` 재시도의 동일 응답과 다른 payload 재사용 거부
11. 실행 중 task 완료 시 timer의 원자적 종료와 누적 시간 반영
12. 완료·삭제 task에 timer 시작·재개 거부
13. 같은 계정의 모바일·데스크톱에서 start/pause/resume/stop이 Realtime으로
    반영되고, 재연결·화면 복귀 뒤 canonical revision으로 수렴하는지
14. 두 기기의 동시 start 중 하나만 성공하고, 이전 timer의 stale stop이 새
    timer를 중단하지 못하는지
15. 빠른 pause→resume→stop에서 서버 처리 지연과 관계없이 클릭 시각의 segment
    경계와 화면 경과 시간이 보존되는지
16. 사용자 시간대의 일·주간 경계와 report 집계
17. Function log에 secret, JWT, 개인정보가 기록되지 않는지
18. Database Security Advisor의 RLS와 권한 관련 경고

공식 참고:

- [Supabase CLI configuration](https://supabase.com/docs/guides/local-development/cli/config)
- [Edge Function secrets](https://supabase.com/docs/guides/functions/secrets)
- [Auth redirect URLs](https://supabase.com/docs/guides/auth/redirect-urls)
- [Custom SMTP](https://supabase.com/docs/guides/auth/auth-smtp)
- [API keys](https://supabase.com/docs/guides/getting-started/api-keys)
- [Edge Function authentication](https://supabase.com/docs/guides/functions/auth)
