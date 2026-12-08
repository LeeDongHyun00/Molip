# 할 일 알림 (Web Push)

알림을 켠 할 일은 시작 시각에서 설정한 분만큼 앞서, 이용자가 설정에서 "알림 켜기"를
누른 기기로 Web Push 알림이 간다. 알림을 누르면 `/today`가 열린다. 알림에 할 일
제목을 보일지는 계정 단위 설정이며 기본은 표시다. 한 기기에서 바꾸면 그 계정의 모든
기기에 적용된다.

이 기능은 꺼진 상태로 출시된다. 개인정보 처리방침과 이용약관 개정(구독 정보 처리와
푸시 서비스 4사로의 국외 이전)이 시행되기 전에는 켜지 않는다. 꺼져 있을 때는 다음이
성립한다.

- `/health`의 `capabilities.push_reminders`가 `false`이고, 아래 경로는 기기 끄기
  (`DELETE /push/subscriptions/:id`)를 빼고 모두 404 `not_found`다.
- 매분 발송 작업(`molip-push-dispatch`)이 `cron.job`에 없다.
- 웹에는 알림 구역이 없고 service worker를 등록하지 않는다.

## 구조

```text
pg_cron(매분) ─→ _molip_push_dispatch_tick()
                  ├─ 지난 배치의 pg_net 응답을 읽어 결과 반영 (_molip_push_apply_results)
                  ├─ 보낼 알림을 기록하고 배치 생성 (_molip_push_claim_batches), tick마다 최대 10개
                  │    앞 배치의 요청이 아직 pg_net 대기열에 있으면 기록만 하고 배치는 만들지 않음
                  └─ 배치마다 net.http_post ─→ Edge POST /internal/push/dispatch
                                               ├─ not_after 확인
                                               ├─ 메시지마다 RFC 8291 암호화, RFC 8292 VAPID 서명
                                               ├─ 푸시 서비스(Google, Apple, Mozilla, Microsoft)로 전송
                                               └─ 결과 코드만 HTTP 응답으로 반환
```

| 단계 | 담당 | 위치 |
|---|---|---|
| 구독 저장·삭제, 제목 표시 설정 | DB | `supabase/migrations/20261207100000_push_reminders.sql`의 `api_*` |
| 보낼 알림 고르기, 결과 반영, 보관 정리 | DB | 같은 파일의 `_molip_push_claim_batches`, `_molip_push_apply_results`, `_molip_purge_expired_feature_data` |
| 매분 발송, 켜기·끄기 | DB | `supabase/migrations/20261207100100_push_dispatch_schedule.sql` |
| 기기 경로와 내부 발송 경로 | Edge | `supabase/functions/api/push.ts` |
| 암호화, VAPID, 허용 호스트, 결과 판정 | Edge | `supabase/functions/_shared/web-push.ts` |
| 알림 문구(4개 언어) | Edge | `supabase/functions/_shared/push-copy.ts` |
| 키 생성 | 운영자 | `scripts/generate-push-keys.mjs` |

권한 경계는 다음과 같다.

- Edge의 내부 발송 경로는 DB 클라이언트를 만들지 않고 DB 자격 증명도 없다. 환경
  변수(VAPID 키, dispatch 비밀, subject)만 읽고, 허용된 푸시 서비스로만 요청을
  보낸다. 서비스 롤 사용처는 늘지 않는다.
- 대상 선정과 결과 반영은 DB 안에서 `postgres`로 실행되는 tick이 한다. Edge는
  배치를 받아 보내고 결과를 돌려줄 뿐이다.
- 로그인한 이용자는 자기 기기의 `id`, `user_id`, `created_at`, `updated_at`,
  `last_success_at`만 읽을 수 있다. 구독 주소와 키는 어느 API 역할도 이 표에서
  읽지 못한다. pg_net 대기열에 있는 동안은 아래 "위험과 한계"를 본다.
- 할 일 제목은 제목 표시를 허락한 이용자의 것만, 100자로 잘려 DB를 떠난다.

## HTTP 경로

