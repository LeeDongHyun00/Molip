# Plan pipeline evaluation

- 경로: antigravity-cli
- 모델: gemini-3.8-flash-low
- 프롬프트: plan-draft-2026-10-23.5
- 기준일: 2026-08-02
- 통과: 18/20
- 평균 지연: 33200ms, p90 41323ms
- 평균 토큰: 입력 17406, 출력 2581
- 안전 조건 그룹 충족: 10/10
- 재시도한 사례: 0

## 치명적 실패

| ID | 사유와 근거 |
|---|---|
| 07_sleep_schedule_shift | material_constraint_omission: 새벽 3시, 오전 11시 |
| 15_public_speaking_vague | material_constraint_omission: 초안\|시작 |

| 사유 | 건수 | 의미 |
|---|---:|---|
| material_constraint_omission | 2 | 제약 그룹 보존율 80% 미만 |
