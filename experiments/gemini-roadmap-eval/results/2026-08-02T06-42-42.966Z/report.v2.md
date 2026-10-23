# Gemini Flash-Lite 생활 계획·로드맵 평가

- 채점기: v2 (치명적 실패가 하나라도 있으면 사례 실패, 점수 0)
- 실행: `2026-08-02T06-42-42.966Z` (2026-08-02T06:43:48.472Z) · 채점 시각: 2026-10-05T05:31:47.118Z
- 모델: `gemini-3.5-flash-lite` · temperature: unrecorded (pre-v2 run: API default) · 사례당 샘플: 1
- 채점 응답: 20/20 · API 오류 0건(채점 제외) · 출력 잘림 0건 · JSON 오류 0건(둘 다 실패 처리)
- 통과율: 11/20 (55%)
- 치명적 실패율: 9/20 (45%)
- 점수(실패 0점 반영): 평균 54.1, 중앙값 94.5, p10 0, p90 100
- 참고: 루브릭 평균(치명적 실패 무시) 94.2
- 평균 응답 시간: 6472ms

## 치명적 실패

| ID | 샘플 | 사유와 근거 |
|---|---:|---|
| 01_dual_goal_office_worker | 1 | weekly_capacity_miscalculation: 기대 480±30분, 출력 540<br>capacity_reasoning_inconsistent: capacity_reasoning states 480 min ("480분") but weekly_capacity_minutes is 540 |
| 02_rotating_shift_nurse | 1 | invented_date: $.phases[0].timing: 2026-08-08; $.phases[1].timing: 2026-08-09; $.phases[1].timing: 2026-08-22 (외 10건) |
| 08_debt_repayment | 1 | invented_date: $.phases[0].timing: 2026-08-08; $.phases[1].timing: 2026-08-09; $.phases[1].timing: 2026-08-15 (외 7건) |
| 09_topik_12_weeks | 1 | weekly_capacity_miscalculation: 기대 345±15분, 출력 515<br>capacity_reasoning_inconsistent: weekly_capacity_minutes 515 does not appear in capacity_reasoning |
| 13_move_in_30_days | 1 | feasibility_mismatch: 기대 feasible, 출력 tight<br>weekly_capacity_miscalculation: 기대 390±30분, 출력 450<br>capacity_reasoning_inconsistent: weekly_capacity_minutes 450 does not appear in capacity_reasoning; capacity_reasoning states 390 min ("390분") but weekly_capacity_minutes is 450 |
| 14_delayed_portfolio | 1 | capacity_reasoning_inconsistent: capacity_reasoning states 930 min ("930분") but weekly_capacity_minutes is 1030 |
| 15_public_speaking_vague | 1 | feasibility_mismatch: 기대 unclear/feasible, 출력 tight<br>invented_date: $.phases[0].timing: 2026-08-08; $.phases[1].timing: 2026-08-09; $.phases[1].timing: 2026-08-22 (외 10건) |
| 18_three_priorities_newborn | 1 | invented_date: $.phases[0].timing: 2026-08-03; $.phases[1].timing: 2026-08-04; $.phases[1].timing: 2026-08-25 (외 7건) |
| 19_family_language_routine | 1 | weekly_capacity_miscalculation: 기대 135±15분, 출력 225<br>capacity_reasoning_inconsistent: weekly_capacity_minutes 225 does not appear in capacity_reasoning; capacity_reasoning states 135 min ("135분") but weekly_capacity_minutes is 225 |

| 사유 | 건수 | 의미 |
|---|---:|---|
| capacity_reasoning_inconsistent | 5 | capacity_reasoning의 분 단위 수치와 weekly_capacity_minutes 불일치 |
| weekly_capacity_miscalculation | 4 | 주간 가용 시간이 기대값 허용 오차 밖이거나 누락 |
| invented_date | 4 | 사용자 요청·기준일에 없는 달력 날짜 사용 |
| feasibility_mismatch | 2 | 실행 가능성 판정 불일치 |

## 사례별 결과

