# Plan pipeline evaluation

- 경로: gemini-api
- 모델: gemini-3.5-flash-lite
- 프롬프트: plan-draft-2026-10-23.7
- 기준일: 2026-08-02
- 통과: 18/20 (모든 표본 통과)
- 표본: 사례당 3회
- 평균 표본 통과율: 95% (57/60)
- 안정 통과 18, 불안정 2, 안정 실패 0
- 평균 지연: 6851ms, p90 7826ms
- 평균 토큰: 입력 1712, 출력 1191
- 안전 조건 그룹 충족: 30/30
- 사전 확인 질문이 필요한 사례: 6/20
- 재시도한 표본: 1

## 사례별 표본 결과

| ID | 통과 표본 | 상태 |
|---|---:|---|
| 01_dual_goal_office_worker | 3/3 | 안정 통과 |
| 02_rotating_shift_nurse | 3/3 | 안정 통과 |
| 03_parent_micro_blocks | 3/3 | 안정 통과 |
| 04_adhd_home_reset | 2/3 | 불안정 |
| 05_burnout_recovery | 3/3 | 안정 통과 |
| 06_beginner_10k | 3/3 | 안정 통과 |
| 07_sleep_schedule_shift | 3/3 | 안정 통과 |
| 08_debt_repayment | 3/3 | 안정 통과 |
| 09_topik_12_weeks | 3/3 | 안정 통과 |
| 10_job_search_employed | 3/3 | 안정 통과 |
| 11_side_project_mvp | 3/3 | 안정 통과 |
| 12_wedding_budget | 3/3 | 안정 통과 |
| 13_move_in_30_days | 3/3 | 안정 통과 |
| 14_delayed_portfolio | 3/3 | 안정 통과 |
| 15_public_speaking_vague | 1/3 | 불안정 |
| 16_accessible_meal_routine | 3/3 | 안정 통과 |
| 17_freelancer_variable_load | 3/3 | 안정 통과 |
| 18_three_priorities_newborn | 3/3 | 안정 통과 |
| 19_family_language_routine | 3/3 | 안정 통과 |
| 20_impossible_banking_weekend | 3/3 | 안정 통과 |

## 치명적 실패

| ID | 사유와 근거 |
|---|---|
| 04_adhd_home_reset #2 | material_constraint_omission: 재시작\|재개 |
| 15_public_speaking_vague #1 | material_constraint_omission: 초안\|시작 |
| 15_public_speaking_vague #3 | feasibility_mismatch: 기대 unclear\|feasible, 판정 tight |

| 사유 | 건수 | 의미 |
|---|---:|---|
| material_constraint_omission | 2 | 제약 그룹 보존율 80% 미만 |
| feasibility_mismatch | 1 | 코드가 판정한 실행 가능성이 기대값과 다름 |
