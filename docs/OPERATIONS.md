# 운영 기반: 백업, 오류 모니터링, 가동 감시, 지표

이 문서는 운영 중 장애를 먼저 알아차리고, 데이터를 잃어도 되살리고, 서비스
상태를 숫자로 확인하기 위한 장치를 다룹니다. 모든 장치는 AI 없이 매번 같은
결과를 내는 도구로 구성합니다.

| 장치 | 구성 요소 | 켜는 조건 |
| --- | --- | --- |
| 데이터베이스 백업 | `.github/workflows/backup.yml` | GitHub `backup` environment 설정 |
| 오류 모니터링 | `src/observability.ts`, `supabase/functions/_shared/error-reporting.ts` | 개정 처리방침 시행 후 DSN 설정 |
| 가동 감시 | 외부 uptime 서비스 | 서비스 계정에서 감시 대상 등록 |
| 제품 지표 | `supabase/ops/product_metrics.sql` | 개정 처리방침 시행(2027-01-18) 후 실행 |

백업과 오류 모니터링은 개인정보 처리방침에 공개된 처리입니다. 보관 기간,
전송 항목, 처리 위탁사를 바꾸려면 처리방침과 `docs/DATA_RETENTION.md`를 먼저
고칩니다.

## 1. 데이터베이스 백업

### 동작

매일 03:23(KST)에 `Database Backup` workflow가 다음 순서로 실행됩니다.

1. 운영 DB의 role, schema, data를 `supabase db dump`로 받고, pg_cron 작업 정의를
   `cron-jobs.sql`로 함께 저장합니다.
2. 세 파일과 manifest, 테이블별 행 수를 묶어 age 공개키로 암호화합니다.
3. 암호화 파일만 workflow artifact로 올리고 7일 뒤 GitHub가 자동 삭제합니다.
4. 빈 로컬 Supabase를 띄워 백업 중 `auth`, `public` 스키마를 복원합니다(복원 연습).
5. 복원된 테이블별 행 수가 dump와 같은지 `scripts/backup/restore-check.mjs`로
   비교합니다.
6. 성공·실패와 관계없이 runner의 평문 파일을 지웁니다.

운영 백업은 저장소 variable `BACKUP_ENABLED`가 `true`일 때만 돌고, 꺼져 있으면
"Production backups are off" 경고만 남깁니다. 개정 처리방침이 시행되기 전에
운영 데이터를 백업하지 않기 위한 스위치입니다.

PR에서 workflow, `scripts/backup/`, migration, `supabase/config.toml`이 바뀌면
리허설 job이 같은 스크립트(`dump.sh`, `encrypt.sh`, `restore-drill.sh`)로
`supabase/fixtures/backup_rehearsal.sql`의 합성 데이터를 덤프하고, 임시 키로
암호화·복호화한 뒤 빈 DB에 복원해 행 수를 비교합니다. 리허설은 운영 비밀값과
`backup` environment를 쓰지 않습니다.

암호화 파일을 먼저 올리고 복원 연습을 하므로, 복원 연습이 실패해도 그날의
백업은 남습니다. 로그와 job summary에는 테이블 이름과 행 수만 나옵니다. 복원
오류는 `ERROR` 줄만, 따옴표 안의 값을 가린 채로 출력합니다.

### 처음 설정하기

1. 로컬에서 age 키 쌍을 만듭니다.

   ```bash
   age-keygen -o molip-backup.key
   ```

   출력된 `Public key: age1...`이 공개키입니다. `molip-backup.key`(비밀키)는
   비밀번호 관리자 같은 오프라인 저장소에 보관하고 저장소, GitHub, 공유
   드라이브에 올리지 않습니다. 비밀키를 잃으면 그동안의 백업은 복호화할 수
   없습니다.
2. GitHub 저장소의 Settings → Environments에서 `backup` environment를 만들고
   Deployment branches를 `main`만 허용하도록 제한합니다. 예약 실행이 멈추지
   않도록 required reviewer는 두지 않습니다.