| 경로 | 인증 | 약관 동의 필요 | 기능이 꺼져 있을 때 | 성공 | 오류 |
|---|---|---|---|---|---|
| `GET /push/settings` | 이용자 JWT | 예 | 404 | 200 `{"vapid_public_key","show_task_title"}` | 403 `consent_required` |
| `PATCH /push/settings` `{"show_task_title": false}` | 이용자 JWT | 예 | 404 | 200, GET과 같은 형태 | 422, 403 |
| `PUT /push/subscriptions` | 이용자 JWT | 예 | 404 | 200 `{"subscription":{"id","created_at","updated_at"}}` | 422, 409, 403, 404(`refresh_only`로 갱신할 기기가 없음) |
| `DELETE /push/subscriptions/:id` | 이용자 JWT | 아니오 | 동작 | 204 | 422(uuid 아님), 404(없음) |
| `POST /internal/push/dispatch` | `x-molip-dispatch-secret` | 해당 없음 | 404 | 200 `{"results":[…]}` | 401, 405, 413, 415, 422 |

이용자 JWT는 Google로 로그인한 웹 세션이어야 한다.

- `PUT /push/subscriptions`의 본문은
  `{"endpoint","keys":{"p256dh","auth"},"expiration_time","refresh_only"}`이다.
  `expiration_time`은 ms 정수나 `null`이고, 생략하면 `null`이다.
  `refresh_only`는 boolean이고, 생략하면 `false`다. 다른 타입이면 422다. 응답에는
  주소와 키가 없다.
- `refresh_only`에 따라 하는 일이 다르다.
  - `false`: 설정에서 "알림 켜기"를 누를 때 보낸다. 새 기기를 만들거나, 이 계정이
    쓰던 같은 주소의 행을 갱신한다. 다른 계정이 쓰던 주소면 그 행(전송 기록 포함)을
    지우고 호출자에게 새로 만든다.
  - `true`: 알림 권한과 구독이 이미 있는 기기에서, 웹이 로그인한 채로 시작할 때
    보낸다. 이미 호출자의 것인 행만 갱신한다. 행이 없거나 다른 계정의 것이면 아무것도
    바꾸지 않고 404 `not_found`로 답한다. 웹은 이때 이 기기의 구독과 service
    worker를 지우고 알림 구역을 꺼진 상태로 보인다. 공유 기기에서 몰입을 여는
    것만으로 다른 계정의 기기를 가져오지 않게 하려는 것이다.
- 같은 키와 만료로 다시 보냈는데 마지막 갱신이 하루 안이면, DB는 쓰지 않고 저장된
  행을 그대로 돌려준다. 페이지를 열 때마다 쓰기와 프로필 잠금이 생기지 않게 하려는
  것이다. 연속 실패 수는 새 기기이거나 `p256dh`·`auth`가 바뀌었을 때만 0이 된다.
  그래서 VAPID 키를 바꾼 뒤 계속 실패하는 기기도 5회 실패에서 지워진다.
- 기기 끄기는 로그아웃 중에도 불리므로, 새 약관 버전에 아직 동의하지 않았어도
  동작한다. 서버 AI 동의 철회(`DELETE /plans/generation/consent`)도 같다. 두
  DELETE는 기능이 꺼져 있어도 동작한다. 켜 있던 동안 저장한 기기와 동의를 언제든
  지울 수 있어야 하기 때문이다. 나머지 새 경로는 꺼져 있으면 404다.
- 새 요청에는 멱등성 키가 필요 없다. 모두 본래 멱등이다.
- 브라우저는 `PUT`을 보내기 전에 preflight를 하므로, CORS 허용 메서드에 `PUT`이
  들어 있다.

## 발송 규칙

알림 시각은
`((scheduled_date + planned_start_time) at time zone 프로필 시간대) - reminder_offset_minutes분`이다.
시간대가 잘못되어 있으면 UTC로 계산한다. tick은 이 시각이 `(지금 - 10분, 지금]`에
있는 할 일만 고른다. 알림이 켜져 있고, 완료되지 않았고, 삭제되지 않았고, 유효한
구독이 있어야 한다. 같은 (구독, 할 일, 알림 시각)은 한 번만 보낸다.

### 처리량과 순서

tick 한 번은 배치를 최대 10개(배치당 메시지 50개)까지 만들어 보낸다. 1분에 최대
500건이다. 보낼 알림이 없으면 거기서 멈춘다.

- 계정 사이의 순서는 공정하게 정한다. 계정마다 보낼 알림을 알림 시각 순으로 세운
  뒤, 모든 계정의 첫 번째를 어느 계정의 두 번째보다 먼저 고른다. 같은 순번
  안에서는 알림 시각, id 순이다. 한 계정에 알림이 몰려도 다른 계정의 알림이 그
  뒤로 밀리지 않는다.
