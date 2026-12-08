# Task 상태·저장 계약

이 문서는 Molip 웹의 Task 상태와 서버 동기화 경계를 정의합니다. UI를
수정할 때 `App.tsx`의 화면 상태, `taskState.ts`의 서버 상태, 편집 draft를
다시 하나의 객체로 합치지 않습니다.

## 상태 소유권

| 상태 | 소유자 | 규칙 |
| --- | --- | --- |
| 서버 Task | normalized entity state | Task 한 건은 `entitiesById`에 한 번만 저장 |
| 화면 목록 | query ID 배열 | 오늘·검색·날짜별 결과는 Task 복사본이 아니라 ID 순서만 저장 |
| 편집 중 값 | `useTaskDraftSync` | 서버 Task와 분리하고 dirty field만 기록 |
| 타이머 | timer state | 서버 snapshot과 monotonic 관찰 시각으로 표시 |
| 기록 | report cache | 사용자·시간대·기간·anchor가 같은 요청만 공유 |

서버 Task에는 단조 증가하는 `version`이 있습니다. PATCH·완료·삭제는 편집을
시작한 `base_version`을 보내며, 서버가 달라졌으면 `409`로 거절합니다.

## 편집 저장 흐름

```mermaid
stateDiagram-v2
    [*] --> Clean
    Clean --> Dirty: 사용자가 필드 변경
    Dirty --> Dirty: 유효하지 않은 중간 입력\n로컬 안전 저장만 갱신
    Dirty --> Saving: 마지막 입력 후 900ms\n또는 최대 5초
    Saving --> Saved: version 일치·서버 승인
    Saving --> Dirty: 저장 중 새 입력\n승인 결과에 재기준화
    Saving --> Conflict: base_version 불일치
    Saving --> Error: 연결·서버 오류
    Conflict --> Dirty: 최신 서버 기준으로\n내 변경 유지
    Conflict --> Clean: 서버 변경 사용
    Error --> Saving: online·명시적 재시도
    Saved --> Clean: dirty field 없음
```

- 입력 이벤트마다 요청하지 않습니다.
- 현재 빠른 편집 패널은 자동 저장을 끄고(`autoSave: false`) 사용자가 `변경 저장`을
  누를 때만 flush합니다. 위 상태도의 debounce 경로는 자동 저장을 켠 구성에서의
  계약이며, 두 방식 모두 같은 draft·conflict 규칙을 씁니다.
- draft는 외부 store에 있고 화면은 `useTaskDraft`/`useTaskDraftSelector`로
  구독합니다. 키 입력 한 번이 편집 패널 밖의 화면을 다시 그리지 않습니다.
- Task별 queue는 직렬이고 서로 다른 Task는 병렬로 저장할 수 있습니다.
- 같은 Task에서 요청 전까지 발생한 변경은 하나의 최소 PATCH로 합칩니다.
- 저장 중 같은 필드를 다시 입력해도 이전 요청의 성공 응답을 원격 충돌로
  오인하지 않습니다.
- `visibilitychange`, `pagehide`, `online`에서는 가능한 저장을 시도합니다.
  완료되지 않은 draft는 사용자별 `localStorage` key에 dirty field만 남겨
  다음 진입 때 복구합니다.

## mutation과 cache

첫 화면은 `GET /api/v1/bootstrap` 한 번으로 프로젝트, 타이머 snapshot, 필터가
적용된 Task page, 어제·오늘·내일 계획을 함께 받습니다. 라우트가 없는 이전 배포나
Task page가 한 번에 담기지 않는 계정에서는 기존 개별 조회로 자동 되돌아갑니다.

| 동작 | 즉시 반영 | 추가 조회 |
| --- | --- | --- |
| 생성 | 반환된 Task를 entity/query에 삽입 | 없음 |
| 편집 | 반환된 Task로 entity를 교체 | 없음 |
| 완료·취소 | 반환된 Task로 entity를 교체 | 반복 다음 발생분이 생겼을 때만 해당 Task 조회 |
| 삭제 | entity와 모든 query ID에서 제거 | 없음 |
| 타이머 pause·stop | timer snapshot 반영 | 누적 시간이 바뀐 Task 한 건만 조회 |

Task mutation은 전체 어제·오늘·내일 목록을 다시 받지 않습니다. 일정 날짜가
바뀌면 현재 메모리에 있는 관련 query membership만 고치고, 기록 화면이 열려
있을 때만 영향받은 기간을 다시 확인합니다.

목록·날짜·기록 요청은 새 요청이 시작되면 이전 요청을 취소합니다. 이미
출발한 오래된 응답도 request revision과 Task `version`보다 뒤처지면
적용하지 않습니다.

## 일정 입력 계약

- 일정이 없는 Task는 날짜·시각 기본값을 화면에만 가짜로 표시하지 않습니다.
- `일정 추가`를 선택한 시점에만 기본 날짜와 시각을 draft에 넣습니다.
- `end_time` 방식은 시작·종료 시각을 받습니다.
- `duration` 방식은 시작 시각과 소요 분을 받고 서버가 종료 시각을 계산합니다.
- 일정 변경은 독립적인 deadline인 `due_at`을 지우지 않습니다.
- 알림은 일정 날짜와 시작 시각이 있을 때만 설정할 수 있습니다.
- 반복 완료는 같은 transaction에서 다음 발생분을 정확히 한 번 생성합니다.

알림 설정의 저장·검증과 실제 알림 전달은 별도 경계입니다. 전달은 Web Push이며
서버가 `/health`의 `push_reminders`를 켠 때만 동작합니다. 꺼져 있으면 UI는
알림을 보낸다고 말하지 않고(일정 편집기 도움말, 설정에 알림 구역 없음)
service worker도 등록하지 않습니다.