3. 같은 environment에 다음 값을 등록합니다.

   | 종류 | 이름 | 값 |
   | --- | --- | --- |
   | Secret | `BACKUP_DATABASE_URL` | Supabase Dashboard → Connect의 Session pooler 연결 문자열(포트 5432, 비밀번호 포함) |
   | Variable | `BACKUP_AGE_RECIPIENT` | 1번에서 만든 `age1...` 공개키 |

   GitHub-hosted runner는 IPv6를 쓰지 못하므로 direct connection 대신 Session
   pooler를 씁니다. Transaction pooler(6543)는 `pg_dump`를 처리하지 못합니다.

   비밀번호에 `@`, `#`, `/`, `?`, `%`, 공백 같은 특수문자가 있으면 연결 문자열에
   넣기 전에 퍼센트 인코딩합니다. 아래 명령은 입력을 화면과 셸 기록에 남기지 않고
   인코딩한 값만 출력합니다. 출력값으로 `[YOUR-PASSWORD]`를 바꿉니다. workflow는
   인코딩하지 않은 비밀번호를 연결 전에 찾아 알려 줍니다.

   ```bash
   python3 -c 'import getpass, urllib.parse; print(urllib.parse.quote(getpass.getpass("DB password: "), safe=""))'
   ```

   DB 비밀번호를 재설정했다면 GitHub `production` environment의
   `SUPABASE_DB_PASSWORD`도 새 비밀번호로 바꿉니다. 이 값은 인코딩하지 않은 원래
   비밀번호입니다. 바꾸지 않으면 다음 운영 배포가 프로젝트 연결 단계에서 멈춥니다.
   웹앱과 Edge Function은 DB 비밀번호를 쓰지 않아 영향이 없습니다.
4. 개정 처리방침이 시행되는 날, 저장소 Settings → Secrets and variables →
   Actions → Variables에 `BACKUP_ENABLED`=`true`를 추가합니다. environment가 아닌
   저장소 variable이어야 job 실행 조건에서 읽힙니다.
5. Actions → Database Backup → Run workflow로 첫 백업을 실행해 summary의
   "Restore verified"를 확인합니다. 이후에는 매일 예약 실행됩니다.

### 백업 받기와 복원하기

```bash
# 1. artifact 내려받기(run ID는 Actions 화면 또는 gh run list로 확인)
gh run download <run-id> --repo <owner>/<repo> --dir backup
# 2. 복호화와 압축 해제
age --decrypt -i molip-backup.key -o backup.tar.gz backup/*/molip-backup-*.tar.gz.age
mkdir restore && tar -xzf backup.tar.gz -C restore
# 3. Molip 데이터가 있는 auth, public만 골라내기(다른 스키마에 행이 있으면 멈춤)
node scripts/backup/restore-check.mjs filter restore/data.sql restore/data.app.sql auth,public
# 4. 새 Supabase 프로젝트(또는 로컬 DB)에 복원
psql --single-transaction --variable ON_ERROR_STOP=1 \
  --file restore/roles.sql \
  --file restore/schema.sql \
  --command 'SET session_replication_role = replica' \
  --file restore/data.app.sql \
  --dbname "<새 프로젝트의 session pooler 연결 문자열>"
# 5. 백업 시점의 pg_cron 정리 작업 다시 등록
psql --variable ON_ERROR_STOP=1 --file restore/cron-jobs.sql --dbname "<같은 연결 문자열>"
# 6. 행 수 확인
node scripts/backup/restore-check.mjs verify restore/data.app.sql "<같은 연결 문자열>"
```

storage 같은 Supabase 관리 스키마는 서비스 전용 role이 소유해 `postgres`로 쓸 수
없고, Molip은 그곳에 데이터를 두지 않으므로 복원에서 뺍니다. 제외한 스키마에
행이 생기면 3번 단계와 매일의 복원 연습이 실패하므로, 그때는 백업 범위를 먼저
넓힙니다.

새 프로젝트에는 migration 이력이 없습니다. 새 프로젝트를 `supabase link`한 뒤
`manifest.json`의 `migration_head`까지를 적용된 것으로 표시해야 다음 운영 배포가
migration을 다시 실행하지 않습니다.

```bash
head="$(node -p 'require("./restore/manifest.json").migration_head')"
supabase migration repair --status applied \
  $(ls supabase/migrations | cut -d_ -f1 | awk -v h="$head" '$1 <= h')
```

새 프로젝트로 옮길 때는 데이터 외에 Google Auth provider 설정, Edge Function
배포와 secret(`ALLOWED_ORIGINS`, `ANTHROPIC_API_KEY`, `SENTRY_DSN` 등), Vercel의
`VITE_SUPABASE_URL`과 publishable key도 다시 설정합니다. 복원 시험이 끝난
평문 파일은 바로 지웁니다.

### 실패했을 때

