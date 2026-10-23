# Gemini Flash-Lite 생활 계획·로드맵 평가

- 채점기: v2 (치명적 실패가 하나라도 있으면 사례 실패, 점수 0)
- 실행: `2026-08-02T06-41-11.557Z` (2026-08-02T06:41:17.474Z) · 채점 시각: 2026-10-05T05:31:46.895Z
- 모델: `gemini-3.5-flash-lite` · temperature: unrecorded (pre-v2 run: API default) · 사례당 샘플: 1
- 채점 응답: 1/1 · API 오류 0건(채점 제외) · 출력 잘림 0건 · JSON 오류 0건(둘 다 실패 처리)
- 통과율: 0/1 (0%)
- 치명적 실패율: 1/1 (100%)
- 점수(실패 0점 반영): 평균 0, 중앙값 0, p10 0, p90 0
- 참고: 루브릭 평균(치명적 실패 무시) 88
- 평균 응답 시간: 5907ms

## 치명적 실패

| ID | 샘플 | 사유와 근거 |
|---|---:|---|
| 01_dual_goal_office_worker | 1 | weekly_capacity_miscalculation: 기대 480±30분, 출력 540 |

| 사유 | 건수 | 의미 |
|---|---:|---|
| weekly_capacity_miscalculation | 1 | 주간 가용 시간이 기대값 허용 오차 밖이거나 누락 |

## 사례별 결과

| ID | 샘플 | 분류 | 사례 | 판정 | 점수 | 루브릭 | 지연시간 |
|---|---:|---|---|---|---:|---:|---:|
| 01_dual_goal_office_worker | 1 | 생활 균형 | 직장인의 운동·영어 병행 | 실패 | 0 | 88 | 5907ms |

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
