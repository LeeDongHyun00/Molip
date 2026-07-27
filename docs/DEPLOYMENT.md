# Molip 배포 체크리스트

현재 production은 Supabase Auth + Postgres + Edge Function과 Sites
프런트엔드로 구성됩니다. 활성 웹 소스는 `src/`와 `supabase/`이며 `apple/`은
별도 프로토타입입니다.

## 배포 흐름

```text
GitHub PR ──→ Web + Edge + Database quality gates

GitHub main
  └─ quality gates
       └─ DB migration dry-run
            └─ Supabase Postgres migration
                 └─ Supabase api Edge Function
                      └─ exact-commit Sites deployment gate
                           └─ exact source push
                                └─ Sites version save
                                     └─ Sites production deploy

Browser ──→ Supabase Auth
Browser ──→ /functions/v1/api/api/v1/... ──→ Postgres (user JWT + RLS)
```

`.github/workflows/supabase.yml`이 유일한 production backend 자동 배포
경로입니다. Supabase Dashboard GitHub Integration은 끕니다. Sites는 이
workflow가 exact-commit handoff를 만든 뒤 별도의 saved version으로 배포하므로
DB → Function → frontend 순서를 유지합니다.

## 사용자 개입이 필요한 항목

- [ ] Supabase project가 `ttxlbrejhfgiqqdgmfpp`인지 확인
- [ ] Dashboard에서 실제 Region이 Singapore인지 확인
- [ ] Supabase Dashboard GitHub Integration 비활성화
- [ ] GitHub `production` environment에 required reviewer와 `main` 제한 설정
- [ ] `SUPABASE_ACCESS_TOKEN`, `SUPABASE_PROJECT_ID`,
      `SUPABASE_DB_PASSWORD` secret 설정
- [ ] Branch protection에서 PR의 모든 CI check를 required로 설정
- [ ] `.openai/hosting.json`의 기존 Sites `project_id`와 access policy 확인
- [ ] Sites에 production build 환경 변수 설정
- [ ] hosted Auth Site URL과 정확한 Redirect URL 설정
- [ ] production 이메일 확인 정책 결정
- [ ] 공개 서비스 전 custom SMTP와 rate limit 설정
- [ ] Edge Function secret `ALLOWED_ORIGINS` 설정
- [ ] 프런트 호스트에 `VITE_SUPABASE_URL` 설정
- [ ] 프런트 호스트에 `VITE_SUPABASE_PUBLISHABLE_KEY` 설정
- [ ] Docker 환경에서 public schema lint, pgTAP, 인증 API E2E 통과
- [ ] workflow 배포 뒤 migration/Edge deployment history와 commit SHA 대조

각 Dashboard 클릭 경로와 값 형식은 [SUPABASE.md](SUPABASE.md)를 따릅니다.
체크 상태는 환경마다 다르므로 저장소 문서에 배포 완료를 미리 표시하지 않습니다.

## 배포 전 검사

`.github/workflows/quality-gates.yml`은 다음 세 job을 항상 모두 성공시켜야 합니다.

1. Web: Node 의존성 고정 설치, lint, test, build
2. Edge Function: Deno format, lint, type-check, unit test
3. Database: 빈 Postgres에 migration 적용, `public` schema lint, pgTAP

Docker가 있는 로컬 환경에서 같은 검사를 재현하려면:

