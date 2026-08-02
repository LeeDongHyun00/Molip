# Molip 배포 체크리스트

현재 production은 Supabase Auth + Postgres + Edge Function과 Sites
프런트엔드로 구성됩니다. 활성 웹 소스는 `src/`와 `supabase/`이며 `apple/`은
별도 프로토타입입니다.

## 배포 흐름

```text
GitHub PR ──→ Web + Edge + Database + cross-device integration quality gates

GitHub main HEAD
  └─ exact source를 Sites에 push
       └─ undeployed saved version 생성
            └─ Controlled Backend Release 수동 실행
                 └─ exact-SHA quality gates
                      └─ production reviewer 승인
                           └─ Supabase Postgres migration
                                └─ Supabase api Edge Function
                                     └─ handoff 확인
                                          └─ 준비한 Sites version production deploy

Browser ──→ Supabase Auth
Browser ──→ /functions/v1/api/api/v1/... ──→ Postgres (user JWT + RLS)
```

`.github/workflows/supabase.yml`이 유일한 production backend 배포 경로이며
`workflow_dispatch`로만 실행합니다. merge만으로 production을 바꾸지 않습니다.
Supabase Dashboard GitHub Integration은 끕니다. 동일 main SHA의 Sites version을
먼저 저장하되 배포하지 않고, 승인된 workflow의 DB → Function 단계가 성공한 직후
그 준비된 version만 배포합니다.

이번 포커스 동기화 릴리스는 인증 저장소 키도 버전 분리합니다. 구형 탭의
토큰 갱신이나 로그아웃이 신형 탭의 세션을 덮어쓰지 못하게 하기 위한 조치이며,
기존 사용자는 배포 후 한 번만 다시 로그인합니다. 구형 refresh token을 신형
저장소로 복사하지 마세요.

## 사용자 개입이 필요한 항목

- [ ] Supabase project가 `ttxlbrejhfgiqqdgmfpp`인지 확인
- [ ] Dashboard에서 실제 Region이 Singapore인지 확인
- [ ] Supabase Dashboard GitHub Integration 비활성화
- [ ] GitHub `production` environment에 required reviewer와 `main` 제한 설정
- [ ] `SUPABASE_ACCESS_TOKEN`, `SUPABASE_PROJECT_ID`,
      `SUPABASE_DB_PASSWORD` secret 설정
- [ ] Branch protection에서 PR의 모든 CI check를 required로 설정
- [ ] `.openai/hosting.json`의 기존 Sites `project_id`와 access policy 확인
- [ ] main HEAD와 동일한 source로 undeployed Sites saved version 준비
- [ ] saved version ID와 full main SHA를 release 입력값으로 대조
- [ ] Sites에 production build 환경 변수 설정
- [ ] hosted Auth의 전역 **Allow new users to sign up** 활성화
- [ ] Google provider 활성화와 운영 Client ID·Client Secret 저장
- [ ] Email provider 자체 비활성화와 anonymous·manual linking 비활성화
- [ ] Auth Site URL과 Redirect URL을 `https://www.molip.app`으로 설정
- [ ] Google Authorized JavaScript origin을 `https://www.molip.app`으로 설정
- [ ] Google Authorized redirect URI를 hosted Supabase callback과 정확히 대조
- [ ] Google-only 정책에서는 custom SMTP를 사용하지 않음을 확인
- [ ] Edge Function secret `ALLOWED_ORIGINS` 설정
- [ ] 프런트 호스트에 `VITE_SUPABASE_URL` 설정
- [ ] 프런트 호스트에 `VITE_SUPABASE_PUBLISHABLE_KEY` 설정
- [ ] 프런트 호스트에 운영 OAuth client의 `VITE_GOOGLE_CLIENT_ID` 설정
- [ ] 기존 이메일 전용 테스트 사용자의 데이터 필요 여부 확인 후 Auth user 삭제
- [ ] Docker 환경에서 public schema lint, pgTAP, Auth·Edge·Realtime E2E 통과
- [ ] workflow 배포 뒤 migration/Edge deployment history와 commit SHA 대조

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
- `VITE_*`에는 project URL과 publishable key만 있음

## GitHub Actions backend release

main HEAD를 확정한 뒤 동일 SHA의 source를 Sites에 push하고 undeployed saved
version을 먼저 만듭니다. 그 다음 Actions에서 `Controlled Backend Release and
Sites Handoff`를 수동 실행하며 `release_commit`에는 현재 main의 full SHA,
`sites_version_id`에는 준비한 saved version ID를 입력합니다. workflow는 SHA가
현재 main HEAD와 정확히 일치하는지 확인하고 quality gate를 실행합니다.
production environment reviewer가 project·version·SHA 매핑을 확인해 승인하기
전에는 migration이 시작되지 않습니다. reviewer는 `.openai/hosting.json`의
opaque project ID, saved version ID, exact SHA, 아직 undeployed인 상태를 Sites에서
직접 확인해야 합니다. 세 secret 중 하나라도 없으면 적용 전에 실패합니다.