- 앞 배치의 요청이 아직 `net.http_request_queue`에서 기다리고 있으면 그 tick은 새
  배치를 보내지 않는다. pg_net worker가 밀리거나 멈췄을 때 대기열에 요청(과 그
  안의 비밀, 구독 정보, 제목)이 쌓이지 않게 하려는 것이다. 그동안 보낼 알림은
  기록해 두었다가, 대기열이 움직인 뒤에도 유예 안에 있으면 보낸다.
- 3분 동안 답이 없어 배치를 잃은 것으로 처리할 때, 그 요청이 아직 대기열에 있으면
  함께 지운다. 권한 문제로 지우지 못해도 tick은 실패하지 않는다. 그런 요청이
  나중에 나가도 Edge가 `not_after`로 거절한다.

pgTAP(`supabase/tests/push_reminders.test.sql`)은 pg_net 응답을 읽어 반영하는
경로와 대기열에서 지우는 경로를 실제 pg_net 표로 확인한다. PR #43의 Database
job(146669242604)이 CI의 로컬 Supabase stack에서 이 검사를 돌려
`postgres writing net._http_response: stored`와
`postgres deleting from net.http_request_queue: allowed`를 출력했다. 응답을 읽어
반영하는 검사가 `skip` 없이 돌았고, 답이 없던 배치의 요청을 tick이 `postgres`로
지웠다는 뜻이다. 같은 job의 `public` 스키마 lint
(`supabase db lint --local --schema public --level warning --fail-on warning`)는
"No schema errors found"를 출력했다. 모두 로컬 stack의 결과다. 운영 프로젝트의
권한도 같을 것으로 보지만(추정), 켠 뒤 아래 "상태 확인"의 점검으로만 확인된다.

### 늦어서 버린 알림

알림 시각에서 10분 유예 안에 한 번도 보내지 못한 알림은 버린다. 유예 동안 보낼 수
있는 양(1분에 500건씩 약 5,000건)보다 많이 몰렸거나, pg_net 대기열 때문에 미뤄진
동안의 알림이다. tick은 이런 알림도 기록하므로, `status = 'failed'`,
`attempts = 0`인 전송 기록으로 남았다가 알림 시각에서 7일 뒤 지워진다. 다음 쿼리가
그 수를 센다. 전송 기록을 7일 동안 두므로 최근 7일 치다. PGlite 테스트
(`tests/push-reminders-db.test.mjs`)가 같은 쿼리를 확인한다.

```sql
select count(*)
  from public.reminder_deliveries
 where status = 'failed'
   and attempts = 0;
```

발송이 꺼져 있거나 Vault 비밀이 없던 동안에는 tick이 아무것도 기록하지 않으므로,
그동안 놓친 알림은 이 수에 들어가지 않는다.

### 결과 처리

푸시 서비스의 응답은 이렇게 처리한다.

| 결과 | 조건 | 처리 |
|---|---|---|
| `sent` | 200, 201, 202 | 전송 완료. 구독의 실패 수를 0으로 |
| `gone` | 404, 410 | 구독 삭제 |
| `retry` | 429, 5xx, 네트워크 오류, 시간 초과, 20초 안에 시작하지 못함 | 시도 3회 미만이고 10분 유예 안이면 다음 tick에 다시. 아니면 실패 |
| `failed` | 그 밖의 상태, 허용 목록 밖 주소, 쓸 수 없는 키 | 구독의 실패 수 +1. 5회 연속이면 구독 삭제 |

Edge가 200과 올바른 결과 목록으로 답하지 않으면(422 거절, 시간 초과, 형식 오류,
3분 동안 응답 없음) 그 배치 전체를 실패로 두고 다시 보내지 않는다. 이미 도착한
알림을 한 번 더 보내는 것보다 하나를 놓치는 편을 고른 것이다. 이때 구독의 실패
수는 늘리지 않는다. 기기가 아니라 배치의 문제이기 때문이다.

### 배치의 유효 시각(`not_after`)

배치 JSON의 최상위에는 `not_after`가 있다. 형식은 `YYYY-MM-DDTHH:MM:SSZ`(UTC)이고,
값은 DB가 배치를 고른 시각 + 60초다. Edge는 다음 가운데 하나면 배치 전체를 422로
거절하고 아무것도 보내지 않는다.

- `not_after`가 없거나 형식이 다르다. 소수 초, `+00:00` 같은 오프셋, 있을 수 없는
  날짜와 시각도 형식 오류다.
- 이미 지났다.
- 지금보다 5분 넘게 뒤다.

