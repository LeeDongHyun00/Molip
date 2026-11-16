# Plan pipeline evaluation

- 경로: antigravity-cli
- 모델: gemini-3.8-flash-low
- 프롬프트: plan-draft-2026-10-23.6
- 기준일: 2026-08-02
- 통과: 17/20
- 평균 지연: 28309ms, p90 36076ms
- 평균 토큰: 입력 16865, 출력 2467
- 안전 조건 그룹 충족: 10/10
- 재시도한 사례: 0

## 치명적 실패

| ID | 사유와 근거 |
|---|---|
| 04_adhd_home_reset | feasibility_mismatch: 기대 feasible, 판정 tight |
| 07_sleep_schedule_shift | material_constraint_omission: 새벽 3시, 오전 11시 |
| 15_public_speaking_vague | material_constraint_omission: 초안\|시작 |

| 사유 | 건수 | 의미 |
|---|---:|---|
| feasibility_mismatch | 1 | 코드가 판정한 실행 가능성이 기대값과 다름 |
| material_constraint_omission | 2 | 제약 그룹 보존율 80% 미만 |
