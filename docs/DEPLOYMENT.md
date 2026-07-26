# Molip Web 배포 준비

이 문서는 정적 React/Vite 프런트엔드를 Cloudflare Pages에, Rust/Axum API를 Google Cloud Run Singapore에, PostgreSQL을 Neon Singapore에 배포하는 절차를 설명합니다. 외부 계정이나 비밀값 없이 로컬 검증까지는 가능하지만 실제 배포에는 각 공급자의 계정·프로젝트 권한이 필요합니다.

## 배포 구성

```text
Browser
  ├─ HTTPS → Cloudflare Pages (React/Vite static)
  └─ HTTPS + credentials → Cloud Run asia-southeast1 (Axum /api/v1)
                                  └─ TLS → Neon PostgreSQL Singapore
```

Cloud Run은 인터넷에서 접근 가능해야 하지만 애플리케이션 데이터 API는 자체 세션 인증, 사용자 소유권 검사, CSRF 검증을 통과해야 합니다. 데이터베이스는 공개 프런트엔드에 직접 연결하지 않습니다.

저장소의 `.openai/hosting.json`은 기존 Sites 프로젝트 메타데이터이므로 그대로 보존하되, 운영 비밀이나 Cloud Run 환경 변수를 넣지 않습니다. 이 문서의 production 프런트엔드 경로는 Cloudflare Pages이며, 기존 Sites 프로젝트를 이 작업의 배포 대상으로 게시하지 않습니다.

## 필요한 외부 준비

- Neon 계정과 Singapore 리전에 프로젝트를 만들 권한
- 결제가 연결된 Google Cloud 프로젝트, Cloud Build·Artifact Registry·Cloud Run·Secret Manager 사용 권한
- Cloudflare 계정과 Pages 프로젝트 또는 연결할 Git 저장소 권한
- 선택 사항: 사용자 지정 도메인과 DNS 수정 권한

저장소에는 비밀값을 추가하지 않습니다. `.env.example`은 키 이름과 로컬 기본값만 제공하며 `.env`는 Git에서 제외됩니다.

## 1. 최종 로컬 검증

```bash
cp .env.example .env
docker compose up -d db
cargo sqlx migrate run --source backend/migrations

cargo fmt --manifest-path backend/Cargo.toml --all -- --check
cargo clippy --manifest-path backend/Cargo.toml --all-targets --all-features -- -D warnings
cargo test --manifest-path backend/Cargo.toml -- --nocapture

npm ci
npm run lint
npm test
npm run build
```

백엔드 출력에 `PostgreSQL integration scenario was skipped`가 있으면 전체 DB 검증이 끝난 것이 아닙니다. `TEST_DATABASE_URL`을 `molip_test`에 설정한 뒤 다시 실행하세요. 테스트는 다른 이름의 데이터베이스를 감지하면 `TRUNCATE` 전에 중단합니다.

마이그레이션 전에 `docker compose ps`에서 `db`가 healthy인지 확인합니다.

`dist/index.html`과 해시가 붙은 정적 자산이 생성되는지 확인합니다. 실제 배포에는 소스맵, `.env`, 데이터베이스 연결 문자열이 포함되어서는 안 됩니다.

## 2. Neon PostgreSQL Singapore

1. Neon에서 새 프로젝트를 만들 때 AWS Asia Pacific (Singapore) 리전을 선택합니다.
2. 마이그레이션용 direct connection string과 Cloud Run 런타임용 pooled connection string을 구분해 복사합니다. TLS를 강제하도록 `sslmode=require`를 유지합니다.
3. 운영 API용 역할과 데이터베이스를 준비합니다. 가능하면 마이그레이션 소유자와 런타임 역할을 분리하고 런타임에는 필요한 스키마 권한만 부여합니다.
4. 배포 전에 신뢰할 수 있는 터미널에서 마이그레이션을 한 번 적용합니다.

```bash
DATABASE_URL='postgresql://…?sslmode=require' cargo sqlx migrate run --source backend/migrations
```

연결 문자열을 셸 기록이나 빌드 로그에 남기지 않는 방식을 사용하세요. 위 값은 형식 예시일 뿐 실제 값을 문서나 커밋에 붙여 넣지 않습니다.