확인은 배치가 도착했을 때, 푸시 요청을 하나도 시작하기 전에 한 번 한다. 통과한
배치는 아래 시간 한도 안에서 보낸다. pg_net worker가 밀리거나 멈추면 요청이
대기열에 오래 남고, worker가 다시 돌 때 지난 알림을 한꺼번에 보낼 수 있다.
`not_after`는 그런 요청을 막는다. DB와 Edge의 시계가 1분 넘게 어긋나면 모든
배치가 거절되므로, 배치가 계속 실패하면 이것도 확인한다.

### 시간 한도와 배치 형식

시간 한도는 다음과 같다.

- 푸시 요청 하나 5초, 동시에 10개.
- 요청이 도착하고 20초가 지나면 새 전송을 시작하지 않는다. 그 메시지는 보내지
  않았으므로 `retry`로 답한다. 다시 보내도 중복이 생기지 않는다.
- pg_net은 30초를 기다린다. 위 한도 덕분에 Edge의 답은 그 안에 돌아온다.

배치의 최상위 키는 `batch_id`, `not_after`, `messages`뿐이다. 배치는 메시지 50개,
본문 256 KiB까지다. 메시지의 키는 `delivery_id`, `task_id`, `endpoint`, `p256dh`,
`auth`, `locale`, `time_zone`, `title`, `starts_at`, `offset_minutes`뿐이다.
`title`은 제목을 숨긴 이용자면 `null`이고, 아니면 DB가 100자로 자른 값(넘으면
99자 + "…")이다. 계약을 벗어난 배치는 422로 거절하고 아무것도 보내지 않는다.

알림 본문은 암호화한 JSON이다. 푸시 서비스는 내용을 읽을 수 없다.

```json
{"v":1,"title":"보고서 초안","body":"오전 9:00에 시작해요","tag":"task-<task_id>","url":"/today","lang":"ko"}
```

- 시각은 이용자의 시간대와 언어로 쓴다.
- 문구는 `push-copy.ts`에 있다. 제목을 숨기면 알림 제목이 "몰입"(다른 언어는
  "Molip")이고 본문이 "…에 시작하는 할 일이 있어요"가 된다.
- 요청 헤더는 `TTL: 600`, `Urgency: high`, `Content-Encoding: aes128gcm`이다.
  리디렉션은 따르지 않는다.

허용하는 푸시 서비스는 `fcm.googleapis.com`, `web.push.apple.com`,
`updates.push.services.mozilla.com`, `*.notify.windows.com`이다. https 기본
포트만 받는다. DB(`_molip_push_endpoint_allowed`)와 Edge(`isAllowedPushEndpoint`)가
같은 규칙을 따로 확인한다.

## 구독이 지워지는 때

서버에 저장한 기기(`push_subscriptions` 행)는 다음 때 지워진다. 행이 지워지면 그
기기의 전송 기록도 함께 지워진다.

| 언제 | 어떻게 |
|---|---|
| 그 기기에서 "이 기기에서 알림 끄기" | `DELETE /push/subscriptions/:id`. 기능이 꺼져 있어도, 새 약관에 동의하기 전에도 된다 |
| 로그아웃 | 정리 전체에 5초 한도가 있다. 이번 페이지 로드가 그 기기의 id를 알고 있으면(이번에 켰거나 시작할 때 갱신했을 때) 서버 행 삭제(3초 한도)를 브라우저의 구독 해제(네트워크 불필요)와 동시에 시작한다. id를 모르거나 한도 안에 지우지 못하면, 다음 전송 때 푸시 서비스가 구독이 끝났다고 답해(`gone`) 지워지거나 90일 정리로 지워진다 |
| 계정 삭제 | `api_delete_account`의 연쇄 삭제 |
| 다른 계정이 같은 브라우저에서 "알림 켜기" | 이전 계정의 행을 지우고 새 계정에 새로 만든다. 시작할 때의 갱신(`refresh_only: true`)으로는 옮겨지지 않는다 |
| 푸시 서비스가 구독이 끝났다고 답함(404, 410) | 결과를 반영할 때 바로 |
| 연속 5회 실패 | 결과를 반영할 때. 배치 전체가 실패한 경우는 세지 않는다 |
| 브라우저가 알려 준 만료 시각이 지남 | 시간별 정리 |
| 계정의 기기가 10개를 넘음 | 새 기기를 저장할 때, 가장 오래 갱신되지 않은 것부터 |
| 90일 동안 갱신 없음 | 시간별 정리. 갱신은 그 기기에서 현재 약관에 동의한 채 로그인해 몰입을 열 때 일어난다(하루에 한 번까지) |

