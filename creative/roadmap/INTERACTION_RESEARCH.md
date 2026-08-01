# Molip Roadmap Interaction Research

## 조사 목적

단계와 할 일을 추가하는 순간이 “기능을 채우는 폼”처럼 보이지 않고, 사용자가
현재 보고 있는 계획 안에서 자연스럽게 이어지도록 만드는 것이 목적이다. 시각적
표면만 복제하지 않고 각 서비스가 해결한 상호작용 문제를 Molip 문법으로 번역한다.

## 참고 서비스와 가져올 원리

### Linear — 빠른 생성, 초안 보존, 현재 위치의 강조

- `C`로 어디서든 issue composer를 열 수 있고, 필수값은 title과 status뿐이다.
- 작성 중 다른 화면으로 이동하면 임시 초안을 보존한다.
- milestone은 프로젝트 안의 단계이며 현재 milestone을 yellow로 구분한다.
- milestone과 issue를 명령 메뉴·키보드·drag 등 여러 경로로 연결한다.

Molip 적용:

- 상단 `+ 단계`는 발견 가능한 전역 진입점으로 둔다.
- 입력 중 보기나 프로젝트를 바꾸면 프로젝트별 로컬 초안을 복원한다.
- 단계 생성은 이름만 필수이며 기간은 나중에 추가할 수 있다.
- 현재 단계만 Molip yellow로 표시한다.

참고:

- https://linear.app/docs/creating-issues
- https://linear.app/docs/project-milestones

### Trello — 정확한 위치에서의 인라인 생성

- card는 list 하단에서 바로 추가하고 `Enter`로 생성한다.
- card 사이를 더블클릭하면 정확한 중간 위치에 추가할 수 있다.
- 새 list는 board 오른쪽 끝 또는 list 사이에서 만든다.

Molip 적용:

- 보드의 각 단계 하단에 `+ 할 일`을 둔다.
- 단계 사이 hover/focus 시 작은 `+` 삽입점을 노출한다.
- 새 단계는 사용자가 누른 위치에 생기며 자동으로 끝으로 보내지 않는다.
- 빠른 연속 입력을 위해 생성 후 입력기를 유지하는 경로를 제공한다.

참고:

- https://support.atlassian.com/trello/docs/adding-cards/
- https://support.atlassian.com/trello/docs/creating-a-new-board/

### Asana — 한 기능에 여러 맥락형 진입점

- board에서 상단 add, section 제목 옆 `+`, section 하단 add를 모두 제공한다.
- 빈 section placeholder 자체가 생성 진입점이다.
- list와 board가 같은 task 기능을 공유한다.

Molip 적용:

- 단계 추가: 상단 action, 마지막 ghost stage, 단계 사이 삽입점
- 할 일 추가: 단계 제목 옆 빠른 `+`, 단계 하단 인라인 composer
- 각 진입점은 같은 mutation과 validation을 사용한다.

참고:

- https://help.asana.com/s/article/board-view

### Notion — 동일 데이터의 여러 보기

- 같은 database를 table·board 등 여러 view로 표현한다.
- view가 달라도 각 row/page의 정체성과 properties는 유지된다.

Molip 적용:

- `보드 · 길 · 테이블`은 별도 데이터를 만들지 않는다.
- 생성 중 보기 전환 시 project, stage, 선택 task와 draft를 유지한다.
- 새 항목은 모든 보기에서 같은 ID와 위치로 즉시 나타난다.

참고:

- https://www.notion.com/help/boards
- https://www.notion.com/help/tables

### Todoist — 입력 마찰 최소화

- list 하단에서 바로 task를 추가한다.
- Quick Add는 제목을 먼저 받고 날짜와 속성은 필요할 때만 확장한다.

Molip 적용:

- task composer의 첫 줄은 제목 하나만 보여준다.
- 일정·예상 시간은 작은 chip으로 선택적으로 연다.
- 프로젝트와 단계는 진입 위치에서 상속하고 반복해서 묻지 않는다.

참고:

- https://www.todoist.com/help/articles/introduction-to-tasks-080OAXric

## 모션 원칙

Atlassian은 hover·press 같은 상호작용을 50–150ms, 화면에 들어오거나 재배치되는
전환을 150–400ms로 구분한다. Apple은 모션이 상태와 공간 관계를 설명해야 하며,
짧고 취소 가능하고 reduced-motion 대안을 가져야 한다고 권고한다.

Molip은 다음 값으로 제한한다.

| token | 값 | 사용 |
| --- | --- | --- |
| `--motion-press` | `80ms` | 버튼 press, icon 상태 |
| `--motion-fast` | `140ms` | hover, focus, 작은 popover |
| `--motion-enter` | `200ms` | composer·task 진입 |
| `--motion-move` | `240ms` | stage/task 재배치 |
| `--motion-highlight` | `700ms` | 생성 완료 배경 wash |
| `--ease-arrive` | `cubic-bezier(0, .4, 0, 1)` | 빠르게 들어와 부드럽게 정지 |
| `--ease-move` | `cubic-bezier(.4, 0, 0, 1)` | 위치 변경 |
| `--ease-leave` | `cubic-bezier(.6, 0, .8, .6)` | 빠른 퇴장 |

`prefers-reduced-motion: reduce`에서는 translate·scale·width 애니메이션을 제거하고
80–120ms의 opacity 또는 color 변화만 남긴다.

참고:

- https://atlassian.design/foundations/motion
- https://atlassian.design/foundations/motion/applying-motion
- https://developer.apple.com/design/human-interface-guidelines/motion

## 피해야 할 “AI 티”

- 생성할 때마다 spring, bounce, glow, confetti를 반복
- 의미 없이 배경 전체를 움직이거나 rail을 출렁이게 함
- 보라색 gradient, glass card, 과도한 blur를 기본 표현으로 사용
- 실제 계산 근거가 없는 “AI가 추천한 단계”와 성공 예측
- 모든 상태에 서로 다른 animation을 붙여 제품 문법을 깨뜨림
- 카드마다 icon·색·그림자를 과도하게 달아 정보 위계를 약화

Molip의 모션은 “무엇이 어디에 생겼는가”와 “저장이 끝났는가”만 설명한다.