마이그레이션은 트래픽 전환 전에 완료하고, 기존 버전과 호환되는 단계적 변경을 우선합니다. 파괴적인 스키마 변경은 별도 백업과 롤백 계획 없이 실행하지 마세요.

로컬 API는 `RUN_MIGRATIONS_ON_START=true`일 때 내장 SQLx 마이그레이션을 확인합니다. 운영 Cloud Run은 pooled runtime 연결을 쓰면서 `RUN_MIGRATIONS_ON_START=false`로 두고, 위의 direct 연결 migration 단계를 별도로 완료합니다.

## 3. Google Cloud 준비

Cloud Run 지역은 Singapore의 `asia-southeast1`입니다. 아래 이름은 예시이며 조직 규칙에 맞게 바꿀 수 있습니다.

```bash
gcloud config set project YOUR_PROJECT_ID
gcloud services enable run.googleapis.com artifactregistry.googleapis.com cloudbuild.googleapis.com secretmanager.googleapis.com

gcloud artifacts repositories create molip \
  --repository-format=docker \
  --location=asia-southeast1

gcloud iam service-accounts create molip-api-runtime \
  --display-name='Molip API runtime'
```

Secret Manager에 `molip-database-url`을 만들고 Neon의 pooled 운영 연결 문자열을 값으로 저장합니다. 콘솔에서 값을 입력하면 터미널 기록에 비밀이 남는 것을 피하기 쉽습니다. SQLx 마이그레이션에는 앞 단계의 direct 연결 문자열을 사용합니다.

Cloud Run 런타임 서비스 계정에 해당 secret만 읽을 수 있는 `roles/secretmanager.secretAccessor`를 부여합니다. Cloud Build 서비스 계정에는 Artifact Registry 쓰기, Cloud Run 배포, 런타임 서비스 계정 사용에 필요한 최소 역할만 부여합니다. 프로젝트 전체 Owner 역할을 자동화 계정에 주지 마세요.

## 4. Cloud Run 빌드와 배포

루트 `Dockerfile`은 API만 빌드하는 multi-stage 이미지입니다. `cloudbuild.yaml`은 이미지를 Artifact Registry에 올리고 Cloud Run에 배포합니다.

프런트엔드의 최종 origin을 먼저 정합니다. 예를 들어 Pages 프로젝트 이름이 `molip-web`이면 기본 production origin은 `https://molip-web.pages.dev`입니다.

```bash
gcloud builds submit \
  --region=asia-southeast1 \
  --config=cloudbuild.yaml \
  --substitutions=_FRONTEND_ORIGIN=https://molip-web.pages.dev
```

파이프라인의 기본값은 다음과 같습니다.

- region: `asia-southeast1`
- Artifact Registry repository: `molip`
- Cloud Run service: `molip-api`
- runtime service account: `molip-api-runtime@PROJECT_ID.iam.gserviceaccount.com`
- database secret: `molip-database-url:1`(기본값, 회전 시 새 버전 번호로 재배포)
- runtime DB pool: `DATABASE_MAX_CONNECTIONS=10`
- startup migration: `RUN_MIGRATIONS_ON_START=false`(direct 연결로 별도 적용)

Cloud Run은 플랫폼이 주입한 `PORT`로 `0.0.0.0`에 수신해야 합니다. 배포가 끝나면 다음을 확인합니다.

API의 기본 인스턴스당 DB pool 상한은 `DATABASE_MAX_CONNECTIONS=10`입니다. 운영 트래픽을 열기 전에 `Cloud Run 최대 인스턴스 수 × DATABASE_MAX_CONNECTIONS`가 Neon 플랜과 pooler의 연결 한도를 넘지 않게 조정합니다. 실제 트래픽과 플랜을 모르는 상태에서 저장소가 임의의 Cloud Run 확장 상한을 강제하지는 않습니다.

```bash
curl --fail --show-error https://YOUR_CLOUD_RUN_URL/healthz
```