| 증상 | 확인할 것 |
| --- | --- |
| `Production backups are off` 경고 | 저장소 variable `BACKUP_ENABLED`가 `true`인지. 처리방침 시행 전이면 정상입니다 |
| `The backup environment is not configured` | `backup` environment의 secret과 variable 이름 |
| `Percent-encode special characters` | 비밀번호의 특수문자를 위 명령으로 인코딩했는지 |
| `Replace [YOUR-PASSWORD]` | 복사한 문자열의 자리표시자를 비밀번호로 바꿨는지 |
| `BACKUP_DATABASE_URL must be a session connection string` | 포트 5432의 Session pooler 문자열인지 |
| dump 단계 연결 실패 | DB 비밀번호 변경 여부, Supabase 프로젝트 일시정지 여부 |
| `The backup did not restore into an empty database` | 출력된 `ERROR` 줄. 로컬 CLI와 운영의 Auth·Storage 버전 차이일 수 있으므로 같은 날 artifact로 수동 복원을 시험합니다 |
| `Restore FAILED` 표 | 차이 나는 테이블. dump 이후 생긴 변화가 아니라 복원 누락이므로 원인을 찾을 때까지 매일 결과를 확인합니다 |

예약 workflow가 실패하면 GitHub가 workflow를 마지막으로 바꾼 사용자에게 알림을
보냅니다. GitHub 알림 설정에서 Actions 실패 알림이 켜져 있는지 확인합니다.

## 2. 오류 모니터링(Sentry)

브라우저와 Edge Function 모두 SDK 없이 Sentry envelope 형식으로 오류를 보냅니다.
DSN이 비어 있으면 아무것도 보내지 않습니다.

### 켜는 순서

개정된 개인정보 처리방침이 시행된 뒤에만 DSN을 넣습니다.

1. Sentry 조직을 만들 때 Data Storage Location을 **US**로 고릅니다. 처리방침의
   이전 국가가 미국이고, 이 값은 조직을 만든 뒤 바꿀 수 없습니다.
2. 프로젝트를 만들고 DSN을 확인합니다.
3. 브라우저: Vercel 환경 변수 `VITE_SENTRY_DSN`과 `VITE_APP_RELEASE`(배포
   commit SHA)를 설정합니다. `vercel.json`의 `Content-Security-Policy`
   `connect-src`에 DSN의 ingest origin(예: `https://o123.ingest.us.sentry.io`)을
   추가하는 변경을 함께 배포해야 브라우저가 전송을 막지 않습니다.
4. Edge Function: Supabase Function secret으로 `SENTRY_DSN`을 설정합니다.
   `SENTRY_ENVIRONMENT`(기본 `production`)와 `SENTRY_RELEASE`는 선택입니다.
   값이 명령줄에 남지 않도록 파일로 넘깁니다.

   ```bash
   umask 077
   printf 'SENTRY_DSN=%s\n' "<DSN>" > sentry.env
   npx supabase secrets set --env-file sentry.env --project-ref <project-ref>
   rm sentry.env
   ```
5. 브라우저 개발자 도구 콘솔에서 `setTimeout(() => { throw new Error("sentry check") })`를
   실행해 이벤트가 도착하는지 확인합니다. Edge Function은 첫 500 응답에서
   확인합니다.
6. Sentry 프로젝트의 Alerts에서 새 이슈와 급증 알림을 이메일로 받도록 둡니다.

### 보내는 정보와 보내지 않는 정보

| 구분 | 보냄 | 보내지 않음 |
| --- | --- | --- |
| 브라우저 | 오류 이름, 이메일·식별자·토큰·JSON 값을 가린 메시지, 스택 프레임, `source` 태그, 쿼리를 뺀 경로 | 쿼리 문자열, 할 일 제목·메모 같은 객체 값, 요청·응답 본문 |
| Edge Function | 요청 ID, 메서드, 식별자를 `:id`로 바꾼 경로, 상태 코드, 오류 코드와 분류, 스택 프레임, 처리 시간 | 예상하지 못한 오류의 원문 메시지, 요청 본문, header, 쿼리, 사용자 ID, 이용자 IP |

Edge Function은 4xx `ApiError`를 보내지 않고 5xx와 예상하지 못한 오류만
보냅니다. 같은 오류는 1분에 한 번, 한 isolate에서 분당 최대 20건만 보냅니다.
브라우저는 세션당 25건이 상한입니다. 브라우저에서 보내는 요청은 Sentry가 이용자
IP를 볼 수 있으므로 처리방침에 IP 주소를 처리 항목으로 적었습니다.

## 3. 가동 감시

AI나 GitHub Actions 예약 실행에 기대지 않고 외부 uptime 서비스(예: UptimeRobot,
Better Stack의 무료 플랜)로 감시합니다. GitHub Actions 예약 실행은 부하가 높을
때 지연되거나 빠질 수 있어 주 감시 수단으로 쓰지 않습니다.