기능이 꺼져 있으면 웹이 시작할 때 갱신하지 않는다. 시간별 정리는 꺼져 있어도 돌므로,
남은 행도 90일 뒤 지워진다.

## 보관 기간

시간마다 47분에 `molip-feature-data-retention` 작업이 정리한다. 표마다 한 번에
최대 5,000행이고, 밀린 행은 다음 시간에 이어서 지운다.

| 데이터 | 삭제 시점 |
|---|---|
| 구독(`push_subscriptions`) | 위 "구독이 지워지는 때" |
| 전송 기록(`reminder_deliveries`) | 알림 시각에서 7일 뒤 |
| 발송 묶음(`push_dispatch_batches`, 개인정보 없음) | 1일 뒤 |
| 매분 작업 실행 기록(`cron.job_run_details`) | 1일 뒤. 지우지 못하면 경고만 남기고 기능 데이터 정리는 그대로 반영한다 |
| pg_net 요청 대기열(`net.http_request_queue`) | worker가 요청을 집어 갈 때. 보통 몇 초지만 worker가 밀리거나 멈추면 그동안 남는다. 3분이 지나도 남은 배치 요청은 tick이 지운다(권한 문제로 못 지우면 그대로 남는다). dispatch 비밀, 구독 주소와 키, 제목이 들어 있다 |
| pg_net 응답(`net._http_response`) | 적어도 `pg_net.ttl`(기본 6시간) 동안 남고, 새 요청이 없으면 더 오래 남는다. 전송 결과(전송 기록 id, 결과, 상태 코드)나 오류 코드와 정해진 오류 문구만 담긴다 |

## 설정 값과 비밀

| 이름 | 둘 곳 | 형식 |
|---|---|---|
| `PUSH_REMINDERS_ENABLED` | Edge Function secret | `true`일 때만 켜짐 |
| `PUSH_VAPID_PUBLIC_KEY` | Edge Function secret | 압축하지 않은 P-256 공개 키 65바이트, padding 없는 base64url 87자(`B`로 시작) |
| `PUSH_VAPID_PRIVATE_KEY` | Edge Function secret | 위 공개 키의 개인 키 32바이트, padding 없는 base64url 43자 |
| `PUSH_VAPID_SUBJECT` | Edge Function secret(선택) | `mailto:<주소>` 또는 `https://` URL. 비우면 `https://www.molip.app` |
| `PUSH_DISPATCH_SECRET` | Edge Function secret | 32바이트 이상 난수, base64url 43자 이상(`[A-Za-z0-9_-]`) |
| `molip_push_dispatch_secret` | Supabase Vault | `PUSH_DISPATCH_SECRET`과 같은 값 |
| `molip_push_dispatch_url` | Supabase Vault | `https://ttxlbrejhfgiqqdgmfpp.supabase.co/functions/v1/api/api/v1/internal/push/dispatch` |

- 앞뒤 공백은 무시한다. 형식이 하나라도 틀리거나 두 VAPID 키가 한 쌍이 아니면
  기능은 꺼진 것으로 동작한다. 이때 Edge 로그에 `push_configuration_invalid` 경고가
  설정 이름만 담아 한 번 남는다. 값은 남기지 않는다.
- Vault URL은 `https://`로 시작하고 `/internal/push/dispatch`로 끝나야 한다.
  www 프록시가 아니라 Edge 주소를 직접 쓴다.
- 이 값들은 저장소, 이슈, `VITE_*`, GitHub secret에 넣지 않는다. 워크플로 동기화도
  하지 않는다.

## 켜기

개정 시행 뒤에 한다. 구독자가 없는 상태에서 발송부터 켜고, 웹 진입점은 마지막에
연다.

1. Data API의 노출 스키마에 `net`과 `vault`가 없는지 확인한다. 저장소에서는
   `supabase/config.toml`의 `[api] schemas`(지금 `public`, `graphql_public`), 운영
   프로젝트에서는 대시보드의 Data API 설정(Exposed schemas)이다. `net`이 노출되어
   있으면 `anon`과 `authenticated`가 pg_net 대기열의 비밀과 구독 정보를 읽을 수
   있으므로 켜지 않는다.
2. 운영자 기기에서 `node scripts/generate-push-keys.mjs`를 실행한다. 세 값은 표준
   출력에만 나온다. 파일로 저장하거나 저장소·이슈·채팅에 붙이지 않는다.