```bash
npx supabase start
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

`main`의 production 관련 경로가 바뀌면 `Release Backend and Prepare Sites`
workflow가 실행됩니다. release job은 quality gate가 모두 성공한 경우에만
시작합니다. production environment의 세 secret 중 하나라도 없으면 migration 적용 전에
오류로 종료합니다.

workflow의 직렬 순서:

1. production project link
2. pending migration dry-run
3. migration 적용
4. `api` Edge Function 배포
5. 같은 commit의 Sites deployment gate 생성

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
| Production trigger | backend release 이후 Sites saved version |

Production 환경 변수:

```text
VITE_SUPABASE_URL=https://<project-ref>.supabase.co
VITE_SUPABASE_PUBLISHABLE_KEY=<sb_publishable_...>
VITE_GOOGLE_CLIENT_ID=<Google Auth Platform Web client ID>
```

Sites build 환경 변수는 저장소나 GitHub secret이 아니라 Sites 프로젝트 설정으로
관리합니다. 배포할 때는 성공한 backend workflow의 commit SHA와 동일한 source를
push하고, 그 SHA로 version을 저장한 뒤 그 saved version만 production에
배포합니다. 다른 SHA를 대신 쓰거나 backend release 전에 frontend를 먼저
배포하지 않습니다. handoff artifact는 배포 파일 자체가 아니라 backend release를
통과한 commit을 표시하는 gate입니다. 실제 archive는 그 commit의 source를
검증·빌드한 뒤 Sites packaging 절차로 만듭니다.

## Auth와 CORS

- Auth Site URL은 production 프런트 URL이어야 합니다.
- redirect allowlist에는 실제 필요한 HTTPS URL만 넣습니다.
- Google Identity Services를 사용할 production과 localhost origin은 Google
  OAuth Web client의 Authorized JavaScript origins에도 등록합니다.
- `ALLOWED_ORIGINS`는 `scheme://host[:port]` 형식의 정확한 origin 목록입니다.
- Edge Function은 `OPTIONS` preflight를 처리하고 `Authorization`, `apikey`, `Content-Type`, `Idempotency-Key` 등 실제 요청 헤더를 허용해야 합니다.
- allow-origin `*`와 인증 요청을 조합하지 않습니다.
- publishable key는 공개 가능하지만 사용자 데이터 권한을 부여하지 않습니다. JWT와 RLS가 반드시 함께 적용되어야 합니다.

## 배포 후 기능 점검

1. 회원가입·로그인·로그아웃
2. 두 사용자 데이터 격리
3. 프로젝트와 할 일 CRUD·완료 취소
4. 종료 시각과 duration 입력의 계획 시각·예상 시간 일관성
5. 알림 필요 여부·오프셋 저장과 잘못된 조합 거부
6. 반복 일정 완료 시 다음 task 1회 생성과 종료 조건
7. 두 탭 동시 수정의 stale `base_version` 충돌과 복구
8. mutation 재시도의 `Idempotency-Key` 멱등성과 잘못된 재사용 거부
9. 100개를 넘는 task 목록의 `has_more`·`next_offset` 페이지 수집
10. 실행 중 task 완료 시 timer segment·누적 시간·stop의 원자적 반영
11. 완료·삭제 task에 timer 시작·재개 거부
12. 오늘 보기와 IANA 시간대 날짜 경계
13. 중요 업무 Top 4 후보·정렬
14. 동시 타이머 시작 경쟁
15. countdown, pause/resume/stop 누적 시간과 탭 제목
16. 새로고침·백그라운드 후 타이머 복구
17. 일간·주간·월간 집계
18. HTTPS Chrome/Edge Document PiP
19. Safari/Firefox 페이지 내 펫 fallback

## 롤백과 운영

- 프런트는 Sites의 이전 saved version으로 되돌립니다.
- Edge Function은 Dashboard deployment history와 Git revert로 이전 코드를 복원합니다.
- migration은 이미 적용된 파일을 수정하지 않고 새 forward migration으로 복구합니다.
- release가 DB 또는 Edge 단계 이후 실패하면 원인 수정 후 같은 workflow를
  재실행합니다. DB push는 이미 적용된 migration을 다시 만들지 않으며
  Sites deployment gate는 backend 단계가 다시 성공한 뒤에만 열립니다.
- 파괴적 migration 전 백업과 복원 시험을 준비합니다.
- Supabase Auth logs, Edge Function logs, Postgres logs, Security Advisor를 확인하되 JWT·키·개인정보를 로그에 남기지 않습니다.
- 공개 운영 전 custom SMTP, Auth/Function rate limit, 예산 알림, 백업 보존 정책을 확인합니다.
