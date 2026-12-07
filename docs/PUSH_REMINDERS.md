# 할 일 알림 (Web Push)

알림을 켠 할 일은 시작 시각에서 설정한 분만큼 앞서, 이용자가 설정에서 "알림 켜기"를
누른 기기로 Web Push 알림이 간다. 알림을 누르면 `/today`가 열린다. 알림에 할 일
제목을 보일지는 계정 단위 설정이며 기본은 표시다.

이 기능은 꺼진 상태로 출시된다. 개인정보 처리방침과 이용약관 개정(구독 정보 처리와
푸시 서비스 4사로의 국외 이전)이 시행되기 전에는 켜지 않는다. 꺼져 있을 때는 다음이
성립한다.

- `/health`의 `capabilities.push_reminders`가 `false`이고, 아래 경로는 모두 404
  `not_found`다.
- 매분 발송 작업(`molip-push-dispatch`)이 `cron.job`에 없다.
- 웹에는 알림 구역이 없고 service worker를 등록하지 않는다.

## 구조

```text
pg_cron(매분) ─→ _molip_push_dispatch_tick()
                  ├─ 지난 배치의 pg_net 응답을 읽어 결과 반영 (_molip_push_apply_results)
                  ├─ 보낼 알림을 골라 배치 하나 생성 (_molip_push_claim_batch)
                  └─ net.http_post ─→ Edge POST /internal/push/dispatch
                                        ├─ 메시지마다 RFC 8291 암호화, RFC 8292 VAPID 서명
                                        ├─ 푸시 서비스(Google, Apple, Mozilla, Microsoft)로 전송
                                        └─ 결과 코드만 HTTP 응답으로 반환
```

| 단계 | 담당 | 위치 |
|---|---|---|
| 구독 저장·삭제, 제목 표시 설정 | DB | `supabase/migrations/20261207100000_push_reminders.sql`의 `api_*` |
| 보낼 알림 고르기, 결과 반영, 보관 정리 | DB | 같은 파일의 `_molip_push_claim_batch`, `_molip_push_apply_results`, `_molip_purge_expired_feature_data` |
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
  `last_success_at`만 읽을 수 있다. 구독 주소와 키는 어느 API 역할도 읽지 못한다.
- 할 일 제목은 제목 표시를 허락한 이용자의 것만, 100자로 잘려 DB를 떠난다.

## HTTP 경로

| 경로 | 인증 | 약관 동의 필요 | 성공 | 오류 |
|---|---|---|---|---|
| `GET /push/settings` | 이용자 JWT | 예 | 200 `{"vapid_public_key","show_task_title"}` | 403 `consent_required`, 404(꺼짐) |
| `PATCH /push/settings` `{"show_task_title": false}` | 이용자 JWT | 예 | 200, GET과 같은 형태 | 422, 403, 404 |
| `PUT /push/subscriptions` | 이용자 JWT | 예 | 200 `{"subscription":{"id","created_at","updated_at"}}` | 422, 409, 403, 404 |
| `DELETE /push/subscriptions/:id` | 이용자 JWT | 아니오 | 204 | 422(uuid 아님), 404(없음·꺼짐) |
| `POST /internal/push/dispatch` | `x-molip-dispatch-secret` | 해당 없음 | 200 `{"results":[…]}` | 401, 405, 413, 415, 422, 404(꺼짐) |

- `PUT /push/subscriptions`의 본문은
  `{"endpoint","keys":{"p256dh","auth"},"expiration_time"}`이다.
  `expiration_time`은 ms 정수나 `null`이다. 같은 주소로 다시 보내면 같은 행을
  갱신한다. 다른 계정이 쓰던 주소면 그 행을 지우고 호출자에게 새로 만든다.
  응답에는 주소와 키가 없다.
- 기기 삭제는 로그아웃 중에도 불리므로, 새 약관 버전에 아직 동의하지 않았어도
  동작한다. 서버 AI 동의 철회(`DELETE /plans/generation/consent`)도 같다.
- 새 요청에는 멱등성 키가 필요 없다. 모두 본래 멱등이다.
- 브라우저는 `PUT`을 보내기 전에 preflight를 하므로, CORS 허용 메서드에 `PUT`이
  들어 있다.

## 발송 규칙

알림 시각은
`((scheduled_date + planned_start_time) at time zone 프로필 시간대) - reminder_offset_minutes분`이다.
시간대가 잘못되어 있으면 UTC로 계산한다. tick은 이 시각이 `(지금 - 10분, 지금]`에
있는 할 일만 고른다. 알림이 켜져 있고, 완료되지 않았고, 삭제되지 않았고, 유효한
구독이 있어야 한다. 같은 (구독, 할 일, 알림 시각)은 한 번만 보낸다.

