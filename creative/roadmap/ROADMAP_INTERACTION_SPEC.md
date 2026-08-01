# Molip Roadmap Creation Interaction Spec

## 1. 핵심 결정

### 전역 action은 발견용, 인라인 composer는 실행용

상단 `+ 단계`를 누르면 modal이 뜨지 않는다. 현재 보기의 가장 자연스러운 삽입점이
활성화되고 그 위치로 스크롤·focus한다.

- 보드: 마지막 ghost column 또는 선택한 두 column 사이
- 길: rail의 마지막 ghost node 또는 stage 사이 `+`
- 테이블: 선택 행 다음의 inline stage row
- 모바일: 현재 stage 아래의 compact sheet가 아닌 inline card

### 생성에 필요한 필수값은 하나

- 단계: 이름
- 할 일: 제목

기간, 일정, 예상 시간은 선택 chip으로 후속 입력한다. 프로젝트와 단계는 진입한
맥락에서 상속한다.

## 2. 단계 추가 플로우

### Idle

- 상단에 `+ 단계`
- 마지막 위치에 border가 없는 quiet ghost action
- stage 사이에는 hover 또는 keyboard focus 때만 `+` 삽입점 노출

### Compose

1. 진입점을 누르면 해당 slot이 200ms 동안 실제 stage 폭으로 열린다.
2. 제목 input에 focus하고 `단계 이름` placeholder를 표시한다.
3. 아래에는 `기간 추가` chip과 `취소`만 둔다.
4. `Enter`는 생성, `Esc`는 닫기, `Tab`은 기간 chip으로 이동한다.
5. 비어 있는 `Enter`는 submit하지 않고 input을 한 번 강조한다.

### Commit

1. client가 UUID와 idempotency key를 생성한다.
2. stage를 `pending` 상태로 즉시 삽입한다.
3. 인접 stage는 FLIP 방식으로 240ms 재배치한다.
4. 생성 stage의 border와 배경이 ghost에서 surface로 200ms 전환된다.
5. 성공하면 작은 상태 text `추가됨`이 700ms 뒤 사라진다.
6. 실패하면 stage를 제거하지 않고 input 상태로 복귀하며 값과 위치를 보존한다.

### 연속 생성

- `Enter`: 생성 후 닫기
- `Cmd/Ctrl + Enter`: 생성 후 다음 slot에 새 composer 유지

## 3. 단계 안의 할 일 추가 플로우

### 진입점

- 단계 header 옆 작은 `+`: 빠른 추가
- stage 하단 `+ 할 일`: 가장 명확한 기본 진입점
- table에서는 각 stage group의 마지막 inline row
- shortcut은 선택 stage가 있을 때 `N`

### Compose

1. 버튼 자리에 composer가 열리고 목록은 밀려나지 않도록 그 위치에서 확장한다.
2. 제목 input 한 줄과 `오늘`, `날짜`, `예상 시간` chip만 보인다.
3. project와 stage label은 읽기 전용 breadcrumb로 작게 표시한다.
4. `Enter`는 생성하고 다음 빈 composer를 유지한다.
5. `Cmd/Ctrl + Enter`는 생성하고 composer를 닫는다.
6. `Esc`는 값이 없으면 닫고, 값이 있으면 로컬 draft로 보존한 뒤 닫는다.

### Commit animation

1. 새 task는 `opacity: 0`, `translateY: 6px`에서 200ms 동안 제자리로 들어온다.
2. 새 task의 배경은 `#FFF7B8`에서 surface로 700ms에 걸쳐 한 번만 사라진다.
3. count와 progress는 task 진입 후 100ms 뒤 crossfade한다.
4. task 추가로 완료율이 내려가더라도 bar를 역방향으로 크게 움직이지 않고 숫자를
   갱신하며 `계획에 1개 추가`를 짧게 표시한다.
5. success toast는 사용하지 않는다. 생성 위치 자체가 성공 피드백이다.
6. 실패 시 입력을 유지하고 `저장하지 못했어요 · 다시 시도`를 composer 안에 표시한다.

## 4. 보기별 배치

### 보드

- stage 폭 `280–304px`
- task 목록 아래에 composer
- 오른쪽 끝 ghost stage 폭 `112px`, 활성화 시 `288px`
- 수평 scroll 중 새 stage가 화면 밖에 생기지 않도록 생성 위치로 smooth scroll
- reduced motion에서는 즉시 scroll하고 focus ring만 사용

### 길

- 전체 rail은 구조를 읽는 영역으로 유지하고 입력 UI를 과하게 올리지 않는다.
- stage node 선택 시 아래 detail panel의 task 목록에서 task를 추가한다.
- stage 추가는 rail의 node 사이 `+` 또는 마지막 ghost node로만 제공한다.
- 생성 후 rail을 다시 그리되 전체가 흔들리지 않게 인접 segment만 전환한다.

### 테이블

- stage는 group header row
- stage 추가는 group 사이의 36px inline row
- task 추가는 해당 group 마지막의 quiet row
- 열 구조가 흔들리지 않도록 composer는 기존 column grid를 그대로 사용한다.

