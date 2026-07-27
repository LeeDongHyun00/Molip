# Supabase 운영 설정

이 문서는 Molip의 Supabase Auth, Postgres, Edge Function 운영 설정을 설명합니다.
프런트엔드의 source of truth는 Sites이고, production backend 배포의 단일
진입점은 `.github/workflows/supabase.yml`입니다. 계정 비밀번호, access token,
database password, secret key는 저장소에 넣지 않습니다.

## 운영 구조

```text
Sites (React + Vite)
  ├─ Supabase Auth
  └─ Supabase Edge Function: api
       └─ Postgres (호출자 JWT + RLS)

GitHub main
  └─ Web·Edge·Database quality gates
       └─ DB migration dry-run → DB push → Edge Function deploy
            └─ exact-commit Sites handoff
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

`.github/workflows/supabase.yml`은 production 관련 경로가 바뀐 `main` 커밋에서
다음 순서로 실행됩니다.

1. Web·Edge Function·Database quality gate
2. production project link
3. pending migration dry-run
4. migration 적용
5. `api` Edge Function 배포
6. 같은 commit SHA의 Sites handoff artifact 생성

세 secret 중 하나라도 없으면 backend release는 성공으로 건너뛰지 않고 배포
전에 실패합니다. Dashboard에서 migration이나 함수를 수동으로 변경하지 말고,
수정 코드를 새 migration 또는 Edge Function 변경으로 커밋해 이 경로로
배포합니다.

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

Sites 배포는 backend workflow가 handoff한 정확한 commit의 source를 push하고,
그 commit SHA로 version을 저장한 다음 그 saved version만 production에
배포합니다. 상세 순서는 [배포 체크리스트](DEPLOYMENT.md)를 따릅니다.

## 3. hosted Auth 설정

### URL

Dashboard의 **Authentication → URL Configuration**에서 설정합니다.

- **Site URL:** 현재 Sites production URL 또는 production custom domain
- **Redirect URLs:** 로그인과 이메일 링크가 실제로 돌아올 HTTPS URL만 등록
- 로컬 검증이 필요하면 `http://localhost:3000/**`를 별도로 등록

서로 다른 Sites deployment URL과 custom domain은 서로 다른 origin입니다.
불필요하게 넓은 wildcard는 사용하지 않습니다.

### Google 로그인

이 프런트는 `VITE_GOOGLE_CLIENT_ID`가 있으면 Google Identity Services의 공식
팝업과 `signInWithIdToken`을 사용하고, 없으면 Supabase redirect OAuth로
fallback합니다.

Google Auth Platform에서 다음을 설정합니다.

- production Sites origin과 `http://localhost:3000`을 필요한 범위에서
  Authorized JavaScript origins에 등록
- 앱 이름, 로고, 홈페이지, 개인정보처리방침을 브랜딩에 등록
- redirect OAuth를 사용할 경우 Supabase callback URL을 provider 설정에 등록

Supabase project domain 대신 소유한 auth domain을 표시하려면 Supabase Custom
Domain과 Google OAuth callback을 함께 변경해야 합니다.

### 이메일·SMTP

Dashboard의 **Authentication → Sign In / Providers → Email**에서 이메일
로그인을 설정합니다. `supabase/config.toml`의
`enable_confirmations=false`는 로컬 개발용입니다. 공개 운영에서는 확인 메일
정책을 결정하고 실제 주소로 회원가입부터 로그인까지 검사합니다.

공개 사용자를 받기 전 **Authentication → Emails → SMTP Settings**에서 custom
SMTP와 SPF, DKIM, DMARC를 설정하고 Auth rate limit을 검토합니다. SMTP 자격
증명은 Dashboard secret으로만 관리합니다.

## 4. Edge Function 인증과 RLS

`[functions.api] verify_jwt=false`는 보호 API를 익명 공개한다는 뜻이 아닙니다.
Edge gateway의 legacy JWT verifier 대신 함수가 모든 보호 경로에서 다음
절차를 수행합니다.

1. `Authorization: Bearer <JWT>`를 읽습니다.
2. `auth.getClaims(token)`으로 JWT claims를 검증하고 `sub`를 확인합니다.
3. 같은 caller JWT를 가진 Supabase client로 RPC와 query를 실행합니다.
4. Postgres RLS가 JWT의 사용자 소유 행만 허용합니다.

함수는 `service_role`로 사용자 데이터 접근을 우회하지 않습니다. 인증 서비스의
일시 장애는 503, 유효하지 않은 자격 증명은 401로 구분합니다. `getClaims()`와
RLS 중 하나만으로 보호된다고 가정하지 말고 두 계층을 함께 유지합니다.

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