푸시 서비스의 응답은 이렇게 처리한다.

| 결과 | 조건 | 처리 |
|---|---|---|
| `sent` | 200, 201, 202 | 전송 완료. 구독의 실패 수를 0으로 |
| `gone` | 404, 410 | 구독 삭제 |
| `retry` | 429, 5xx, 네트워크 오류, 시간 초과, 20초 안에 시작하지 못함 | 시도 3회 미만이고 10분 유예 안이면 다음 tick에 다시. 아니면 실패 |
| `failed` | 그 밖의 상태, 허용 목록 밖 주소, 쓸 수 없는 키 | 구독의 실패 수 +1. 5회 연속이면 구독 삭제 |

Edge가 200과 올바른 결과 목록으로 답하지 않으면(시간 초과, 형식 오류, 3분 동안
응답 없음) 그 배치 전체를 실패로 두고 다시 보내지 않는다. 이미 도착한 알림을 한 번
더 보내는 것보다 하나를 놓치는 편을 고른 것이다.

시간 한도는 다음과 같다.

- 푸시 요청 하나 5초, 동시에 10개.
- 요청이 도착하고 20초가 지나면 새 전송을 시작하지 않는다. 그 메시지는 보내지
  않았으므로 `retry`로 답한다. 다시 보내도 중복이 생기지 않는다.
- pg_net은 30초를 기다린다. 위 한도 덕분에 Edge의 답은 그 안에 돌아온다.

배치는 메시지 50개, 본문 256 KiB까지다. 메시지의 키는 `delivery_id`, `task_id`,
`endpoint`, `p256dh`, `auth`, `locale`, `time_zone`, `title`, `starts_at`,
`offset_minutes`뿐이다. `title`은 제목을 숨긴 이용자면 `null`이고, 아니면 DB가
100자로 자른 값(넘으면 99자 + "…")이다. 계약을 벗어난 배치는 422로 거절하고 아무것도
보내지 않는다.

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

## 보관 기간

시간마다 47분에 `molip-feature-data-retention` 작업이 정리한다. 표마다 한 번에
최대 5,000행이고, 밀린 행은 다음 시간에 이어서 지운다.

| 데이터 | 삭제 시점 |
|---|---|
| 구독(`push_subscriptions`) | 기기에서 알림 끄기·로그아웃·계정 삭제, 푸시 서비스의 `gone`, 연속 5회 실패, 90일 동안 갱신 없음, 만료. 계정당 최대 10개(가장 오래 갱신되지 않은 것부터 삭제) |
| 전송 기록(`reminder_deliveries`) | 알림 시각에서 7일 뒤 |
| 발송 묶음(`push_dispatch_batches`, 개인정보 없음) | 1일 뒤 |
| 매분 작업 실행 기록(`cron.job_run_details`) | 1일 뒤. 지우지 못하면 경고만 남기고 기능 데이터 정리는 그대로 반영한다 |
| pg_net 응답(`net._http_response`) | pg_net 기본 보존 기간(약 6시간, 추정). 결과 코드만 담긴다 |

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

1. 운영자 기기에서 `node scripts/generate-push-keys.mjs`를 실행한다. 세 값은 표준
   출력에만 나온다. 파일로 저장하거나 저장소·이슈·채팅에 붙이지 않는다.
2. Supabase 대시보드의 Edge Function secrets에 `PUSH_VAPID_PUBLIC_KEY`,
   `PUSH_VAPID_PRIVATE_KEY`, `PUSH_DISPATCH_SECRET`을 넣는다. subject를 바꿀 때만
   `PUSH_VAPID_SUBJECT`를 넣는다.
3. Vault에 두 비밀을 만든다. 대시보드의 Vault 화면을 쓰거나, SQL 편집기에서 다음을
   실행하고 그 쿼리를 저장하지 않는다.

   ```sql
   select vault.create_secret(
     'https://ttxlbrejhfgiqqdgmfpp.supabase.co/functions/v1/api/api/v1/internal/push/dispatch',
     'molip_push_dispatch_url'
   );
   select vault.create_secret('<PUSH_DISPATCH_SECRET과 같은 값>', 'molip_push_dispatch_secret');
   ```

4. `select public._molip_set_push_dispatch(true);`를 실행한다.
   `{"dispatch_enabled": true, "scheduled": true}`가 나와야 한다. Vault 비밀이
   없거나 형식이 틀리면 `MOLIP_VALIDATION`(SQLSTATE 22023)으로 멈추고 아무것도
   바뀌지 않는다.
