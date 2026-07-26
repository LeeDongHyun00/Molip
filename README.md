# Molip Web

Molip Web은 오늘 할 일과 프로젝트를 관리하고, 서버 기준 타이머와 일·주간 기록으로 실제 집중 시간을 확인하는 웹 애플리케이션입니다. 실험 기능으로 페이지 안의 간단한 웹 펫과 지원 브라우저용 Document Picture-in-Picture(PiP) 펫 창도 제공합니다.

## 구현 범위

- 계정: 로컬 회원가입·로그인·로그아웃, 현재 사용자 조회, 사용자별 데이터 격리
- 프로젝트: 생성·조회·수정·삭제
- 할 일: 생성·조회·수정·삭제, 완료·완료 취소, 오늘 보기, 예상 시간, 우선순위, 마감일, 검색·필터
- 타이머: 시작·일시정지·재개·종료, 현재 활성 타이머 복구, 할 일별 누적 시간
- 기록: 사용자 시간대를 적용한 일간·주간 요약
- 공통 API: `/api/v1` 버전 경로, 입력 검증, 일관된 오류 응답, 필요한 쓰기의 멱등성
- 실험 기능: 코드 기반 웹 펫, 지원 환경의 Document PiP, 미지원 환경의 페이지 내 fallback

이번 웹 범위에는 방해 앱 차단, GPT 계획 생성, 결제·구독, ChatGPT Apps/MCP, Tauri·Electron·Swift 네이티브 래퍼가 포함되지 않습니다. `apple/`은 별도 Apple 프로토타입이며 이 웹 애플리케이션의 실행·배포 대상이 아닙니다.

## 구조

```text
.
├── src/                    React + TypeScript 프런트엔드
├── public/                 정적 파일
├── tests/                  프런트엔드 테스트
├── backend/                Rust + Axum API
│   ├── migrations/         PostgreSQL/SQLx 마이그레이션
│   ├── src/
│   └── tests/
├── compose.yaml            로컬 PostgreSQL
├── Dockerfile              Cloud Run용 API 이미지
├── cloudbuild.yaml         API 빌드·배포 파이프라인
└── docs/DEPLOYMENT.md       배포 준비와 운영 체크리스트
```

배포 목표는 다음과 같습니다.

- 프런트엔드: Cloudflare Pages의 Vite 정적 빌드
- API: Google Cloud Run `asia-southeast1`(Singapore)
- 데이터베이스: Neon PostgreSQL Singapore
- 인증: 현재는 로컬 자격증명 어댑터이며, API의 인증 경계에서 배포 환경 공급자로 교체 가능

기존 `.openai/hosting.json`은 이 작업공간의 Sites 프로젝트 메타데이터로 보존합니다. 여기에는 project ID와 논리적 바인딩 외의 런타임 값이나 비밀을 넣지 않습니다. 이 로드맵의 운영 프런트엔드 배포 대상은 Cloudflare Pages이며, 기존 Sites 프로젝트를 이 작업에서 새 버전으로 게시하지 않습니다.

## 로컬 실행

### 준비물

- Node.js `>=22.13.0`과 npm
- Rust stable toolchain
- Docker와 Docker Compose

### 1. 환경 파일과 데이터베이스

```bash
cp .env.example .env
docker compose up -d db
```

`docker compose ps`에서 `db`가 healthy가 된 뒤 다음 단계로 진행합니다. 최초 볼륨 생성 시 `molip`과 테스트 전용 `molip_test` 데이터베이스가 함께 만들어집니다. 이 init script를 추가하기 전에 만든 기존 볼륨이라 `molip_test`가 없다면 `docker compose exec db createdb -U postgres molip_test`를 한 번 실행합니다. 기본 예시는 로컬 전용 계정과 포트를 사용합니다. 실제 비밀번호나 Neon 연결 문자열은 `.env`에만 넣고 커밋하지 마세요.

마이그레이션을 적용합니다.

```bash
cargo sqlx migrate run --source backend/migrations
```

로컬 기본값은 API 시작 때 내장 마이그레이션도 확인하도록 `RUN_MIGRATIONS_ON_START=true`입니다. 그래도 실패를 일찍 발견할 수 있도록 위 명령으로 먼저 검증합니다. 운영은 direct Neon 연결로 별도 마이그레이션한 뒤 이 옵션을 `false`로 둡니다.

`cargo sqlx`가 없다면 한 번만 설치합니다.

```bash
cargo install sqlx-cli --no-default-features --features rustls,postgres
```

### 2. API

저장소 루트에서 다음 명령을 실행합니다.

```bash
cargo run --manifest-path backend/Cargo.toml
```

기본 주소는 `http://localhost:8080`이고, 상태 확인은 `GET /healthz`입니다.

### 3. 프런트엔드

다른 터미널에서 실행합니다.

```bash
npm ci
npm run dev
```