| 감시 대상 | URL | 성공 조건 |
| --- | --- | --- |
| 웹 | `https://www.molip.app/` | HTTP 200 |
| API | `https://ttxlbrejhfgiqqdgmfpp.supabase.co/functions/v1/api/api/v1/health` | HTTP 200, 본문에 `"status":"ok"` |

- 주기 5분, 2회 연속 실패 시 이메일 알림으로 설정합니다.
- 두 URL 모두 공개 경로라 이용자 정보가 오가지 않으므로 처리방침 변경이
  필요 없습니다.

### 알림을 받았을 때

1. 웹과 API 중 어느 쪽인지 확인합니다. 둘 다면 네트워크나 DNS를 먼저 봅니다.
2. Vercel과 Supabase 상태 페이지에서 플랫폼 장애인지 확인합니다.
3. 직전 배포가 있었다면 `docs/DEPLOYMENT.md`의 복구 절차를 따릅니다.
4. Sentry에서 같은 시각의 이슈를 찾고, 이벤트의 `request_id`로 Supabase Edge
   Function 로그(현재 최대 1일 보관)를 찾습니다.
5. 복구 후 원인, 재현 방법, 수정, 회귀 테스트를 `docs/`의 트러블슈팅 기록으로
   남깁니다.

## 4. 제품 지표

개정된 개인정보 처리방침이 시행되는 2027-01-18 전에는 운영 DB에서 제품 지표
쿼리를 실행하지 않습니다. 현행 처리방침(2026-08-02) 6항은 웹앱 데이터를 이용
행태 분석에 사용하지 않는다고 적고 있고, 개인을 식별할 수 없는 집계 수치만
산출해 운영에 참고한다는 내용은 개정 처리방침에 들어 있습니다. 시행일은
`src/legalRevisionNotice.ts`의 `scheduledLegalRevision` 값입니다. 이 값이 바뀌면
이 문단과 맨 위 표, `supabase/ops/product_metrics.sql` 상단 주석의 날짜를 함께
고칩니다.

Supabase SQL editor에서 `supabase/ops/product_metrics.sql`을 실행합니다. 결과는
지표별로 최근 7일, 최근 30일, 전체 기간 값이 나오는 9행입니다.

| 지표 | 정의 |
| --- | --- |
| `accounts_created` | 기간 안에 만들어진 계정(profile) 수 |
| `active_users` | 기간 안에 할 일을 만들거나 완료했거나 집중한 사람 수 |
| `tasks_created`, `tasks_completed` | 기간 안에 만들어진·완료된 할 일 수 |
| `focus_sessions` | 기간 안에 시작된 타이머 수 |
| `focus_hours` | 기간 안에 시작된 집중 구간의 합계(시간) |
| `plan_generations` | 완료된 계획 생성 수 |
| `plan_input_tokens`, `plan_output_tokens` | 완료된 계획 생성의 토큰 합계 |

- `updated_at`은 반복 일정 같은 백그라운드 작업도 바꾸므로 활동 판정에 쓰지
  않습니다.
- 계획 생성 비용은 토큰 합계로 계산합니다. 2026년 11월 기준 Claude Haiku 5.5는
  100만 토큰당 입력 $0.10, 출력 $0.50입니다(프롬프트 10만 토큰 이하).
- 계획 생성 기록(`plan_generation_requests`)은 30일이 지나면 시간별 보관
  작업이 지웁니다. 그래서 `plan_generations`, `plan_input_tokens`,
  `plan_output_tokens`의 전체 기간 값은 최근 30일 값과 같습니다. 그보다 오래된
  생성 수와 비용이 필요하면 30일이 지나기 전에 결과를 따로 적어 둡니다.
- 이 쿼리는 집계 수치만 반환합니다. 사용자 ID, 이메일, 할 일 내용을 조회하거나
  표본 행을 꺼내는 쿼리를 추가하지 않습니다. `tests/product-metrics.test.mjs`가
  식별 가능한 컬럼과 표본 조회를 막고, CI가 migration을 적용한 스키마에서 이
  파일을 실행합니다.

## 5. 점검 주기

| 주기 | 할 일 |
| --- | --- |
| 매일(자동) | 백업과 복원 연습. 실패 알림이 오면 위의 표로 확인 |
| 매주 | Sentry 새 이슈 정리, 제품 지표 기록(개정 처리방침 시행 후), 계획 생성 토큰으로 비용 확인 |
| 매월 | artifact 하나를 직접 내려받아 복호화하고 로컬 DB에 복원해 봅니다 |
| 처리방침 개정 시 | 이 문서, `docs/DATA_RETENTION.md`, `tests/backup-workflow.test.mjs`의 보관 기간을 함께 갱신 |