### 모바일

- stage 추가는 현재 stage 뒤 inline card
- task composer는 현재 stage card 내부
- keyboard가 열리면 입력과 primary action이 visual viewport 안에 남아야 한다.
- board는 86vw snap, path는 vertical timeline, table은 ledger card로 변환한다.

## 5. 오늘과 로드맵의 역할

두 페이지를 서로 다른 데이터로 만들지 않는다.

- `오늘`은 실행 화면이다. 오늘로 예약한 canonical task만 시간·우선순위와 함께
  보여주고, 단계 전체나 장기 진행률은 끌어오지 않는다.
- `로드맵`은 계획 화면이다. 같은 task를 프로젝트의 단계와 전체 순서 안에서
  보여주며 `오늘` chip으로 실행 화면에 보낼 수 있다.
- 로드맵에서 `오늘`을 선택해 만든 task는 새 복사본이 아니라 같은 ID로 오늘
  페이지에 나타난다.
- 오늘 페이지에서 완료하면 로드맵의 단계 진행률도 다음 snapshot에서 바뀐다.
- 오늘 화면에는 “AI 추천”이나 장기 계획 카드 대신 사용자가 직접 오늘로 보낸
  다음 행동만 남긴다.

## 6. 실제 서비스 전에 반드시 결정할 것

### 데이터와 무결성

- stage의 `project_id`, `user_id`, `position`을 서버가 검증
- task의 stage와 project가 서로 다르면 거부
- `position`은 gap 기반 정렬값을 사용하고 필요할 때만 재정규화
- create/update/delete에 idempotency key와 version 충돌 처리
- 모든 endpoint에 RLS와 계정 소유권 검사

### 삭제와 이동

- task가 있는 stage 삭제 시 단순 확인창을 띄우지 않는다.
- `미분류로 이동`, `다른 단계로 이동`, `취소` 중 선택하게 한다.
- 현재 집중 중인 task가 이동되어도 timer는 유지하고 breadcrumb만 갱신한다.
- 집중 중인 task 삭제는 기존 timer 정리 규칙과 함께 처리한다.

### 진행률

- 완료율은 완료된 비반복 task / 전체 비반복 task
- 반복 task는 stage 루틴으로 별도 표시하고 milestone 분모에서 제외
- 미분류 task는 프로젝트 전체 진행률에는 포함하되 stage 진행률에는 미포함
- task 추가로 분모가 바뀌는 경우 부정적인 경고 표현을 하지 않는다.

### 초안과 실패

- stage/task draft는 user + project + insertion point 단위로 localStorage 저장
- 로그아웃과 계정 삭제 시 제거
- timeout이나 네트워크 단절은 항목을 사라지게 하지 않고 `확인 중` 상태로 둔다.
- 재접속 후 idempotency key로 서버 결과를 확인한다.

### 동시 편집

- 개인 서비스 MVP에서도 여러 탭 동시 사용을 고려한다.
- stage 순서와 task 이동은 version 충돌 시 최신 snapshot을 받고 사용자 이동을 재적용
- 다른 탭 변경은 realtime 또는 refetch 신호로 반영

### 접근성

- drag 없는 이동 메뉴와 `Alt + Arrow` 키보드 이동
- 생성·이동·실패 결과를 `aria-live=polite`로 알림
- focus는 생성된 항목 또는 다음 composer로 명확하게 이동
- color 외에 label·icon·position으로 상태 표현
- 44px touch target, visible focus ring, reduced motion 지원

### 성능

- snapshot은 선택 프로젝트만 lazy load
- 200개 이상 task는 stage별 pagination 또는 virtualization
- optimistic entity store를 세 보기가 공유
- 애니메이션은 `transform`과 `opacity`를 우선하고 layout thrashing 방지

### 관측과 출시

- 측정: 생성 시작→완료 시간, 취소율, 실패율, 연속 생성 비율, 보기별 사용
- 사용자 제목이나 notes는 분석 event에 보내지 않는다.
- feature flag로 내부 계정부터 활성화
- 기존 project task는 모두 `미분류`로 안전하게 migration
- board/path/table의 생성 결과가 같은지 contract test

## 7. 구현 범위

### 이번 구현

- 내비게이션에서 집중을 제거하고 로드맵 추가
- 로드맵 프로젝트 선택과 `보드 · 길 · 테이블` 전환
- 프로젝트별 보기 선호 저장
- 단계 생성과 정확한 위치 삽입
- 단계별 task 생성과 `오늘` 예약
- optimistic 생성, inline error, reduced motion
- 요청 결과가 불명확할 때 같은 idempotency key로 안전하게 재시도
- 데스크톱과 모바일 기본 반응형

### 후속

- 단계 이름·기간 편집, 삭제와 task 재배치
- 기존 task를 단계에 연결하는 이동 메뉴
- drag reorder와 다중 선택
- realtime 다중 탭 충돌 복구
- bulk paste
- stage template
- 팀 권한과 공유