`http://localhost:3000`을 엽니다. 개발 서버는 `/api` 요청을 로컬 API로 전달하므로 `VITE_API_URL`을 비워 둡니다. 화면이 뜨지 않으면 먼저 API 상태와 브라우저 개발자 도구의 네트워크 오류를 확인하세요.

종료할 때 로컬 데이터베이스 컨테이너만 내리려면 다음을 실행합니다. 데이터 볼륨은 유지됩니다.

```bash
docker compose down
```

볼륨 삭제는 로컬 데이터 전체를 지우므로 명시적으로 초기화할 때만 `docker compose down -v`를 사용하세요.

## 테스트와 정적 검사

로컬 PostgreSQL이 실행 중이고 `.env`의 `TEST_DATABASE_URL`이 테스트 데이터베이스를 가리키는지 확인합니다. 테스트 데이터베이스에는 운영·개발 데이터를 넣지 마세요.
통합 테스트는 `TEST_DATABASE_URL`이 없으면 명시적인 skip 메시지를 남기고 DB 시나리오를 실행하지 않습니다. 로컬 전체 검증과 CI에서는 반드시 이 변수를 설정하고 출력에서 skip이 없음을 확인하세요. 테스트는 연결된 데이터베이스 이름이 정확히 `molip_test`가 아니면 데이터를 비우기 전에 중단합니다.

```bash
cargo fmt --manifest-path backend/Cargo.toml --all -- --check
cargo clippy --manifest-path backend/Cargo.toml --all-targets --all-features -- -D warnings
cargo test --manifest-path backend/Cargo.toml -- --nocapture

npm run lint
npm test
npm run build
```

백엔드 테스트는 다음 핵심 불변식을 실제 PostgreSQL에서 확인합니다.

- 두 사용자의 프로젝트·할 일·타이머·보고 데이터 격리
- 할 일 CRUD, 완료와 완료 취소
- 사용자 시간대의 오늘 경계와 주간 경계
- 동시 타이머 시작 경쟁에서도 사용자당 활성 타이머 최대 1개
- pause/resume/stop의 서버 wall-clock 구간 계산
- 현재 타이머 조회를 통한 새로고침 복구
- 할 일별 누적 시간과 일·주간 집계

프런트엔드 테스트는 서버가 준 elapsed 기준점 계산, monotonic 표시 시간, IANA 시간대와 DST 마감 변환, Document PiP 지원·미지원 분기와 창 lifecycle 정리, 최소 기능 화면의 정적 렌더링 계약을 검사합니다. 실제 운영체제의 always-on-top 창은 일반적인 headless 테스트로 보장할 수 없으므로 아래 수동 검증도 수행합니다.

## Document Picture-in-Picture 웹 펫

펫은 항상 페이지 안에서 사용할 수 있습니다. “데스크톱에 띄우기”는 런타임에 `window.documentPictureInPicture`와 secure context를 모두 확인한 뒤에만 활성화됩니다.

정확한 제약은 다음과 같습니다.

- 데스크톱 Chromium 계열 전용 실험 기능입니다. 일반적으로 Chrome/Edge 116 이상에서 제공되지만 브라우저 정책과 배포 채널에 따라 비활성화될 수 있으므로 버전이 아니라 런타임 탐지를 최종 기준으로 삼습니다.
- Safari, Firefox, 모바일 브라우저 등 미지원 환경에서는 오류로 중단하지 않고 페이지 안 펫과 안내를 유지합니다.
- 지원 브라우저에서도 사용자가 창 열기를 취소하거나 브라우저·조직 정책이 권한을 거부하면 페이지 안 펫으로 돌아갑니다.
- 사용자가 버튼을 직접 누르는 제스처가 필요합니다. 자동 실행이나 백그라운드 실행으로 창을 열 수 없습니다.
- 배포 환경에서는 HTTPS가 필요합니다. 브라우저가 secure context로 취급하는 `http://localhost`에서는 로컬 확인이 가능합니다.
- 브라우저와 원본 페이지가 열려 있어야 합니다. PiP 창은 원본 페이지보다 오래 살아남을 수 없습니다.
- PiP는 브라우저가 관리하는 작은 always-on-top 창입니다. 투명한 자유 이동형 오버레이, 브라우저 종료 후 상주, 임의 화면 위치 지정은 목표가 아닙니다.

### 수동 확인

1. 데스크톱 Chrome 또는 Edge에서 HTTPS 배포 주소나 `http://localhost:3000`을 엽니다.
2. 로그인하고 할 일을 만든 뒤 타이머를 시작합니다.
3. “데스크톱에 띄우기”를 직접 누릅니다.
4. PiP 창에 현재 할 일과 실행 상태가 표시되는지 확인합니다.
5. 원본 페이지에서 일시정지·재개·종료하고 PiP 내용이 동기화되는지 확인합니다.
6. PiP 창을 닫은 뒤 다시 열 수 있는지, 원본 탭을 닫을 때 PiP 창도 안전하게 정리되고 tick interval·event listener가 남지 않는지 확인합니다.
7. Safari 또는 Firefox에서 페이지 안 펫이 유지되고 명확한 미지원 안내가 보이며 예외로 앱이 중단되지 않는지 확인합니다.

