# Molip Roadmap — Quiet Momentum · V2

## 최종 방향

로드맵을 최상위 목적지로 올리고, 기존 `집중` 목적지는 내비게이션에서 제거한다.
집중은 사라지는 기능이 아니라 사용자가 보고 있던 맥락 위에 열리는 실행 모드가 된다.

- 데스크톱: `오늘 · 찾기 · 로드맵 · 기록`, 하단에 `설정`
- 모바일: `오늘 · 찾기 · 로드맵 · 기록 · 설정`
- 프로젝트 바로가기는 선택된 프로젝트의 로드맵으로 연결
- `집중` 진입점은 task 행, 다음 행동 카드, 하단 실행 dock에 배치
- 집중을 닫으면 기존 프로젝트, 보기, 선택 task, 필터와 스크롤 위치로 복귀

로드맵은 Todo와 분리된 데이터가 아니다. `오늘`과 `로드맵`은 같은 task를 서로
다른 시간 범위와 질문으로 보여준다.

## 오늘과 로드맵의 역할

| 화면 | 답하는 질문 | 시간 범위 | 중심 단위 | 주 행동 |
| --- | --- | --- | --- | --- |
| 오늘 | 지금 무엇을 하면 되는가? | 지금–24시간 | 여러 프로젝트의 task | 완료, 일정 변경, 집중 시작 |
| 로드맵 | 이 프로젝트는 어디로 가고 있는가? | 수 주–수 개월 | 프로젝트의 stage | 구조화, 이동, 기간·진행 확인 |

- 오늘에서 task를 완료하면 로드맵의 stage 진행률이 즉시 바뀐다.
- 로드맵에서 task를 오늘로 배정하면 오늘 화면에 나타난다.
- 오늘은 짧고 실행 중심으로 유지하며 전체 계획 편집을 끌어오지 않는다.
- 로드맵은 한 번에 한 프로젝트를 깊게 보고, 프로젝트 전환기로 대상을 바꾼다.

## 로드맵의 세 가지 보기

세 보기는 서로 다른 기능이 아니라 동일한 stage 축과 task 집합을 표현하는 세 개의
렌즈다. 프로젝트, stage, 선택 task와 필터는 보기 전환 뒤에도 유지한다.

### 1. 길

첫 방문의 기본 보기다. 완료한 길, 현재 위치, 다음 행동을 가장 직관적으로 보여준다.

- 4–6개의 stage를 낮은 진폭의 Focus Rail로 연결
- 완료는 절제된 green, 현재는 Molip yellow, 미래는 warm gray
- 현재 stage 아래에 task와 `다음 행동`만 펼침
- 로켓, 3D 일러스트, 점수화 없이 실제 완료량으로 희망을 전달
- 모바일에서는 세로 타임라인으로 변환

### 2. 보드

계획을 재배치할 때 쓰는 조작 중심 보기다.

- stage를 열로, task를 카드로 표현
- task 이동과 stage 순서 변경 지원
- drag뿐 아니라 이동 메뉴와 키보드 조작 제공
- 열 너비와 그림자를 절제해 일반적인 프로젝트 관리 SaaS처럼 보이지 않게 함
- 모바일에서는 84–88vw 너비의 stage를 한 장씩 snap

### 3. 테이블

일정과 누락을 빠르게 검토하는 정밀 보기다.

- 열: `단계 · 작업 · 일정 · 예상 시간 · 진행 · 상태`
- 정렬, 필터, 빠른 편집과 키보드 탐색 제공
- 모바일에서는 행을 조밀한 ledger 카드로 변환

단계가 없는 task는 숨기지 않고 세 보기 모두에서 `미분류` 또는 `보관함`으로
표시한다. 사용자가 마지막으로 고른 보기는 계정·프로젝트별로 저장하며, 초기값은
`길`이다.

```text
molip:${userId}:roadmap:view:${projectId} = path | board | table
```

## 오늘 화면

오늘은 기존 Molip의 조용한 실행감을 강화한다.

1. 상단에는 날짜, 짧은 인사와 오늘 완료량만 둔다.
2. 중앙에는 시간순 task 목록과 선택 task 상세를 둔다.
3. 상세에는 해당 task가 속한 프로젝트와 stage 맥락을 작게 보여준다.
4. 하단 실행 dock은 선택 task와 예상 집중 시간을 보여준다.
5. 미래 계획보다 `다음 하나`가 먼저 보이도록 한다.

추천 문구는 검증 가능한 진행만 말한다.

- “완료한 7개의 작업이 이미 길을 만들었어요.”
- “흔들려도 괜찮아요. 다음 행동은 하나면 충분해요.”
- “계획보다 작업 1개 앞서 있어요.”

사실로 확인할 수 없는 칭찬, 성공 예측, confidence score와 자극적인 streak는
사용하지 않는다.

