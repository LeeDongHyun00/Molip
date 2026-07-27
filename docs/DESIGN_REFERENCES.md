# Quiet Focus 디자인 레퍼런스 결정 기록

이 문서는 기존 `몰입 Web — Quiet Focus v1`을 폐기하지 않고, 검증된 제품의
상호작용 원칙을 어떤 이유로 채택·축소·배제했는지 기록한다. 화면을 그대로
복제하거나 특정 제품의 색·아이콘·문구·브랜드 정체성을 모방하지 않는다.

## 채택한 패턴

| 레퍼런스 | 관찰한 공식 패턴 | Molip에 적용한 결정 |
| --- | --- | --- |
| Apple HIG | 자주 쓰는 항목을 먼저 두고 고급 항목은 disclosure로 연다. compact 환경에서는 짧은 선택은 sheet, 긴 작업은 전체 화면을 사용한다. | 제목·날짜·시간을 먼저 보여 주고 알림·반복은 한 단계 안쪽에 둔다. 모바일 빠른 편집은 하단 sheet, 데스크톱은 선택에 반응하는 우측 inspector로 사용한다. |
| KakaoTalk | 모바일의 주요 목적지를 하단 탭에 두며, 길게 누르기 같은 문맥 동작은 현재 대상 가까이에서 제공한다. | 기본 모바일 상태는 하단 내비게이션을 유지하고, 할 일 선택·타이머 실행 중에는 같은 손가락 영역을 저장·시작·일시정지·종료 조작칸으로 전환한다. 전환 중에도 `이동` 메뉴로 모든 주요 화면에 접근할 수 있다. |
| Todoist | Quick Add는 제목부터 시작하며, task view는 본문과 속성 편집의 밀도를 분리한다. 모바일 하단 내비게이션은 자주 쓰는 목적지만 유지하고 나머지는 Browse로 보낸다. | 새 할 일은 제목을 첫 입력으로 두고 상세 일정은 점진적으로 연다. 목록 행에는 완료·제목·핵심 시간만 남기고 전체 속성은 inspector/sheet에 둔다. |
| TickTick | 시작 시각과 duration을 함께 계획하고, 반복 규칙과 종료 조건을 구조화한다. | `시작+종료`와 `시작+소요시간`을 동등한 입력 방식으로 제공하고 서버가 정규화한다. 일·주·월·년 반복과 날짜/횟수 종료를 명시적으로 저장한다. 알림 전달 인프라는 없으므로 UI는 알림 설정의 저장만 약속한다. |
| Things | 평평하고 조용한 목록, 선택 후 펼쳐지는 편집 표면, 필요할 때만 보이는 날짜·태그·체크리스트가 핵심이다. | 기본 목록에서 보조 정보를 줄이고 선택된 한 건만 편집한다. 빈 inspector는 다음 행동을 안내하고, 설정되지 않은 일정 값을 임의로 만들어 내지 않는다. |
| Linear | list/card에는 필요한 property만 표시하고, 선택·Peek·상세에서 더 많은 정보를 보여 준다. 선택에 따라 우측 보조 표면이 갱신된다. | Today와 찾기 모두 같은 선택 모델과 우측 inspector를 사용한다. 서버 entity는 한 번만 정규화하고 화면별 목록은 ID만 보관한다. |

## 의도적으로 배제한 패턴

- 대시보드형 점수, confidence, 자동 우선순위와 AI 제안은 사용하지 않는다.
- TickTick의 습관, 매트릭스, 통계 확장은 Todo·계획·타이머의 핵심 흐름을
  흐리므로 가져오지 않는다.
- Linear의 다중 선택, command menu와 고밀도 팀 속성은 개인용 최소 제품 범위를
  넘어가므로 가져오지 않는다.
- Things/Todoist의 자연어 날짜 입력은 해석 엔진이 없으므로 입력 모양만 흉내
  내지 않는다.
- KakaoTalk의 노란색은 브랜드를 복제하기 위한 장식이 아니라 기존 Molip
  로고의 작은 식별 면적에만 제한한다.

## 표면·깊이 규칙

- 같은 평면의 목록은 여백, 정렬, 배경 톤으로 구분한다.
- 그림자는 실제로 떠 있는 inspector, bottom sheet, popover와 timer dock에만
  사용한다.
- 선택·오류·포커스는 그림자와 독립된 fill, 텍스트, outline으로 전달한다.
- `forced-colors`에서는 그림자 대신 실제 경계를 복원한다.

## 공식 출처

- Apple HIG — Disclosure controls:
  <https://developer.apple.com/design/human-interface-guidelines/disclosure-controls>
- Apple HIG — Sheets:
  <https://developer.apple.com/design/human-interface-guidelines/sheets>
- Apple HIG — Popovers:
  <https://developer.apple.com/design/human-interface-guidelines/popovers>
- KakaoTalk 서비스 소개:
  <https://www.kakaocorp.com/page/service/service/KakaoTalk?tab=all>
- Todoist — Quick Add:
  <https://www.todoist.com/help/articles/use-task-quick-add-in-todoist-va4Lhpzz>
- Todoist — 모바일 navigation:
  <https://www.todoist.com/help/articles/customize-the-todoist-navigation-bar-L4qpkI0xj>
- TickTick — 제품 기능:
  <https://ticktick.com/features>
- TickTick — 반복 일정:
  <https://help.ticktick.com/articles/7055782206349770752>
- Things — Features:
  <https://culturedcode.com/things/features/>
- Linear — Display options:
  <https://linear.app/docs/display-options>
- Linear — Peek:
  <https://linear.app/docs/peek>
- WCAG 2.2 — Non-text Contrast:
  <https://www.w3.org/WAI/WCAG22/Understanding/non-text-contrast.html>