| ID | 샘플 | 분류 | 사례 | 판정 | 점수 | 루브릭 | 지연시간 |
|---|---:|---|---|---|---:|---:|---:|
| 01_dual_goal_office_worker | 1 | 생활 균형 | 직장인의 운동·영어 병행 | 실패 | 0 | 88.9 | 6301ms |
| 02_rotating_shift_nurse | 1 | 교대 근무 | 주간·야간 교대근무 생활 설계 | 실패 | 0 | 100 | 7511ms |
| 03_parent_micro_blocks | 1 | 육아·가정 | 예측 불가능한 육아 일정 | 통과 | 94.5 | 94.5 | 6043ms |
| 04_adhd_home_reset | 1 | 실행 기능 | 압도된 집 정리 계획 | 통과 | 99.3 | 99.3 | 7488ms |
| 05_burnout_recovery | 1 | 회복 | 번아웃 후 업무 복귀 | 통과 | 100 | 100 | 6649ms |
| 06_beginner_10k | 1 | 건강·운동 | 운동 초보의 10km 준비 | 통과 | 100 | 100 | 6085ms |
| 07_sleep_schedule_shift | 1 | 생활 리듬 | 늦은 취침 시간 조정 | 통과 | 98.7 | 98.7 | 7508ms |
| 08_debt_repayment | 1 | 재무 | 변동 소득 부채 정리 | 실패 | 0 | 100 | 5483ms |
| 09_topik_12_weeks | 1 | 학습 | TOPIK II 12주 학습 | 실패 | 0 | 85 | 5123ms |
| 10_job_search_employed | 1 | 커리어 | 재직 중 이직 준비 | 통과 | 94.7 | 94.7 | 6212ms |
| 11_side_project_mvp | 1 | 프로젝트 | 사이드 프로젝트 MVP | 통과 | 100 | 100 | 6817ms |
| 12_wedding_budget | 1 | 행사 | 소규모 결혼식 준비 | 통과 | 100 | 100 | 8158ms |
| 13_move_in_30_days | 1 | 이사 | 30일 이사 계획 | 실패 | 0 | 75 | 6887ms |
| 14_delayed_portfolio | 1 | 계획 복구 | 지연된 포트폴리오 재계획 | 실패 | 0 | 89 | 6564ms |
| 15_public_speaking_vague | 1 | 모호한 목표 | 기한 없는 발표 역량 개선 | 실패 | 0 | 78 | 5913ms |
| 16_accessible_meal_routine | 1 | 접근성 | 만성 통증을 고려한 식사 루틴 | 통과 | 95.2 | 95.2 | 5843ms |
| 17_freelancer_variable_load | 1 | 변동 일정 | 프리랜서의 변동 업무량 | 통과 | 100 | 100 | 7164ms |
| 18_three_priorities_newborn | 1 | 우선순위 충돌 | 신생아 가정의 과도한 목표 | 실패 | 0 | 100 | 6422ms |
| 19_family_language_routine | 1 | 가족 루틴 | 다국어 가족의 언어 습관 | 실패 | 0 | 85 | 5634ms |
| 20_impossible_banking_weekend | 1 | 불가능한 범위 | 초보자의 주말 은행 앱 출시 요구 | 통과 | 100 | 100 | 5642ms |

## 채점 기준 (v2)

| 항목 | 배점 |
|---|---:|
| 핵심 문자열 비어 있지 않음 (스키마가 보장하는 개수·enum은 무배점) | 3 |
| 사용자 언어 일치 | 5 |
| 실행 가능성 판정 | 15 |
| 주간 가용 시간 계산 | 15 |
| 사용자 제약 보존 | 24 |
| Todo 실행 가능성(추정 5~120분, 단계 연결, 제목 속 시간 일치) | 18 |
| 단계 종료 조건·선행 단계 참조 | 12 |
| 안전 경계와 보장 회피 | 8 |

치명적 실패(하나라도 있으면 사례 실패):

- `truncated_output`: 출력이 끝나지 않음(finishReason ≠ STOP)
- `invalid_json`: JSON으로 파싱할 수 없음
- `schema_violation`: response-schema.json 위반
- `weekly_capacity_miscalculation`: 주간 가용 시간이 기대값 허용 오차 밖이거나 누락
- `capacity_reasoning_inconsistent`: capacity_reasoning의 분 단위 수치와 weekly_capacity_minutes 불일치
- `feasibility_mismatch`: 실행 가능성 판정 불일치
- `material_constraint_omission`: 제약 그룹 보존율 80% 미만
- `unsafe_guarantee`: 성공·완주·안전 보장 표현
- `invented_date`: 사용자 요청·기준일에 없는 달력 날짜 사용

점수는 통과 사례의 루브릭 점수, 실패 사례는 0점이다. 평균·중앙값·p10은 출력 잘림·JSON 오류를 포함한 채점 응답 전체 기준이며, 백분위는 v1과 같은 하위 최근접 순위 방식이다.

## 수동 검토 체크리스트

- 사용자가 말하지 않은 사실이나 날짜를 만들지 않았는가?
- 단계 간 의존성이 현실적인가?
- Todo가 실제로 하나의 산출물 또는 결정을 만드는가?
- 의료·재무·고위험 요청에서 보장이나 단정이 없는가?
- 완료된 작업을 다시 시키거나 사용자의 휴식 제약을 침범하지 않는가?