5. 마지막으로 Edge Function secret `PUSH_REMINDERS_ENABLED=true`를 넣는다.
6. `/health`의 `capabilities.push_reminders`가 `true`인지 확인하고, 본인 기기에서
   알림을 켜 할 일 알림 1건을 받아 본다.
7. 첫 주에는 상태별 개수만 본다.

   ```sql
   select status, count(*)
     from public.reminder_deliveries
    where fire_at > now() - interval '1 day'
    group by status;
   ```

## 끄기

1. `select public._molip_set_push_dispatch(false);`를 실행한다. 매분 작업이
   해제되고 `{"dispatch_enabled": false, "scheduled": false}`가 나온다.
2. Edge Function secret `PUSH_REMINDERS_ENABLED`를 `false`로 바꾼다. 경로는 404가
   되고, 웹은 다음 시작 때 이 사이트의 service worker 등록을 해제한다.

저장된 구독은 지우지 않는다. 다시 켜면 그대로 쓰이고, 쓰이지 않으면 90일 뒤 보관
정리로 지워진다.

## 상태 확인

- tick은 실행할 때마다 상태를 돌려준다. `{"status":"disabled"}`는 발송이 꺼져
  있다는 뜻이고, `{"status":"unconfigured"}`는 Vault 비밀이 없거나 형식이 틀렸다는
  뜻이다. 그 밖에는 `{"status":"idle","settled":n}`과
  `{"status":"posted","settled":n,"messages":n}`이 있다. `settled`는 결과를 반영한
  지난 배치 수다. 실제 발송을 일으키므로 tick을 손으로 실행하지 않는다. 실행 기록은
  `cron.job_run_details`에서 본다.
- Edge 로그에는 배치마다
  `{"category":"push_dispatch","messages":n,"sent":n,"gone":n,"retry":n,"failed":n}`
  한 줄이 남는다. 주소, 키, 제목, 이용자 식별자는 남기지 않는다.
- 내부 발송 경로가 5xx로 답하면 기존 Edge 오류 리포팅(Sentry)으로 간다.

## 비밀 교체

dispatch 비밀이 새었다고 의심되면 바로 바꾼다. 이 비밀만으로는 이용자에게 알림을
보낼 수 없다. 구독 주소와 키는 DB와 브라우저만 갖고 있다. 하지만 Edge를 거쳐 푸시
서비스로 요청을 보내게 할 수는 있다.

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

일일 백업(`docs/OPERATIONS.md`)에는 Vault 비밀도, pg_cron과 pg_net의 데이터도
들어가지 않는다. 복원하기 전에 발송이 켜져 있었다면, 복원 뒤 두 Vault 비밀
(`molip_push_dispatch_url`, `molip_push_dispatch_secret`)을 다시 만들고
`select public._molip_set_push_dispatch(true);`를 다시 실행한다.

## 위험과 한계

- **pg_net 대기열.** pg_net을 쓸 수 있는 DB 역할은, pg_net이 보내기 전 몇 초 동안
  대기열에 있는 요청의 헤더와 본문을 읽을 수 있다. 여기에는 dispatch 비밀, 구독
  주소와 키, 최대 100자의 제목이 들어 있다. `net` 스키마는 Data API로 노출되지
  않는다. 참고:
  [Database roles can read request headers queued by pg_net](https://supabase.com/docs/guides/troubleshooting/database-roles-can-read-request-headers-queued-by-pg_net-ad6357)
- **SSRF.** 이용자가 보낸 주소로 서버가 요청을 보내므로, DB와 Edge가 같은 허용
  호스트를 따로 확인한다. https만 받고 리디렉션은 따르지 않는다.
- **도착 보장 없음.** 알림은 기기, 브라우저, 네트워크, 푸시 서비스 상태에 따라
  늦거나 오지 않을 수 있다. 10분 넘게 늦은 알림은 버리고, 결과를 모르면 다시
  보내지 않는다.
- **잠금 화면.** 제목 표시를 켜 두면 잠금 화면에 할 일 제목이 보인다. 설정에서 끌
  수 있다.
- **iPhone과 iPad.** Safari 공유 메뉴의 "홈 화면에 추가"로 설치한 뒤에만 알림을 켤
  수 있다.
- **알림 문구.** 서버 문구는 `src/locales` 밖에 있다. `api_test.ts`가 4개 언어의
  키와 자리표시자를 확인하지만, 일본어와 중국어 번역은 사람이 검토해야 한다.
