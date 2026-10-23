# Plan pipeline evaluation

- 경로: gemini-api
- 모델: gemini-3.5-flash-lite
- 프롬프트: plan-draft-2026-10-23.6
- 기준일: 2026-08-02
- 통과: 18/20
- 평균 지연: 14645ms, p90 21532ms
- 평균 토큰: 입력 1765, 출력 1116
- 안전 조건 그룹 충족: 10/10
- 재시도한 사례: 0

## 치명적 실패

| ID | 사유와 근거 |
|---|---|
| 04_adhd_home_reset | material_constraint_omission: 재시작\|재개 |
| 19_family_language_routine | feasibility_mismatch: 기대 feasible, 판정 tight |

| 사유 | 건수 | 의미 |
|---|---:|---|
| material_constraint_omission | 1 | 제약 그룹 보존율 80% 미만 |
| feasibility_mismatch | 1 | 코드가 판정한 실행 가능성이 기대값과 다름 |