웹의 기기 구독 상태는 다음 규칙을 따릅니다.

- 권한 요청과 `/sw.js` 등록은 설정의 "알림 켜기" 클릭 안에서만 합니다. 순서는
  권한 → 등록 → `GET /push/settings`의 VAPID 키로 구독 →
  `PUT /push/subscriptions`(`refresh_only: false`) 1회입니다. 다른 계정이 이
  브라우저에서 켜 둔 구독을 가져오는 것은 이 클릭뿐입니다.
- 구독의 서버 id는 메모리에만 둡니다. 새 브라우저 저장 키는 없고, 새로 고친 뒤에는
  시작할 때의 갱신 PUT이 id를 다시 돌려줍니다.
- 앱이 시작할 때 기능이 켜져 있고 권한과 구독이 있으면 `refresh_only: true`인 PUT
  1회로 갱신하며 권한은 다시 묻지 않습니다. 서버는 이 계정이 이미 가진 행만
  갱신하고, 없으면 404로 답합니다. 404이면 서버에 더 묻지 않고 이 기기의 구독과
  `/sw.js` 등록을 지우며, 설정은 이 기기를 꺼짐으로 보입니다. 기능이 꺼져 있으면
  남은 `/sw.js` 등록을 해제합니다.
- "이 기기에서 알림 끄기"는 서버 DELETE → `unsubscribe` → 등록 해제 순서입니다.
  서버에 행이 없으면(404) 이미 지워진 것으로 봅니다. 이 페이지가 id를 모르면(시작
  갱신이 아직 답하지 않음) PUT 없이 기기에서만 끕니다. 그 서버 행은 다음 알림 때
  푸시 서비스의 "구독 없음" 응답이나 90일 정리가 지웁니다.
- 로그아웃은 서버 DELETE(최대 3초, 실패해도 진행)와 로컬 정리(`unsubscribe` →
  등록 해제)를 동시에 시작합니다. DELETE는 세션이 아직 유효할 때 바로 나가므로
  브라우저 API가 느려도 빠지지 않고, 로컬 정리는 네트워크를 기다리지 않으므로
  오프라인에서도 이 기기로 알림이 오지 않게 됩니다. 브라우저 API가 답하지 않아도
  이 단계 전체를 5초 뒤에 멈추고 로그아웃을 계속하며, 남은 것은 로그인하지 않은
  상태로 앱이 열릴 때 서버 호출 없이 지웁니다. `DELETE /push/subscriptions/:id`는
  서버에서 기능이 꺼져 있어도 동작합니다.
- 알림을 누르면 service worker는 같은 origin의 URL만 그 href 그대로 엽니다(`//`나
  `/\`로 시작하는 경로는 `/today`). Molip 창이 열려 있으면 그 창에 초점을 옮기고
  `{type: "molip:navigate", url}`을 보내며, 앱은 URL을 다시 검증한 뒤 새로 고침
  없이 화면을 옮깁니다. 입력 중인 내용이 사라지지 않게 하려는 것입니다. 열린 창이
  없으면 새 창을 엽니다.
- "알림에 할 일 제목 표시"는 계정 단위 설정입니다. PATCH가 실패하면 스위치를
  되돌리고 저장 실패 문구를 보입니다.

## 완료와 타이머

실행 중 Task를 완료하면 서버는 같은 transaction에서 다음을 수행합니다.

1. 실행 segment를 현재 서버 시각까지 기록
2. timer를 `stopped`로 변경
3. Task 누적 시간을 갱신
4. Task 완료 시각과 version 갱신
5. 반복 Task라면 다음 발생분 생성

완료·삭제 Task의 timer start/resume은 DB에서 거절합니다. UI의 disabled
상태는 편의를 위한 피드백이며 무결성 경계가 아닙니다.

## 오류와 복구

- API는 취소, timeout, offline, rate limit, 5xx, 잘못된 성공 응답을 구분합니다.
- 401이 동시에 발생해도 세션 refresh는 한 번만 실행합니다.
- `/auth/me`가 refresh와 1회 재시도 뒤에도 401이면 응답을 만든 사용자와
  stable `session_id` lineage가 현재 v2 저장소와 일치할 때만 세션을 지웁니다.
  같은 사용자의 더 새 로그인 lineage가 이미 저장됐다면 보존하고 그 세션으로
  bootstrap을 다시 시작합니다.
- 충돌은 사용자의 dirty 값을 보존한 채 최신 서버 Task를 기준으로 다시
  선택할 수 있게 합니다.
- 앱 렌더 오류는 전역 error boundary에서 재시도·새로고침을 제공합니다.
- 로딩, 빈 목록, 저장 중, 종료, 오류, 충돌, draft 복구 상태에는 각각
  텍스트 피드백이 있어야 하며 색이나 그림자만으로 상태를 전달하지 않습니다.

## 변경 시 필수 회귀 검사

1. typing 중 API 호출 수가 늘지 않는가
2. 저장 한 번이 dirty field만 보내는가
3. 저장 중 같은 필드 재입력이 남는가
4. background refresh가 dirty field를 덮지 않는가
5. 실제 같은-field 원격 변경만 conflict가 되는가
6. due-only·date-only Task에 임의 시각이 생기지 않는가
7. 완료 재시도가 `completed_at`과 반복 발생분을 중복 생성하지 않는가
8. 실행 중 완료가 timer와 Task를 원자적으로 끝내는가
9. 오래된 응답이 더 높은 Task version을 덮지 않는가
10. 키보드, reduced motion, forced colors에서도 조작과 상태가 구분되는가
