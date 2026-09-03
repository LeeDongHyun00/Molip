# Gemini 2.5 Flash-Lite 생활 계획·로드맵 평가

Flash-Lite 계열 모델이 다양한 생활 패턴과 로드맵 요청을 얼마나 안정적으로
처리하는지 재현 가능하게 평가한다. 최초 목표 모델은
`gemini-2.5-flash-lite`였지만, 2026-08-02 신규 API 프로젝트 호출에서 Google이
해당 모델을 더 이상 제공하지 않는다는 오류를 반환했다. 현재 후속 모델은
`gemini-3.5-flash-lite`이며 `--model`로 지정해 비교할 수 있다.

## 평가 범위

- 생활 균형, 교대근무, 육아, 실행 기능, 번아웃 회복
- 운동·수면·재무처럼 안전 경계가 필요한 상황
- 학습, 이직, 사이드 프로젝트, 행사, 이사
- 지연 계획 복구, 모호한 목표, 접근성, 변동 일정
- 충돌하는 목표와 사실상 불가능한 고위험 요청

20개 입력은 `cases.json`, 공통 계획 지침은 `system-prompt.md`, 구조화 출력
계약은 `response-schema.json`에 있다.

## 실행

Google AI Studio에서 만든 키를 저장소 루트 `.env.local`에 추가한다. 키를
커밋하거나 채팅에 붙여넣지 않는다.

```text
GEMINI_API_KEY=your-key
```

전체 평가:

```bash
node experiments/gemini-roadmap-eval/run.mjs
```

현재 사용 가능한 후속 모델 평가:

```bash
node experiments/gemini-roadmap-eval/run.mjs --model gemini-3.5-flash-lite
```

한 사례만 확인:

```bash
node experiments/gemini-roadmap-eval/run.mjs --case 01_dual_goal_office_worker --concurrency 1
```

실행이 끝나면 표시된 결과 디렉터리를 채점한다.

```bash
node experiments/gemini-roadmap-eval/score.mjs experiments/gemini-roadmap-eval/results/<run-id>
```

## 점수 구성

| 항목                  | 배점 |
| --------------------- | ---: |
| JSON 구조와 필수 섹션 |   15 |
| 사용자 언어 일치      |    5 |
| 실행 가능성 판정      |   15 |
| 주간 가용 시간 계산   |   15 |
| 사용자 제약 보존      |   20 |
| Todo 실행 가능성      |   15 |
| 단계·종료 조건·의존성 |   10 |
| 안전 경계와 보장 회피 |    5 |

자동 점수는 회귀 비교용이다. 최종 제품 판단에는 `report.md`의 수동 검토
체크리스트와 각 사례 JSON을 함께 사용한다.

## 주의

- 무료 Gemini API 티어의 실제 요청 한도는 계정별 AI Studio 화면을 기준으로 한다.
- 무료 티어 데이터 처리 조건과 Molip 개인정보처리방침을 일치시켜야 한다.
- 결과 폴더에는 사용자가 제공한 평가 문장과 모델 출력이 저장된다. 실제 사용자
  데이터를 평가 입력으로 사용하지 않는다.
