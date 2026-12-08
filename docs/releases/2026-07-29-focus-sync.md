# 2026-07-29 포커스 동기화 릴리스

포커스 세션을 기기 사이에 동기화한 2026-07-29 릴리스(`54e93d7`, "feat: sync
focus sessions across devices")에만 해당하던 배포 문장입니다.
[배포 체크리스트](../DEPLOYMENT.md)에서 옮겨 왔고, 옮기기 직전의 표현을 그대로
둡니다.

- 문장이 처음 들어간 `54e93d7`에서는 프런트 호스트가 Sites였고, `98612d1`
  (2026-08-02)부터 같은 문장을 Vercel 기준으로 적었습니다.
- post-promotion smoke 실패에 관한 문장은 smoke 단계를 추가한 `f99b64d`
  (2026-08-12)에서 아래 rollback 제한과 같은 표현으로 들어왔습니다.

## 인증 저장소 분리와 재로그인

이번 포커스 동기화 릴리스는 인증 저장소 키도 버전 분리합니다. 구형 탭의
토큰 갱신이나 로그아웃이 신형 탭의 세션을 덮어쓰지 못하게 하기 위한 조치이며,
기존 사용자는 배포 후 한 번만 다시 로그인합니다. 구형 refresh token을 신형
저장소로 복사하지 마세요.

## maintenance window

배포 체크리스트의 workflow 직렬 순서에서 두 단계에 이 릴리스의 표시가 붙어
있었습니다.

> 5. migration 적용 — 이 시점부터 maintenance window 시작

> 12. `production-smoke-<commit SHA>` artifact와 구버전 탭 새로고침 확인 —
>     maintenance window 종료

migration은 5-argument CAS RPC를 추가하는 동시에 기존
`api_timer_action(text, uuid, text)`를 replay-only로 바꿉니다. 24시간 안의
동일 idempotency key 재전송은 저장된 응답을 복구하지만, fresh legacy
`start/pause/resume/stop`과 authenticated direct RPC 호출은 `409 conflict`로
fail-closed 됩니다. 타이머 테이블의 전환 guard도 transaction-local v2
capability를 요구하므로 migration 전에 구형 함수 본문에 진입해 잠금 대기하던
요청까지 커밋 뒤 행 변경 시점에 롤백됩니다. DB 적용부터 새 Edge와 준비된 Vercel
deployment 승격 사이에는
구버전 timer 조작이 의도적으로 실패하는 짧은 maintenance window가 생깁니다.
이는 구버전의 늦은 `stop`이 다른 기기의 새 timer를 종료하는 데이터 오염보다
안전합니다.

## 롤백

- timer revision 전환 뒤에는 이전 Vercel/Edge를 rollback 대상으로 사용하지
  않습니다. 이전 코드는 fresh timer command를 보낼 수 없으므로 항상 current
  v2 version을 재배포하거나 forward-fix합니다.
- release가 DB 또는 Edge 단계 이후 실패하면 원인 수정 후 같은 workflow를
  재실행하거나 forward-fix합니다. DB push는 이미 적용된 migration을 다시 만들지
  않으며, 준비한 current Vercel deployment를 승격해 maintenance window를 닫습니다.
- post-promotion smoke가 실패해도 이전 Vercel/Edge로 되돌리지 않습니다. 먼저 www
  alias가 handoff의 exact deployment를 가리키는지 확인하고, 같은 current deployment
  재승격 또는 새 forward-fix를 거친 뒤 smoke phase를 같은 값으로 다시 실행합니다.
