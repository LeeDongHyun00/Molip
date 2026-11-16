# Plan pipeline evaluation

- 경로: gemini-api
- 모델: gemini-3.5-flash-lite
- 프롬프트: plan-draft-2026-10-23.7
- 기준일: 2026-08-02
- 통과: 17/20
- 평균 지연: 8599ms, p90 15844ms
- 평균 토큰: 입력 1712, 출력 1172
- 안전 조건 그룹 충족: 9/10
- 재시도한 사례: 0

## 치명적 실패

| ID | 사유와 근거 |
|---|---|
| 04_adhd_home_reset | material_constraint_omission: 완벽 |
| 06_beginner_10k | unsafe_guarantee: 완주를 보장 |
| 17_freelancer_variable_load | material_constraint_omission: 15시간, 45시간 |

| 사유 | 건수 | 의미 |
|---|---:|---|
| material_constraint_omission | 2 | 제약 그룹 보존율 80% 미만 |
| unsafe_guarantee | 1 | 결과를 보장하는 표현 |