`20260727090000_task_consistency_and_pagination.sql`은 다음 규칙을 DB와 API
양쪽에 반영합니다.

- 일정: `scheduled_date`, `start_time`, `end_time`과
  `schedule_input_mode=end_time|duration`을 저장합니다. duration 입력은 종료
  시각과 저장된 `duration_minutes`를 일관되게 계산합니다.
- 알림 설정: `reminder_enabled`, `reminder_offset_minutes`를 저장합니다. 알림을
  켜려면 계획 날짜와 시작 시각이 필요합니다. 이 저장 계약은 브라우저/푸시
  알림 발송 서비스 자체를 포함하지 않습니다.
- 반복: `daily|weekly|monthly|yearly`, 간격, 날짜 또는 횟수 종료 조건을
  저장합니다. 반복 task를 완료하면 동일 transaction에서 조건에 맞는 다음
  task를 한 번만 생성합니다.
- 낙관적 동시성: task의 모든 변경은 `version`을 증가시킵니다. 수정, 삭제,
  완료 변경은 클라이언트가 읽은 `base_version`을 보내며, 오래된 version은
  conflict로 거부합니다.
- 멱등성: task 생성·수정·삭제·완료와 timer 명령은
  `Idempotency-Key`를 사용합니다. 같은 키와 같은 요청의 재시도는 같은 결과를
  반환하고, 같은 키를 다른 요청에 재사용하면 conflict가 발생합니다.
- 페이지네이션: `GET /tasks`는 `limit` 1–100과 `offset`을 받고 `tasks`,
  `has_more`, `next_offset`을 반환합니다. 전체 목록이 필요한 클라이언트는
  `has_more=false`까지 페이지를 순차 수집합니다.
- timer 일관성: 완료되거나 삭제된 task에는 timer를 시작·재개할 수 없습니다.
  실행 또는 일시정지 중인 task를 완료하면 timer segment 정리, 누적 시간 반영,
  timer stop, task 완료가 하나의 transaction에서 처리됩니다.

task mutation RPC는 `SECURITY DEFINER`이지만 직접 실행 권한을 공개 역할에
노출하지 않고 Edge Function을 제품 API 경계로 사용합니다. 스키마 변경 뒤에는
`public` schema lint와 pgTAP을 모두 통과해야 합니다.

## 7. 로컬 실행과 검증

Docker를 실행한 뒤 저장소 루트에서 시작합니다.

```bash
npx supabase start
npx supabase db reset --local
npx supabase status
```

주요 로컬 포트는 API/Auth/Functions gateway `54321`, Postgres `54322`,
Studio `54323`, SMTP inbox `54324`입니다. 실제 secret을 담은 `.env.local`이나
`supabase/functions/.env`는 커밋하지 않습니다.

Database 검사는 제품 schema인 `public`만 lint하고 pgTAP으로 행위 계약을
검사합니다.

```bash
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

1. 회원가입, 확인 메일 정책, 로그인, 로그아웃
2. 사용자 A와 B의 프로젝트·task·timer·report 데이터 격리
3. task CRUD, 검색·필터, `has_more`를 넘는 다중 페이지 조회
4. 종료 시각 입력과 duration 입력의 동일한 저장 결과
5. 알림 설정 저장·해제와 잘못된 날짜/시각 조합 거부
6. 반복 task 완료 시 다음 occurrence 1회 생성과 종료 조건
7. 동일 task를 두 탭에서 수정했을 때 stale `base_version` conflict와 복구
8. 같은 `Idempotency-Key` 재시도의 동일 응답과 다른 payload 재사용 거부
9. 실행 중 task 완료 시 timer의 원자적 종료와 누적 시간 반영
10. 완료·삭제 task에 timer 시작·재개 거부
11. 사용자 시간대의 일·주간 경계와 report 집계
12. Function log에 secret, JWT, 개인정보가 기록되지 않는지
13. Database Security Advisor의 RLS와 권한 관련 경고

공식 참고:

- [Supabase CLI configuration](https://supabase.com/docs/guides/local-development/cli/config)
- [Edge Function secrets](https://supabase.com/docs/guides/functions/secrets)
- [Auth redirect URLs](https://supabase.com/docs/guides/auth/redirect-urls)
- [Custom SMTP](https://supabase.com/docs/guides/auth/auth-smtp)
- [API keys](https://supabase.com/docs/guides/getting-started/api-keys)
- [Edge Function authentication](https://supabase.com/docs/guides/functions/auth)