## 공통 화면 구조

### 헤더

- 프로젝트 전환기
- 프로젝트 이름과 목표일
- `보드 · 길 · 테이블` segmented control
- 필터와 편집 action

### 진행 요약

- 전체 진행률은 `완료 task / 집계 대상 task`로 파생
- 반복 task는 마일스톤 분모에서 제외하고 별도 루틴으로 집계
- stage 진행률도 저장값이 아니라 task 상태에서 계산
- 퍼센트는 한 화면에서 한 번만 크게 강조

### 다음 행동

- 현재 stage 안에서 오늘 실행 가능한 미완료 task 한 개를 표시
- 선택 기준을 설명할 수 있어야 하며 사용자가 직접 고정 가능
- CTA는 현재 맥락 위에 Focus mode를 연다

## 시각 시스템

| 역할 | 토큰 | 사용 |
| --- | --- | --- |
| Background | `#F3F2ED` | Quiet Focus 전체 배경 |
| Soft background | `#F8F7F2` | stage 영역과 낮은 깊이 그룹 |
| Surface | `#FFFEFA` | 카드, task, 선택 표면 |
| Ink | `#161713` | 주요 텍스트와 집중 CTA |
| Molip Yellow | `#FEE500` | 현재 위치, 브랜드, 단일 핵심 CTA |
| Focus Blue | `#2F6BFF` | 선택, 진행선, 완료 체크 |
| Completion Green | `#3C8B63` | 완료 stage에 제한적으로 사용 |

- radius는 14–18px로 통일한다.
- 그림자는 현재 떠 있는 표면과 Focus dock에만 사용한다.
- stage 관계는 그림자보다 선, 간격, 정렬로 전달한다.
- yellow는 넓은 배경이 아니라 현재 위치와 결정적 행동에만 쓴다.
- Manrope/Noto Sans KR 계열을 유지한다.

## 상호작용 규칙

1. 보기 전환은 URL 또는 view state만 바꾸고 프로젝트와 선택 상태를 유지한다.
2. task 완료 시 오늘, stage, 프로젝트 진행률을 낙관적으로 갱신하고 서버와 동기화한다.
3. stage 이동은 로드맵 세 보기 어디서나 동일한 mutation을 사용한다.
4. 모바일은 현재 stage만 기본 펼침, 완료·미래 stage는 접힘 상태다.
5. `prefers-reduced-motion`에서는 rail과 progress의 진입 애니메이션을 제거한다.
6. 색상만으로 완료·현재·예정을 구분하지 않고 label과 icon을 함께 쓴다.
7. 보드와 테이블은 논리적인 tab 순서와 명시적인 focus ring을 제공한다.

## 필요한 데이터 모델

### Project 확장

- `description`
- `start_date`
- `target_date`

### roadmap_stages

- `id`
- `user_id`
- `project_id`
- `title`
- `description`
- `position`
- `start_date`
- `target_date`
- 제한된 presentation tone

### Task 확장

- `roadmap_stage_id` nullable
- `roadmap_position`

Task와 stage가 서로 다른 project 또는 user를 참조하지 못하도록 DB 제약과 RLS를
함께 둔다. 로드맵은 선택된 프로젝트의 snapshot을 lazy load한다.

## 구현 순서

### 1차 — 목적지와 읽기 경험

- `AppView`를 `today | inbox | roadmap | calendar | settings`로 정리
- `focusModeOpen`을 내비게이션과 분리
- 프로젝트 전환기와 Roadmap snapshot 조회
- 길·보드·테이블 읽기 화면
- 보기 선호 저장과 반응형 변환

### 2차 — 편집

- stage 생성, 이름·기간 수정, 삭제와 순서 변경
- task의 stage 이동과 미분류 처리
- 보드 drag의 키보드 대안
- 테이블 정렬, 필터와 빠른 편집

### 3차 — 실행 연결

- 다음 행동 선택·고정
- Focus overlay와 정확한 복귀 맥락
- 사실 기반 pace feedback

AI 일정 제안, dependency graph, confidence score, gamified streak는 MVP에 넣지 않는다.

## 산출물

- `roadmap-view-system.html` / `.css` — 오늘과 세 가지 로드맵 보기를 재현하는 원본
- `renders-v2/today-execution.jpg` — 오늘 실행 화면
- `renders-v2/roadmap-path.jpg` — 길 보기, 기본 추천
- `renders-v2/roadmap-board.jpg` — 보드 보기
- `renders-v2/roadmap-table.jpg` — 테이블 보기
- `renders-v2/roadmap-mobile.jpg` — 모바일 길 보기
- `roadmap-concepts.html` — 초기 방향 탐색 5안

모든 화면의 숫자와 task 이름은 디자인 검토용 샘플 데이터다.
