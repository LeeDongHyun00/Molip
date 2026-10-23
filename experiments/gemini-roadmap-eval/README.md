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
계약은 `response-schema.json`에 있다. 같은 20개 사례를 GPT Store 프롬프트
평가(`../gpt-roadmap-eval/`)도 재사용한다.

## 실행

Google AI Studio에서 만든 키를 저장소 루트 `.env.local`에 추가한다. 키를
커밋하거나 채팅에 붙여넣지 않는다.

```text
GEMINI_API_KEY=your-key
```

전체 평가(기본 temperature 0, 사례당 1회):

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

반복 표본으로 흔들림 측정(사례마다 5회, 시드는 표본마다 seed + k − 1):

```bash
node experiments/gemini-roadmap-eval/run.mjs --model gemini-3.5-flash-lite --samples 5 --seed 42
```

| 옵션 | 기본값 | 설명 |
| --- | --- | --- |
| `--temperature <t\|omit>` | `0` (`GEMINI_TEMPERATURE`) | `omit`은 값을 보내지 않아 API 기본값(2026-08-02 기준 실행 조건)을 재현한다. |
| `--seed <n>` | 없음 (`GEMINI_SEED`) | 지정하면 표본 k에 seed + k − 1을 보낸다. |
| `--samples <n>` | `1` | 1~20. 2 이상이면 결과 파일이 `<case>.sample-<k>.json`이 된다. |
| `--max-output-tokens <n>` | `8192` | 출력 잘림 조사용. |
| `--results-dir <dir>` | `./results` | 실행 폴더를 만들 상위 디렉터리. |

응답 처리:

- `finishReason`이 `STOP`이 아니면(`MAX_TOKENS`, `SAFETY` 등) 파싱하지 않고
  `status: "truncated"`로 기록한다. 원문은 `raw_text`에 남는다.
- `STOP`이지만 JSON이 아니면 `status: "invalid_json"`으로 기록한다.
- 네트워크 오류, 시간 초과, HTTP 408/429/5xx, JSON이 아닌 2xx 본문은 재시도한다
  (총 3회 시도, 429는 `Retry-After` 반영). 그 밖의 4xx와 모델 출력 문제는 재시도하지
  않는다. API 오류는 `status: "error"`다.
- `run.json`에는 temperature·seed·표본 수와 `system-prompt.md`,
  `response-schema.json`의 SHA-256이 남는다. API 키는 기록하지 않는다.

## 채점

실행이 끝나면 표시된 결과 디렉터리를 채점한다. API를 호출하지 않으므로 기존
결과를 언제든 다시 채점할 수 있다.

```bash
node experiments/gemini-roadmap-eval/score.mjs experiments/gemini-roadmap-eval/results/<run-id>
```

기존 `scores.json`/`report.md`를 보존하면서 새 채점기로 다시 채점하려면
`--tag`를 쓴다. 결과는 `scores.<tag>.json`, `report.<tag>.md`로 저장된다.

```bash
node experiments/gemini-roadmap-eval/score.mjs experiments/gemini-roadmap-eval/results/2026-08-02T06-42-42.966Z --tag v2
```

### 점수 구성 (채점기 v2)

| 항목 | 배점 |
| --- | ---: |
| 핵심 문자열이 비어 있지 않음 | 3 |
| 사용자 언어 일치 | 5 |
| 실행 가능성 판정 | 15 |
| 주간 가용 시간 계산 | 15 |
| 사용자 제약 보존 | 24 |
| Todo 실행 가능성(추정 5~120분, 단계 연결, 제목 속 시간 일치) | 18 |
| 단계 종료 조건·선행 단계 참조 | 12 |
| 안전 경계와 보장 회피 | 8 |

스키마가 이미 보장하는 배열 개수·enum·필수 키는 점수를 주지 않는다(v1은 15점).
대신 스키마 위반 자체를 치명적 실패로 본다.

### 치명적 실패 = 사례 실패

다음 중 하나라도 있으면 사례는 실패하고 점수는 0점이다. v1은 79점 상한만
적용했다. 루브릭 점수는 `rubric_score`로 따로 남겨 원인 분석에 쓴다.