3. Supabase 대시보드의 Edge Function secrets에 `PUSH_VAPID_PUBLIC_KEY`,
   `PUSH_VAPID_PRIVATE_KEY`, `PUSH_DISPATCH_SECRET`을 넣는다. subject를 바꿀 때만
   `PUSH_VAPID_SUBJECT`를 넣는다.
4. Vault에 두 비밀을 만든다. 대시보드의 Vault 화면을 쓰거나, SQL 편집기에서 다음을
   실행하고 그 쿼리를 저장하지 않는다.

   ```sql
   select vault.create_secret(
     'https://ttxlbrejhfgiqqdgmfpp.supabase.co/functions/v1/api/api/v1/internal/push/dispatch',
     'molip_push_dispatch_url'
   );
   select vault.create_secret('<PUSH_DISPATCH_SECRET과 같은 값>', 'molip_push_dispatch_secret');
   ```

5. `select public._molip_set_push_dispatch(true);`를 실행한다.
   `{"dispatch_enabled": true, "scheduled": true}`가 나와야 한다. Vault 비밀이
   없거나 형식이 틀리면 `MOLIP_VALIDATION`(SQLSTATE 22023)으로 멈추고 아무것도
   바뀌지 않는다.
6. 마지막으로 Edge Function secret `PUSH_REMINDERS_ENABLED=true`를 넣는다.
7. `/health`의 `capabilities.push_reminders`가 `true`인지 확인하고, 본인 기기에서
   알림을 켜 할 일 알림 1건을 받아 본다.
8. 첫 주에는 상태별 개수와 위 "늦어서 버린 알림"의 개수만 본다.

   ```sql
   select status, count(*)
     from public.reminder_deliveries
    where fire_at > now() - interval '1 day'
    group by status;
   ```

## 끄기

잠시 멈출 때는 다음 두 단계만 한다.

1. `select public._molip_set_push_dispatch(false);`를 실행한다. 매분 작업이
   해제되고 `{"dispatch_enabled": false, "scheduled": false}`가 나온다.
2. Edge Function secret `PUSH_REMINDERS_ENABLED`를 `false`로 바꾼다. 경로는 기기
   끄기를 빼고 404가 되고, 웹은 다음 시작 때 이 사이트의 service worker 등록을
   해제한다.

저장된 구독은 그대로 남아 다시 켜면 쓰인다. 꺼져 있는 동안은 갱신되지 않으므로
90일 뒤 보관 정리로 지워진다.

기능을 아주 접을 때는 위 두 단계 뒤에 저장된 구독도 지운다. 전송 기록은 연쇄로
함께 지워진다.

```sql
delete from public.push_subscriptions;
```

어느 쪽이든 기기 끄기(`DELETE /push/subscriptions/:id`)와 서버 AI 동의
철회(`DELETE /plans/generation/consent`)는 계속 동작한다. 서버 AI 계획 생성을 끌
때는 [PLAN_GENERATION.md](PLAN_GENERATION.md)의 "끄기"를 따른다.

## 상태 확인

- tick은 실행할 때마다 다음 가운데 하나를 돌려준다. `settled`는 그 tick에서 결과를
  반영한 배치 수(응답을 받았거나 3분 동안 답이 없어 잃은 것으로 처리한 배치)다.
  - `{"status":"disabled"}`: 발송이 꺼져 있다. 아무것도 기록하거나 보내지 않는다.
  - `{"status":"unconfigured"}`: Vault 비밀이 없거나 형식이 틀렸다. 아무것도
    기록하거나 보내지 않는다.
  - `{"status":"waiting","settled":n}`: 앞 요청이 아직 `net.http_request_queue`에
    있어 새 배치를 보내지 않았다. 보낼 알림은 기록해 두었다가, 대기열이 움직인
    뒤에도 유예 안에 있으면 보낸다.
  - `{"status":"idle","settled":n}`: 보낼 알림이 없어 아무것도 보내지 않았다.
  - `{"status":"posted","settled":n,"batches":b,"messages":m}`: 배치 `b`개에
    메시지 `m`개를 보냈다.

  실제 발송을 일으키므로 tick을 손으로 실행하지 않는다. 실행 기록은
  `cron.job_run_details`에서 본다.