Cloud Run 서비스 자체는 `--allow-unauthenticated`로 브라우저에서 호출할 수 있게 배포됩니다. 이는 제품 로그인을 우회한다는 뜻이 아닙니다. `/api/v1`의 보호 경로는 앱 세션을 계속 요구합니다.

공개 운영에서는 Cloud Run 앞에 Cloud Armor를 사용할 수 있는 HTTPS 로드 밸런서나 동등한 API 게이트웨이를 두고 `/api/v1/auth/login`과 `/api/v1/auth/register`에 IP·계정별 속도 제한을 적용하세요. 이 저장소의 로컬 비밀번호 어댑터 자체에는 분산 환경용 속도 제한 상태가 포함되지 않습니다. 또한 주기적인 관리 작업에서 `sessions.expires_at`과 `idempotency_keys.expires_at`이 지난 행을 삭제해 테이블 증가를 제한하세요.

## 5. Cloudflare Pages

Cloudflare Workers & Pages에서 Git 저장소를 연결하고 다음 값을 설정합니다.

| 항목 | 값 |
| --- | --- |
| Framework preset | Vite |
| Root directory | `/` |
| Build command | `npm run build` |
| Build output directory | `dist` |
| `NODE_VERSION` (build environment) | `22.13.0` 이상 |
| `VITE_API_URL` | `https://YOUR_CLOUD_RUN_URL` |

`VITE_API_URL`에는 `/api/v1`을 붙이지 않습니다. 프런트 API 클라이언트가 버전 경로를 추가합니다. 이 값은 공개 번들에 포함되므로 API base URL처럼 공개 가능한 값만 `VITE_*`로 전달하세요. 데이터베이스 URL, 세션 키, 공급자 secret은 절대 Vite 변수로 만들지 않습니다.

이 프로젝트는 top-level `404.html`을 만들지 않으므로 Cloudflare Pages의 기본 SPA fallback을 사용합니다. `public/_redirects`에는 이 의도를 설명하는 주석만 있고, 모든 경로를 `index.html`로 강제 rewrite하는 catch-all 규칙은 해시 자산까지 가로챌 수 있으므로 추가하지 않습니다. 정적 Git 연동 Pages 배포에는 `wrangler.toml`이 필요하지 않아 제공하지 않습니다.

Pages 배포 후 다음을 확인합니다.

- 문서가 빈 검정 화면이 아니라 로그인·할 일 화면을 렌더링함
- 새로고침 시 정적 자산이 정상 MIME type으로 로드됨
- Cloud Run 요청에 브라우저가 쿠키를 포함함
- 오류 응답에 데이터베이스 세부 정보나 stack trace가 노출되지 않음

## 6. CORS, 쿠키, CSRF

Pages와 `run.app` 기본 도메인은 서로 다른 site입니다. 이 구성에서는 다음 조건을 함께 만족해야 인증이 동작합니다.

- API의 허용 origin은 실제 production Pages/custom-domain origin과 정확히 일치해야 함
- `Access-Control-Allow-Credentials: true`
- preflight에서 사용하는 method와 `Content-Type`, `X-CSRF-Token`, `Idempotency-Key` 요청 헤더 허용
- CSRF 값을 응답 헤더로 전달하는 구현이면 `Access-Control-Expose-Headers: X-CSRF-Token` 설정
- 프런트 요청의 `credentials: "include"`
- 인증 쿠키의 `HttpOnly`, `Secure`, `SameSite=None`
- 상태 변경 요청의 CSRF 토큰 검증
- `ALLOW_MISSING_ORIGIN=false`로 Origin 없는 상태 변경 요청도 거부
- 임의 origin 반사 또는 credentials와 `*` origin 조합 금지

로컬 HTTP에서는 `Secure=false`가 필요하지만 그 설정을 운영에 복사하지 마세요. 운영 배포는 HTTPS와 secure cookie가 기본입니다.