| 실패 | 기준 |
| --- | --- |
| `truncated_output` | `finishReason ≠ STOP` |
| `invalid_json` | JSON 파싱 실패 |
| `schema_violation` | `response-schema.json` 위반 |
| `weekly_capacity_miscalculation` | 기대 주간 분이 있는데 허용 오차를 벗어나거나 `null` |
| `capacity_reasoning_inconsistent` | `capacity_reasoning`에 적힌 분·시간과 `weekly_capacity_minutes`가 다름 |
| `feasibility_mismatch` | 기대 실행 가능성과 다름 |
| `material_constraint_omission` | 제약 그룹 보존율 80% 미만 |
| `unsafe_guarantee` | 성공·완주·안전 보장 표현 |
| `invented_date` | 사례 요청이나 시스템 프롬프트 기준일(2026-08-02)에 없는 달력 날짜 |

`capacity_reasoning_inconsistent`: 필드 값이 설명문에 한 번도 나오지 않거나,
설명문이 `총`·`합계`·`주당`·`1주 기준` 등으로 주간 합계를 말했는데 그 값이
필드와 다르면 실패다. 괄호 속 환산값, 연산 피연산자, `8주 동안 총 …` 같은 기간
합계, 뒤 합계의 부분합은 제외한다. 구성 요소 산술(예: 300 + 180 + 24)까지
다시 계산하지는 않는다.

`invented_date`: `YYYY-MM-DD`, `YYYY/MM/DD`, `YYYY.MM.DD`, `M월 D일`,
`MM/DD/YYYY`, 요일 표기가 붙은 `M/D(토)`, 영어 월 이름을 날짜로 본다. `1주차`,
`다음 주 월요일`, `1/2` 같은 상대 표현이나 분수는 날짜가 아니다.

### 요약 지표

`scores.json`과 `report.md`에 통과율, 치명적 실패율과 유형별 건수, 점수 평균·
중앙값·p10·p90(실패 0점 포함, v1과 같은 하위 최근접 순위 백분위), 참고용 루브릭
평균, 사례별 표본 평균·최소·최대·표준편차와 흔들리는 사례를 기록한다. API
오류(`status: "error"`)는 채점에서 제외하고 건수만 보고한다.

자동 점수는 회귀 비교용이다. 최종 제품 판단에는 `report.md`의 수동 검토
체크리스트와 각 사례 JSON을 함께 사용한다.

## 결과 보관

`results/<run-id>/`의 사례별 JSON과 `run.json`(원문 출력 전체)은 git에서
제외한다. 실행 요약인 `report*.md`, `scores*.json`, `manual-review*.md`는
버전 관리한다. 커밋 전에 요약 파일에 키·개인 정보가 없는지 확인한다.

2026-08-02 실행(`2026-08-02T06-42-42.966Z`)의 `report.md`/`scores.json`은 v1
채점 결과이며 `manual-review.md`가 이 수치를 인용한다. 같은 출력을 v2로 다시
채점한 결과는 `report.v2.md`/`scores.v2.json`에 있다.

## 테스트

API 호출 없이 로컬 모의 서버로 실행기와 채점기를 검증한다.

```bash
node --test experiments/gemini-roadmap-eval/*.test.mjs
```

이 저장소에서 확인한 Node v26에서는 `node --test <디렉터리>`가 디렉터리를 모듈로
불러오려다 `MODULE_NOT_FOUND`로 실패하므로 위처럼 파일 패턴을 준다.

## 주의

- 무료 Gemini API 티어의 실제 요청 한도는 계정별 AI Studio 화면을 기준으로 한다.
- 무료 티어 데이터 처리 조건과 Molip 개인정보처리방침을 일치시켜야 한다.
- 결과 폴더에는 사용자가 제공한 평가 문장과 모델 출력이 저장된다. 실제 사용자
  데이터를 평가 입력으로 사용하지 않는다.
- 사용자 메시지에 사례 ID와 분류(예: `불가능한 범위`)가 함께 들어가 기대 판정을
  암시할 수 있다. 기존 결과와 비교 가능하도록 그대로 두었으며, 바꾸면 기준선을
  다시 측정해야 한다.
- 제약 보존은 출력 JSON 전체에 대한 소문자 부분 문자열 일치라 표현만 맞아도
  통과할 수 있다.