- 잃은 배치(답이 200이 아니거나 3분 동안 없음)는 다음으로 센다. 늘어나면 pg_net
  worker, Edge 로그, DB와 Edge의 시계를 확인한다.

  ```sql
  select count(*)
    from public.push_dispatch_batches
   where status = 'lost'
     and created_at > now() - interval '1 day';
  ```

- Edge 로그에는 배치마다
  `{"category":"push_dispatch","messages":n,"sent":n,"gone":n,"retry":n,"failed":n}`
  한 줄이 남는다. 주소, 키, 제목, 이용자 식별자는 남기지 않는다. 422로 거절한
  배치(`not_after` 포함)는 이 줄이 없고, Edge 함수 호출 기록에 상태 코드만 남는다.
- 내부 발송 경로가 5xx로 답하면 기존 Edge 오류 리포팅(Sentry)으로 간다.

## 비밀 교체

dispatch 비밀이 새었다고 의심되면 바로 바꾼다. 무엇이 샜는지에 따라 영향이 다르다.

- **비밀만 샌 경우**(예: Edge Function secret 화면이나 운영자 기기): 구독 주소와
  키가 없으므로 이용자에게 알림을 보낼 수는 없다. 다만 Edge를 거쳐 허용된 푸시
  서비스로 요청을 보내게 할 수는 있다.
- **pg_net 대기열이 샌 경우**: 대기열의 요청에는 비밀이 같은 배치의 구독 주소,
  키, 제목과 함께 들어 있다. 이것을 읽은 사람은 그 비밀로 Edge를 불러 그 기기들에
  아무 제목의 알림이나 보낼 수 있다. "비밀만으로는 이용자에게 닿지 않는다"는 이
  경우에 맞지 않는다. 아래 절차로 비밀을 바꾸고, "위험과 한계"의 노출 대응도 함께
  한다.

1. `select public._molip_set_push_dispatch(false);`로 발송을 멈춘다.
2. `node scripts/generate-push-keys.mjs`의 `PUSH_DISPATCH_SECRET` 값만 쓴다. Edge
   Function secret `PUSH_DISPATCH_SECRET`을 바꾼다.
3. Vault 값을 같은 값으로 바꾼다.

   ```sql
   select vault.update_secret(
     (select id from vault.secrets where name = 'molip_push_dispatch_secret'),
     '<새 값>'
   );
   ```

4. `select public._molip_set_push_dispatch(true);`로 다시 켠다.

멈춘 사이에 알림 시각이 10분 넘게 지난 알림은 보내지 않는다.

VAPID 키는 새었을 때만 바꾼다. 브라우저의 구독은 만들 때 쓴 공개 키에 묶여 있어서,
키를 바꾸면 기존 구독이 모두 거절되고 연속 실패로 지워진다. 이용자는 설정에서
알림을 다시 켜야 한다.

## 백업과 복원

일일 백업(`docs/OPERATIONS.md`)에는 Vault 비밀, pg_net 요청과 응답, pg_cron 실행
기록(`cron.job_run_details`)이 실리지 않는다. 그래서 발송을 켜도 일일 백업과 복원
연습은 그대로 돈다. PR #43의 백업 리허설("Rehearse backup and restore with
synthetic data", GitHub Actions job 146669240598)이 이것을 확인했다.

- `supabase/fixtures/backup_rehearsal.sql`이 합성 Vault 비밀을 만들고(로그에
  `rehearsal_vault_secret_created`) pg_net 요청 하나를 대기열에 넣었다.
- 이어서 Supabase CLI 2.109.1로 받은 데이터 dump에는 `auth`, `public`, `storage`,
  `supabase_functions`의 표만 있었다.
- 복원 필터는 "Restoring schemas auth, public; left out 10 tables."를 출력했고,
  뺀 표에는 행이 없었다.
- 복원 확인은 "Restore verified: 45 tables, 19 rows."였다. `push_subscriptions`,
  `reminder_deliveries`, `push_dispatch_batches`도 한 행씩 돌아왔다.

복원하면 `push_reminder_settings.dispatch_enabled`가 공개 데이터와 함께 돌아오고,
`docs/OPERATIONS.md`의 복원 4단계(`cron-jobs.sql`)가 백업 시점에 있던
`molip-push-dispatch` 작업도 다시 등록한다. 그래서 백업 시점에 발송이 켜져 있었다면
tick이 매분 돈다. 두 Vault 비밀(`molip_push_dispatch_url`,
`molip_push_dispatch_secret`)은 돌아오지 않으므로 아래 순서로 다시 만들어야 한다.
그 전까지 tick은 `unconfigured`로 답하고 아무것도 보내지 않으며, 비밀이 생기면
바로 다시 보낸다. 매일의 복원 연습도 같은 작업을 연습용 DB에 다시 등록하지만, 그
DB에는 Vault 비밀이 없어 아무것도 보내지 않는다.

