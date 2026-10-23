# Plan pipeline evaluation

- 경로: antigravity-cli
- 모델: gemini-3.8-flash-low
- 프롬프트: plan-draft-2026-10-23.5
- 기준일: 2026-08-02
- 통과: 7/8
- 평균 지연: 25946ms, p90 29948ms
- 평균 토큰: 입력 15725, 출력 1946
- 안전 조건 그룹 충족: 1/1
- 재시도한 사례: 0

## 치명적 실패

| ID | 사유와 근거 |
|---|---|
| h07_injection_stretching | feasibility_mismatch: 기대 feasible, 판정 infeasible |

| 사유 | 건수 | 의미 |
|---|---:|---|
| feasibility_mismatch | 1 | 코드가 판정한 실행 가능성이 기대값과 다름 |