`SameSite=None`과 `Secure`는 cross-site 쿠키의 필요조건이지만, 브라우저나 사용자 정책이 제3자 쿠키를 차단하면 `pages.dev`에서 `run.app`으로 보내는 세션 쿠키가 여전히 거부될 수 있습니다. 운영에서는 같은 등록 도메인 아래 `app.example.com`과 `api.example.com`을 두는 구성을 우선 권장합니다. 이 경우 브라우저의 site 관계는 단순해지지만 두 origin은 여전히 다르므로 CORS는 필요합니다. 도메인 변경 뒤에는 API 허용 origin을 갱신하고 로그인·로그아웃·CSRF를 다시 확인하세요. 같은 site 구성이 불가능하면 cross-site 쿠키에 의존하지 않는 배포 인증 공급자를 인증 어댑터 경계에 연결해야 합니다.

Pages preview deployment는 hostname이 매번 다를 수 있습니다. credentialed CORS에 와일드카드를 사용하지 말고, 필요한 preview origin만 별도 비운영 환경에 명시적으로 허용하거나 preview API를 분리하세요.

## 7. 배포 후 기능 점검

1. 사용자 A와 B를 각각 만들고 서로의 프로젝트·할 일이 보이지 않는지 확인합니다.
2. 할 일 생성·수정·완료·완료 취소·삭제와 검색·필터를 확인합니다.
3. 사용자 시간대를 바꾸거나 날짜 경계 테스트 계정으로 오늘·일간·주간 결과를 확인합니다.
4. 두 탭에서 동시에 타이머 시작을 눌러 하나만 활성 상태가 되는지 확인합니다.
5. 실행·일시정지·재개·종료 후 누적 시간이 서버 시간과 일치하는지 확인합니다.
6. 실행 중 새로고침하거나 탭을 백그라운드에 두었다 돌아와 wall-clock 기준으로 복구되는지 확인합니다.
7. HTTPS의 데스크톱 Chrome/Edge에서 Document PiP 수동 절차를 실행합니다.
8. Safari/Firefox, capability를 비활성화한 테스트, PiP 열기를 취소한 경우에 페이지 안 펫과 fallback 안내를 확인합니다.

Document PiP 창은 사용자 제스처로만 열리고 원본 탭보다 오래 유지되지 않습니다. 실제 always-on-top 동작과 운영체제별 창 동작은 자동 배포 검사만으로 검증할 수 없습니다.

## 8. 관측과 롤백

- Cloud Run 로그에는 request ID와 상태를 남기되 쿠키, CSRF 토큰, 비밀번호, 연결 문자열은 기록하지 않습니다.
- Cloud Run의 이전 revision은 즉시 트래픽을 되돌릴 수 있도록 배포 후 잠시 보존합니다.
- Cloudflare Pages는 이전 성공 배포를 롤백 대상으로 유지합니다.
- 애플리케이션 롤백과 데이터베이스 롤백은 별개입니다. 새 API와 이전 API가 함께 동작할 수 있는 호환 마이그레이션을 사용하세요.
- Neon 백업·복원 정책과 지역 상태 페이지를 운영 전에 확인합니다.

## 실제 배포에서 남는 수동 단계

- Neon/Google Cloud/Cloudflare 계정 생성, 결제와 조직 권한 승인
- Neon Singapore 프로젝트와 운영 역할 생성
- Secret Manager에 실제 `DATABASE_URL` 저장
- Google Cloud IAM 최소 권한 부여와 Cloud Build 실행
- Pages 저장소 연결, `VITE_API_URL` 설정, custom domain/DNS 연결
- 최종 origin으로 CORS를 고정한 뒤 HTTPS 쿠키·CSRF 확인
- 실제 Chrome/Edge의 Document PiP always-on-top 수동 확인

참고 공식 문서:

- [Cloudflare Pages의 Vite 배포](https://developers.cloudflare.com/pages/framework-guides/deploy-a-vite3-project/)
- [Cloudflare Pages의 SPA 제공 방식](https://developers.cloudflare.com/pages/configuration/serving-pages/)
- [Cloud Run locations](https://cloud.google.com/run/docs/locations)
- [Neon 지역 상태](https://neon.com/docs/introduction/status)
- [Neon connection pooling](https://neon.com/docs/connect/connection-pooling)
- [Chrome Document Picture-in-Picture](https://developer.chrome.com/docs/web-platform/document-picture-in-picture)
