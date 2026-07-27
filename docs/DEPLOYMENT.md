# Molip 배포 체크리스트

현재 production 백엔드는 Supabase Auth + Postgres + Edge Function입니다. 프런트는 이후 Vercel에 연결하며 현재 배포 범위가 아닙니다. Cloud Run/Neon 구성은 레거시 Rust 구현 참고용이며 새 production 배포 절차가 아닙니다.

## 배포 흐름

```text
GitHub main
  ├─ supabase/migrations ──→ Supabase Postgres
  ├─ supabase/functions/api ──→ Supabase Edge Functions
  └─ React/Vite ──→ Vercel (추후)

Browser ──→ Supabase Auth
Browser ──→ /functions/v1/api/api/v1/... ──→ Postgres (user JWT + RLS)
```

Supabase 배포는 Dashboard GitHub Integration을 권장합니다. CLI GitHub Action은 대안이며 두 자동 배포 방식을 동시에 활성화하지 않습니다.

## 사용자 개입이 필요한 항목

- [x] Supabase project `ttxlbrejhfgiqqdgmfpp`에 DB migration 적용
- [x] 업무 기록과 할 일 시작·종료 시각 migration 적용
- [x] `api` Edge Function version 9 배포
- [x] 운영 DB 시간 제약·트리거·자동 예상 시간 계산을 rollback transaction으로 검증
- [ ] Docker와 E2E 계정이 있는 환경에서 확장된 pgTAP·인증 API E2E 재실행
- [ ] Dashboard에서 실제 Region이 Singapore인지 확인
- [ ] GitHub App 승인 및 `LeeDongHyun00/Molip` 저장소 선택
- [ ] GitHub Integration working directory `.` 설정
- [ ] production branch `main`, Deploy to production 활성화
- [ ] hosted Auth Site URL과 정확한 Redirect URL 설정
- [ ] production 이메일 확인 정책 결정
- [ ] 공개 서비스 전 custom SMTP와 rate limit 설정
- [ ] Edge Function secret `ALLOWED_ORIGINS` 설정
- [ ] 프런트 호스트에 `VITE_SUPABASE_URL` 설정
- [ ] 프런트 호스트에 `VITE_SUPABASE_PUBLISHABLE_KEY` 설정
- [ ] Vercel production 주소 연결·배포

각 Dashboard 클릭 경로와 값 형식은 [SUPABASE.md](SUPABASE.md)를 따릅니다.

## 배포 전 검사

Docker가 있는 로컬 환경에서:

```bash
npx supabase start
npx supabase db reset --local
npx supabase db lint --local --level warning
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

## GitHub Integration 배포 확인

`main`에 변경을 반영한 뒤 Supabase Integration check와 Dashboard를 확인합니다.

1. migration history에 새 migration이 기록됨
2. Edge Functions에 `api`가 배포됨
3. 함수 endpoint가 `https://<project-ref>.supabase.co/functions/v1/api`
4. 함수 설정의 legacy JWT verification이 꺼져 있음
5. 함수 내부 인증 실패가 제품 API 형식의 401을 반환함
6. Vercel 연결 후 Function secrets에 exact `ALLOWED_ORIGINS`가 있음

`verify_jwt=false`는 gateway의 legacy 검사를 끄는 설정일 뿐입니다. 함수는 보호 경로마다 Supabase Auth `getUser()`를 호출하고, 호출자 JWT로 RLS를 적용합니다.

## 프런트 배포 — 추후 Vercel

| 항목 | 값 |
| --- | --- |
| Framework | Vite |
| Root | `/` |
| Build | `npm run build` |
| Output | `dist` |
| Production branch | `main` |
| Node | `22.13.0` 이상 |

Production 환경 변수:

```text
VITE_SUPABASE_URL=https://<project-ref>.supabase.co
VITE_SUPABASE_PUBLISHABLE_KEY=<sb_publishable_...>
VITE_GOOGLE_CLIENT_ID=<Google Auth Platform Web client ID>
```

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
4. 계획 날짜와 시작·종료 시각 저장, 예상 시간 자동 계산
5. 오늘 보기와 IANA 시간대 날짜 경계
6. 중요 업무 Top 4 후보·정렬
7. 동시 타이머 시작 경쟁
8. countdown, pause/resume/stop 누적 시간과 탭 제목
9. 새로고침·백그라운드 후 타이머 복구
10. 일간·주간·월간 집계
11. HTTPS Chrome/Edge Document PiP
12. Safari/Firefox 페이지 내 펫 fallback

## 롤백과 운영

- 프런트는 호스팅 공급자의 이전 성공 배포로 되돌립니다.
- Edge Function은 Dashboard deployment history와 Git revert로 이전 코드를 복원합니다.
- migration은 이미 적용된 파일을 수정하지 않고 새 forward migration으로 복구합니다.
- 파괴적 migration 전 백업과 복원 시험을 준비합니다.
- Supabase Auth logs, Edge Function logs, Postgres logs, Security Advisor를 확인하되 JWT·키·개인정보를 로그에 남기지 않습니다.
- 공개 운영 전 custom SMTP, Auth/Function rate limit, 예산 알림, 백업 보존 정책을 확인합니다.

## 레거시 Rust 구현

`backend/`, `backend/migrations`, `Dockerfile`, `cloudbuild.yaml`, `compose.yaml`은 로컬 참고·회귀 비교에 사용할 수 있습니다. 이를 production에 올리려면 별도의 Cloud Run/Neon 운영 설계와 secret이 필요하지만, 현재 Molip의 권장·지원 production 경로에는 포함되지 않습니다.