workflow의 직렬 순서:

1. exact main SHA와 준비된 Sites version ID 검증
2. exact SHA의 quality gate
3. production reviewer 승인
4. production project link와 pending migration dry-run
5. migration 적용 — 이 시점부터 maintenance window 시작
6. `api` Edge Function 배포
7. 같은 SHA와 Sites version ID의 handoff artifact 생성
8. 준비한 saved version을 Sites 도구로 즉시 production 배포
9. smoke test와 구버전 탭 새로고침 확인 — maintenance window 종료

migration은 5-argument CAS RPC를 추가하는 동시에 기존
`api_timer_action(text, uuid, text)`를 replay-only로 바꿉니다. 24시간 안의
동일 idempotency key 재전송은 저장된 응답을 복구하지만, fresh legacy
`start/pause/resume/stop`과 authenticated direct RPC 호출은 `409 conflict`로
fail-closed 됩니다. 타이머 테이블의 전환 guard도 transaction-local v2
capability를 요구하므로 migration 전에 구형 함수 본문에 진입해 잠금 대기하던
요청까지 커밋 뒤 행 변경 시점에 롤백됩니다. DB 적용부터 새 Edge와 준비된 Sites
version 배포 사이에는
구버전 timer 조작이 의도적으로 실패하는 짧은 maintenance window가 생깁니다.
이는 구버전의 늦은 `stop`이 다른 기기의 새 timer를 종료하는 데이터 오염보다
안전합니다.

배포 후 확인:

1. migration history에 해당 커밋의 새 migration이 기록됨
2. Edge Functions의 `api` deployment가 해당 release 시각에 생성됨
3. `sites-handoff-<commit SHA>` gate artifact가 Edge Function 이후 생성됨
4. 함수 endpoint가 `https://<project-ref>.supabase.co/functions/v1/api`
5. 함수 설정의 legacy JWT verification이 꺼져 있음
6. 함수 내부 인증 실패가 제품 API 형식의 401을 반환함
7. Function secret에 exact `ALLOWED_ORIGINS`가 있음

`verify_jwt=false`는 gateway의 legacy 검사를 끄는 설정일 뿐입니다. 함수는 보호
경로마다 Supabase Auth `getClaims()`로 JWT claims를 검증하고, 같은 caller
JWT로 query/RPC를 실행해 RLS를 적용합니다.

## 프런트 배포 — Sites

| 항목 | 값 |
| --- | --- |
| Framework | Vite |
| Root | `/` |
| Build | `npm run build` |
| Output | `dist` |
| Project | `.openai/hosting.json`의 기존 `project_id` |
| Node | `22.13.0` 이상 |
| Production trigger | 승인된 backend release 직후 준비된 saved version |

Production 환경 변수:

```text
VITE_SUPABASE_URL=https://<project-ref>.supabase.co
VITE_SUPABASE_PUBLISHABLE_KEY=<sb_publishable_...>
VITE_GOOGLE_CLIENT_ID=<Google Auth Platform Web client ID>
```

Sites build 환경 변수는 저장소나 GitHub secret이 아니라 Sites 프로젝트 설정으로
관리합니다. main HEAD와 동일한 source를 먼저 push하고 그 SHA로 version을
저장하되 production에는 아직 배포하지 않습니다. 수동 backend workflow에 그
full SHA와 opaque saved version ID를 그대로 입력합니다. handoff artifact의 두
값이 일치한 뒤 준비된 version을 즉시 production 배포합니다. 다른 SHA/version을
대신 쓰거나 backend 승인 전에 frontend를 미리 production에 배포하지 않습니다.

## Auth와 CORS

- Auth Site URL과 앱 복귀 Redirect URL은 `https://www.molip.app`입니다.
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

## 롤백과 운영

- timer revision 전환 뒤에는 이전 Sites/Edge를 rollback 대상으로 사용하지
  않습니다. 이전 코드는 fresh timer command를 보낼 수 없으므로 항상 current
  v2 version을 재배포하거나 forward-fix합니다.
- migration은 이미 적용된 파일을 수정하지 않고 새 forward migration으로 복구합니다.
- release가 DB 또는 Edge 단계 이후 실패하면 원인 수정 후 같은 workflow를
  재실행하거나 forward-fix합니다. DB push는 이미 적용된 migration을 다시 만들지
  않으며, 준비한 current Sites version을 배포해 maintenance window를 닫습니다.
- 파괴적 migration 전 백업과 복원 시험을 준비합니다.
- Supabase Auth logs, Edge Function logs, Postgres logs, Security Advisor를 확인하되 JWT·키·개인정보를 로그에 남기지 않습니다.
- Google-only 동안 Email provider와 custom SMTP를 계속 끄고, 이메일 Auth를
  재도입하는 변경에서만 SMTP·발신 도메인·Auth email rate limit을 함께 검토합니다.
- Auth/Function rate limit, 예산 알림, 백업 보존 정책을 확인합니다.