## API와 시간 계산 원칙

- 모든 제품 API는 `/api/v1` 아래에 있습니다.
- 브라우저는 인증 쿠키를 사용하고 상태 변경 요청은 CSRF 토큰을 함께 보냅니다.
- 상태 변경 요청의 `Origin`이 없거나 허용된 프런트 origin과 다르면 거부합니다. 브라우저가 아닌 로컬 클라이언트를 위해 이 검사를 완화하는 옵션은 운영에서 활성화하지 않습니다.
- `local-password` 어댑터는 비밀번호를 Argon2id로 해시하고, 무작위 세션 원문 대신 SHA-256 해시만 데이터베이스에 저장합니다. 운영 쿠키는 `__Host-` 접두사, `HttpOnly`, `Secure`, `Path=/`를 사용합니다.
- CSRF 토큰은 세션에 결합되고 constant-time 비교로 검증됩니다. 세션 기본 만료는 168시간이며 `SESSION_TTL_HOURS`로 제한 범위 안에서 조정할 수 있습니다.
- 데이터 조회·수정은 인증된 사용자 범위로 제한됩니다.
- 실행 중이거나 일시정지된 타이머는 PostgreSQL 제약과 트랜잭션으로 사용자당 하나만 허용됩니다.
- 프로젝트·할 일 생성과 타이머 전환은 `Idempotency-Key`를 사용합니다. 같은 사용자·키·요청의 재전송은 최초 응답을 재생하고, 같은 키를 다른 경로나 본문에 재사용하면 충돌로 거부합니다.
- 현재 타이머 응답은 `server_now`와 `elapsed_seconds` 기준점을 제공합니다. 프런트는 이 기준점 뒤의 표시용 초 단위 tick만 갱신하며, 영속 시간과 보고는 서버의 타임스탬프 구간으로 계산합니다.
- 일간·주간 범위는 사용자의 IANA 시간대에서 만든 경계를 UTC로 변환해 조회합니다. 클라이언트 시간만 신뢰하지 않습니다.

## 배포

Neon, Google Cloud Run, Cloudflare Pages의 준비 순서와 보안 설정은 [배포 문서](docs/DEPLOYMENT.md)를 따르세요. 외부 계정·프로젝트·결제·DNS 권한과 실제 비밀값은 이 저장소에 포함되지 않습니다.

배포 전에 최소한 다음을 확인합니다.

- Neon Singapore 프로젝트와 마이그레이션 완료
- Cloud Run `asia-southeast1` API, Secret Manager의 `DATABASE_URL`, 전용 런타임 서비스 계정
- Cloudflare Pages 빌드의 `VITE_API_URL`
- 실제 Pages/custom-domain origin과 일치하는 API CORS 설정
- 교차 사이트 배포 시 `Secure`, `SameSite=None`, credentials CORS, CSRF 조합
- 실제 HTTPS 환경에서 로그인 쿠키와 Document PiP 수동 검증

## 알려진 제약

- 외부 인증 공급자 연결은 어댑터 경계만 제공하며, 이 저장소만으로 특정 공급자의 OAuth 설정을 만들지 않습니다.
- 로컬 비밀번호 인증은 애플리케이션 수준 속도 제한기를 포함하지 않습니다. 공개 운영 전에는 Cloud Armor가 연결된 HTTPS 로드 밸런서나 동등한 API 게이트웨이에서 IP·계정별 로그인/회원가입 속도 제한과 모니터링을 적용해야 합니다.
- 만료 세션과 멱등성 키는 요청 경로에서 유효하지 않은 값으로 취급되지만 전역 정리 작업은 포함하지 않습니다. 운영에서는 PostgreSQL 스케줄러나 별도 관리 작업으로 `expires_at`이 지난 행을 주기적으로 삭제하세요.
- 실제 Cloudflare/Google Cloud/Neon 배포는 각 서비스 자격증명과 권한이 있어야 완료할 수 있습니다.
- Cloudflare Pages 미리보기 주소는 배포마다 origin이 달라질 수 있습니다. 쿠키 인증을 사용하는 미리보기는 허용할 origin을 명시적으로 추가하지 않으면 API가 거부하는 것이 정상입니다.
- `pages.dev`와 `run.app`처럼 서로 다른 site에서 쿠키를 쓰면 브라우저의 제3자 쿠키 차단 정책으로 인증이 제한될 수 있습니다. 운영에서는 같은 등록 도메인의 `app.example.com`/`api.example.com` 조합이나 배포용 인증 어댑터를 권장합니다.
- Document PiP의 실제 always-on-top 동작과 운영체제 창 관리는 수동 브라우저 확인 대상입니다.
- 웹 펫의 지원 여부는 목표 1~4의 제품 기능 완료 여부와 독립적입니다.