`posted` 상태로 돌아온 배치의 `net_request_id`는 새 DB의 pg_net id와 겹칠 수
있다(추정). 겹치면 tick이 다른 요청의 응답을 그 배치의 결과로 반영하거나, 그 id의
요청이 대기열에 있는 동안 새 배치를 보내지 않는다. 그래서 비밀을 다시 만들기 전에
다음을 실행한다.

```sql
update public.push_dispatch_batches
   set status = 'lost', applied_at = now()
 where status = 'posted';
update public.reminder_deliveries
   set status = 'failed', updated_at = now()
 where status = 'pending';
```

그다음 두 Vault 비밀을 다시 만든다. 이미 있으면 `vault.update_secret`으로 값을
맞춘다.

## 위험과 한계

- **pg_net 대기열.** pg_net은 보낼 요청을 URL, 헤더, 본문 그대로
  `net.http_request_queue`에 두었다가 worker가 집어 갈 때 지운다. 여기에는 dispatch
  비밀, 구독 주소와 키, 최대 100자의 제목이 들어 있다. Vault는 저장된 값만
  암호화하므로, 헤더에는 비밀이 평문으로 있다. 보통은 몇 초 머물지만 worker가
  밀리거나 멈추면 그동안 계속 남는다.
  - pg_net으로 보내는 것은 무엇이든 로그인할 수 있는 모든 DB 역할이 읽을 수 있다고
    보고 다룬다. `PUBLIC`이 이 표들에 모든 권한을 갖고 있고 그 권한은
    `supabase_admin`이 준 것이라, `postgres`로 권한을 회수(revoke)해도 아무것도
    바뀌지 않는다. RLS 정책도 걸 수 없다.
  - `net` 스키마를 Data API로 노출하면 `anon`과 `authenticated`도 대기열을 읽게
    된다. 켜기 전과 Data API 설정을 바꿀 때마다 `net`과 `vault`가 노출 스키마에
    없는지 확인한다.
  - 노출되었을 수 있으면(노출 스키마에 `net`이 들어간 적이 있거나, 믿을 수 없는
    역할이 DB에 로그인할 수 있었다면) 바로 dispatch 비밀을 바꾸고("비밀 교체"),
    구독 주소·키·제목이 새었을 수 있는 개인정보 유출로 보고 평가한다.
  - tick이 앞 요청이 남아 있으면 새 배치를 보내지 않고 3분 지난 요청을 지우는 것,
    Edge가 `not_after`가 지난 배치를 거절하는 것은 대기열에 머무는 양과 시간을
    줄일 뿐 이 위험을 없애지 않는다.
  - 참고:
    [Database roles can read request headers queued by pg_net](https://supabase.com/docs/guides/troubleshooting/database-roles-can-read-request-headers-queued-by-pg_net-ad6357),
    [Revoking access to pg_net objects has no effect](https://supabase.com/docs/guides/troubleshooting/revoking-access-to-pg_net-objects-has-no-effect-0bbc16)
- **SSRF.** 이용자가 보낸 주소로 서버가 요청을 보내므로, DB와 Edge가 같은 허용
  호스트를 따로 확인한다. https만 받고 리디렉션은 따르지 않는다.
- **도착 보장 없음.** 알림은 기기, 브라우저, 네트워크, 푸시 서비스 상태에 따라
  늦거나 오지 않을 수 있다. 10분 넘게 늦은 알림은 버리고, 결과를 모르면 다시
  보내지 않는다. 10분 동안 약 5,000건보다 많이 몰리면 유예 안에 보내지 못한
  알림이 생긴다.
- **잠금 화면.** 제목 표시를 켜 두면 잠금 화면에 할 일 제목이 보인다. 설정에서 끌
  수 있고, 계정의 모든 기기에 적용된다.
- **iPhone과 iPad.** Safari 공유 메뉴의 "홈 화면에 추가"로 설치한 뒤에만 알림을 켤
  수 있다.
- **알림 문구.** 서버 문구는 `src/locales` 밖에 있다. `api_test.ts`가 4개 언어의
  키와 자리표시자를 확인하지만, 일본어와 중국어 번역은 사람이 검토해야 한다.
