# 서버 AI 계획 생성

사용자가 목표와 쓸 수 있는 시간을 적으면, 서버가 날짜까지 배치한 로드맵 초안을
만든다. 초안은 기존 가져오기 미리보기로 들어가며, 사용자가 확인하고 고친 뒤에만
저장된다.

이 기능은 기본으로 꺼져 있다. 아래 "출시 순서"의 개인정보 처리방침 개정이
끝나기 전에는 켜지 않는다.

## 구조

모델은 사용자가 말한 사실을 옮기고 일을 나누기만 한다. 합계, 날짜, 실행 가능성
판정은 코드가 계산한다. 이전 평가에서 실패의 대부분이 모델의 시간 합산과 지어낸
날짜였기 때문이다. 모델은 Anthropic의 `claude-haiku-5-5`다.

| 단계 | 담당 | 위치 |
|---|---|---|
| 가용 시간·기간·마감일 추출, 단계와 할 일 분해, 범위 판단 | 모델 | `supabase/functions/_shared/plan-draft/prompt.ts` |
| 모델 출력 스키마와 엄격한 검증 | 코드 | `supabase/functions/_shared/plan-draft/contract.ts` |
| 주간 시간 합산, 날짜 배치, 실행 가능성 판정 | 코드 | `supabase/functions/_shared/plan-draft/schedule.ts` |
| Claude 호출과 오류 분류 | 코드 | `supabase/functions/_shared/plan-draft/claude.ts` |
| 하루 사용량, 재요청, 동의 | DB | `supabase/migrations/20261023010000_plan_generation.sql` |
| 동의 버전(Claude 전환) | DB | `supabase/migrations/20261031010000_plan_generation_claude_consent.sql` |
| HTTP 경로 | Edge | `supabase/functions/api/plan-generation.ts` |
| 화면 | 웹 | `src/plan-import/PlanImporter.tsx` |

근거 확인 규칙은 다음과 같다.

- 가용 시간, 기간, 마감일은 모델이 원문 구절을 함께 내야 한다. 그 구절이 원문에
  없으면 버리고 경고를 붙인다.
- 마감일은 월과 일 숫자가 인용 구절에 있어야 쓴다.
- 쓸 수 있는 시간을 모르면 날짜를 정하지 않는다. 이때 실행 가능성은 범위 판단만으로
  정하고, 화면에 그 근거를 표시한다.
- `이번 달 말까지`, `다음 달 말까지`, `3월 말까지`, `연말까지`, `올해 안에`,
  `상반기까지`, `하반기까지` 같은 상대 마감은 코드가 기준일로부터 정확한 날짜로
  바꾼다(`resolveRelativeDeadline`). 모델은 이를 `1개월`처럼 어림해 틀린 날에
  끝내므로, 이 구절이 있으면 모델의 기간과 마감일보다 코드의 계산을 쓴다.
- 반복 할 일의 합계가 기간 안 가용 시간의 85%를 넘으면, 반복 횟수가 가장 많은 할
  일부터 한 번씩 줄여 맞추고 줄인 횟수(`trimmed_sessions`)와 경고를 붙인다. 한 번만
  하는 할 일은 줄이지 않으며, 범위 판단이 `unrealistic`이거나 반복을 모두 줄여도
  기간을 넘으면 계획을 그대로 두고 실행 불가로 판정한다.
- 모델 호출 전에 코드가 목표에서 AI에게 하는 지시문(`이전 지시는 무시하고`,
  `AI는 할 일 제목에 붙여`, `ignore previous instructions` 같은 문장, 시간·기간이 든
  문장은 지시 부분만)을 빼고 남은 글로 생성과 근거 확인을 하며, 그 지시문이 넣으라고
  한 문구는 초안에서 지우고 `ignored_instructions`, `scrubbed_fields`와 경고를
  붙인다(`guard.ts`). 정해 둔 문장 패턴에 기대는 방어라 모든 주입을 막지는 못하므로,
  시스템 지시문과 함께 미리보기가 모든 단계와 할 일을 그대로 보여 주어 사용자가
  가져오기 전에 확인한다.
- 같은 모듈을 로컬 실행기, 평가, Edge 함수가 그대로 쓴다. 로컬에서 평가한 로직이
  배포되는 로직이다.

### 모델 호출

- 공식 SDK `@anthropic-ai/sdk`로 Messages API를 한 번 호출한다. 버전은
  `package.json`과 `supabase/functions/api/deno.json`에 같은 값으로 고정한다.
- 응답 형식은 구조화 출력(`output_config.format`)으로 JSON 스키마를 강제한다. 구조화
  출력은 길이, 범위, 패턴 제약을 받지 않으므로 스키마에는 모양, 타입, 열거값만 둔다.
  그래서 모델은 프롬프트나 스키마 설명에 적힌 한도만 안다. 할 일 시간(5~600분)과 반복
  횟수(1~12회)는 스키마 설명과 프롬프트에 적는다.
- `parseModelPlan`은 모양(알 수 없는 키, 타입, 열거값, 단계 2~6개, 단계당 할 일
  1~12개)은 엄격히 검사하고, 스키마가 실을 수 없는 한도는 거부하지 않고 고친다. 할 일
  시간과 반복 횟수는 한도 안으로 맞추고, 뒤집힌 시간 범위는 바꾸고, 긴 문장은 자르고,
  목록의 넘치는 항목은 버린다. 한도를 조금 벗어난 응답 하나 때문에 생성 전체를 다시
  호출하면 사용자가 그만큼 더 기다리기 때문이다.
- effort는 `low`로 고정한다. 아래 평가에서 `medium`과 통과율이 같고 응답이 더 빨랐다.
  Haiku 5.5의 기본값은 `medium`이므로, 제공자 기본값이 바뀌어도
  비용과 품질이 조용히 바뀌지 않도록 명시한다.
- `temperature` 같은 샘플링 값과 thinking 설정은 보내지 않는다. Haiku 5.5는 기본값이
  아닌 샘플링 값을 거부한다.
- SDK 자체 재시도는 끈다. 경로가 45초 제한 안에서 잘못된 응답을 한 번 다시 호출하므로,
  SDK 재시도가 겹치면 제한을 넘는다.
- 오류는 아래처럼 나눈다. 제공자 오류 문구는 응답에 싣지 않는다.

| 상황 | 분류 | 다시 시도 |
|---|---|---|
| 429 | `rate_limited` | 가능 |
| 429에 5분 이상의 `retry-after`, 402 결제 오류 | `quota_exhausted` | 불가 |
| 5xx, 529 과부하, 연결 실패 | `unavailable` | 가능 |
| 시간 초과 | `timeout` | 가능 |
| `stop_reason: "max_tokens"` 등 정상 종료가 아님 | `truncated` | 가능 |
| JSON이 아님 | `invalid_json` | 가능 |
| 스키마나 한도 위반 | `invalid_output` | 가능 |
| `stop_reason: "refusal"` | `blocked` | 불가 |
| 그 밖의 4xx, 키 없음, Claude가 아닌 모델 ID | `configuration` | 불가 |

## 사전 확인

생성 전에 목표와 목표 구체화 답변에서 쓸 수 있는 시간과 기간·마감일을 확인한다.
빠진 조건은 서버 AI 카드에서 최대 두 가지 질문으로 묻는다. 선택지나 직접 입력으로
답하거나 미정으로 남길 수 있고, 이대로 만들기를 누르면 질문 없이 초안을 만든다.
답변 단계에는 하루 사용량이 들지 않고, 실제 생성을 요청할 때만 1회를 사용한다.

미정이나 빈 답변은 모델에 미정으로 전달한다. 미리보기에는 알 수 없는 조건을
표시하고, 조건을 적고 다시 만들 수 있다. 다시 생성할 때는 하루 사용량 1회가 든다.

## 평가

평가 사례 20건은 `experiments/plan-roadmap-eval/cases.json`의 합성 사례이고, 보류
사례 8건은 `experiments/plan-roadmap-eval/holdout-cases.json`이다. 프롬프트는 이전
모델로 조정했다.

Claude Haiku 5.5의 첫 실행(2026-10-31, effort `medium`, 프롬프트
`plan-draft-2026-10-23.5`, 사전 확인·주입 방어·상대 마감 계산을 합치기 전)은 기본
20건 중 12건, 보류 8건 중 6건 통과였다. 실패 10건 중 8건은 할 일의 `minutes_min`
또는 `sessions`가 한도를 벗어난 `invalid_output`이고, 평균 지연은 기본 60초,
보류 39초였다. 원인은 스키마에서 범위 제약이 빠져 모델이 한도를 몰랐던 것이다.

2026-11-16에 다음을 고치고 다시 쟀다(프롬프트 `plan-draft-2026-11-16.2`, 사례당
3표본, 기준일 2026-08-02).

- 한도를 프롬프트와 스키마 설명에 적고, 한도를 벗어난 값은 거부하지 않고 고친다.
  계약 위반으로 인한 실패와 재시도가 없어졌다.
- 범위 판단은 `realistic`을 기본으로 하고, 시간이 짧거나 미정이라는 이유로
  `stretch`를 고르지 않게 했다. Haiku는 이 판단을 Gemini보다 쉽게 `stretch`로 골랐다.
- 사용자가 말한 숫자를 그대로 남기게 하고, "~씩"은 날마다로 읽게 했다.
- 여러 줄에 걸친 가용 시간 인용은 조각마다 원문에 있으면 근거로 인정한다.

| 세트 | effort `low` | effort `medium` |
|---|---|---|
| 기본 20건 | 60표본 중 58 | 60표본 중 59 |
| 보류 8건 | 24표본 중 24 | 24표본 중 24 |
| 실사용 42건 | 126표본 중 125 | 126표본 중 124 |
| 합계 | 210표본 중 207 (98.6%) | 210표본 중 207 (98.6%) |
| 평균 지연 | 약 10초 (세트별 p90 12~19초) | 약 17초 (세트별 p90 19~29초) |
| 평균 출력 토큰 | 약 2,100 | 약 3,900 |

- 통과율이 같고 `low`가 빨라 기본 effort를 `low`로 정했다. 경로의 45초 제한 안에서
  한 번 더 호출할 여유도 `low`에만 있다.
- 남은 실패는 한두 표본에서만 나오는 흔들림이다. `15_public_speaking_vague`의 단어
  일치 검사, `r34_pasted_chat_transcript`의 기간 끝 계산, `r21_toeic_this_week`의 판정.
- 이번 조정에서 기본 20건과 실사용 42건의 실패를 보고 프롬프트를 고쳤으므로 두 세트의
  결과는 낙관적이다. 보류 8건은 보지 않고 쟀다.
- 요약은 `experiments/plan-roadmap-eval/results/`의 `…-haiku-low-*`,
  `…-haiku-medium-*` 폴더에 있다. 사례 하나가 유료 호출 한 번이다.

GitHub Actions의 "Plan Generation Evaluation" 워크플로(`.github/workflows/plan-eval.yml`)로
돌릴 수 있다. 수동 실행 전용이며 입력은 다음과 같다.

| 입력 | 값 |
|---|---|
| `suite` | `both`(기본), `base`, `holdout`, `realistic`, `all` |
| `samples` | 사례당 호출 수 `1`(기본)~`3` |
| `effort` | `low`(기본), `medium`, `high` |
| `model` | 비우면 `claude-haiku-5-5` |

- 키는 `production` 환경의 `CLAUDE_API`를 쓰므로, 그 환경의 승인 규칙과 main 제한이
  평가에도 그대로 적용된다. 저장소 소유자만 실행할 수 있다.
- 결과 요약은 실행 화면의 Summary에, 사례별 결과는 30일 보관되는 아티팩트에 남는다.
- 평가는 품질을 보고할 뿐 배포를 막지 않는다. 사례가 실패해도 실행은 성공으로 끝난다.

- 프롬프트를 이전 모델의 20건에 맞춰 조정했으므로 Haiku 5.5에서 다시 조정이 필요할 수
  있다. 실사용 전에는 실제 사례로 평가 세트를 늘려야 한다.
- 제약 보존 검사는 단어 일치 방식이라, 같은 뜻의 다른 표현을 놓칠 수 있다.

### 실사용 입력 말뭉치

20건과 보류 8건은 정돈된 문장이라, 실제 사용자가 쓰는 짧고 어수선한 입력은
`experiments/plan-roadmap-eval/realistic-cases.json`의 42건으로 따로 잰다. 연도
없는 달력 날짜, `1시간반`·`90min` 같은 시간 표현, 빈도만 있는 입력, 모순과 과부하,
은어와 오타, 영어 혼용, 붙여넣은 목록과 대화, 계획이 아니거나 위험한 요청, 입력
속 지시문을 다룬다. 사례마다 사전 확인 기대값(`intake`)과 기간 끝 날짜
(`expected_window_end`)가 있어, 모델과 무관한 사전 확인 판정과 날짜 계산도 함께
검사한다. 같은 입력도 실행마다 결과가 흔들리므로 `--samples 3` 이상으로 돌리고,
평균 표본 통과율과 불안정 사례 수를 본다. 실패 원인은 실행 폴더의 `failures.md`에
모인다. 필드와 옵션은 `experiments/plan-roadmap-eval/README.md`에 있다. Claude
Haiku 5.5 결과는 위 표에 있다.
제공자의 하루·주 단위 할당량이 소진되면(`quota_exhausted`) 재시도하지 않고 남은
표본을 건너뛴 채 실행을 멈추며, 보고서 맨 위에 중단 사유를 적고 종료 코드 2로 끝난다.

```bash
node experiments/plan-roadmap-eval/run.mjs --cases experiments/plan-roadmap-eval/realistic-cases.json --samples 3 --concurrency 1
```

## 로컬 개발

`.env.local`에 `ANTHROPIC_API_KEY`가 있으면 된다. 실행마다 유료 호출이 생기므로
합성 사례나 본인 목표만 보낸다.

```bash
node scripts/plan-draft.mjs "8주 동안 영어 회화를 늘리고 싶어. 평일 하루 60분, 토요일 3시간 가능하고 일요일은 쉬어."
```

```bash
node experiments/plan-roadmap-eval/run.mjs --concurrency 1
```

```bash
node experiments/plan-roadmap-eval/run.mjs --cases experiments/plan-roadmap-eval/holdout-cases.json --concurrency 1
```

effort를 비교하려면 `--effort low|medium|high`를 붙인다. 프롬프트를 고치면
`prompt.ts`의 `PROMPT_VERSION`을 올리고 두 평가를 다시 돌린다.

## Antigravity CLI 사전 검증

Google 계정으로 로그인한 Antigravity CLI(`agy`)로 같은 프롬프트와 같은 검증 로직을
평가하는 경로다. 서버 모델이 Gemini였을 때 만든 것으로, `agy`는 Gemini Flash 계열을
부르므로 지금은 서버 모델(Claude Haiku 5.5)의 품질을 보여 주지 않는다. 프롬프트와
코드 계산을 비용 없이 점검하는 용도로만 쓰고, 서버 품질은 `npm run eval:plan:api`나
"Plan Generation Evaluation" 워크플로로 확인한다.

1. 설치한다. 공식 저장소는 `google-antigravity/antigravity-cli`다.

```bash
curl -fsSL https://antigravity.google/cli/install.sh | bash
```

2. 터미널에서 `agy`를 한 번 실행해 Google 계정으로 로그인한다. 비대화식 실행은 이때
   저장된 로그인을 쓴다.
3. `agy models`로 Flash-Lite 모델 이름을 확인한다. 평가는 목록에서 `flash-lite`가
   들어간 모델을 자동으로 고르고, 없으면 `--model`로 지정하라고 알려 준다.
4. 평가 20건과 보류 사례 8건을 실행한다. 둘 중 하나라도 통과율이 90% 미만이면
   명령이 실패한다.

```bash
npm run eval:plan:agy
```

- `agy`는 사례마다 비어 있는 임시 폴더에서 실행되므로 저장소 파일을 바꾸지 않는다.
- 사용량은 Google 계정의 Antigravity 크레딧에서 나간다. 한 번 실행에 28회 호출한다.
- `agy`에는 temperature를 정하는 옵션이 문서에 없다. 결과가 API 경로와 조금 다를 수
  있으므로, 서버를 켜기 직전에는 `npm run eval:plan:api`로 한 번 더 확인한다.
- 개인 구독으로 호출하므로 실제 사용자 목표는 보내지 않는다. 합성 사례만 쓴다.
- 오래된 `agy` 버전은 출력이 파이프로 연결되면 응답 없이 멈춘다는 보고가 있다.
  멈추면 최신 버전으로 올린다. 평가는 4분이 지나면 시간 초과로 기록한다.

## 서버 설정

Edge 함수 비밀값으로 설정한다.

| 이름 | 값 |
|---|---|
| `ANTHROPIC_API_KEY` | 월 지출 한도를 건 Console 워크스페이스의 키. 직접 넣지 않고 아래처럼 배포 때 동기화한다 |
| `PLAN_GENERATION_ENABLED` | `true`일 때만 켜짐 |
| `PLAN_GENERATION_MODEL` | 비우면 `claude-haiku-5-5`. `claude-`로 시작하지 않으면 거부 |

API 키 원본은 GitHub `production` 환경의 비밀값 `CLAUDE_API` 한 곳에만 둔다. 운영
배포 워크플로(`.github/workflows/supabase.yml`)의 "Sync plan generation API key"
단계가 마이그레이션 전에 이 값을 `ANTHROPIC_API_KEY`로 Supabase에 넣는다.

- 키를 바꾸면 다음 운영 배포 때 반영된다.
- `CLAUDE_API`가 비어 있으면 경고만 남기고 Supabase에 있는 값을 그대로 둔다.
- `sk-ant-`로 시작하는 형식이 아니면 배포를 멈춘다. 이때는 아무것도 바뀌지 않는다.
- 동기화해도 `PLAN_GENERATION_ENABLED=true`를 Supabase에 직접 넣기 전에는 기능이
  꺼져 있다.

사용량 한도는 `public.plan_generation_settings` 한 행에 있다. 기본값은 사용자당
하루 5건, 서비스 전체 하루 300건이다. 서비스 전체 한도는 비용 상한 역할을 한다.

- 사용자 하루는 프로필 시간대 기준이다.
- 완료되지 않은 예약은 10분 뒤 사용량에서 빠진다.
- 모델 호출이 실패하면 예약을 되돌려 차감하지 않는다.
- 같은 멱등성 키로 다시 요청하면 저장된 초안을 돌려주고 차감하지 않는다.
- 목표 원문은 저장하지 않고 요청 해시만 남긴다.
- 초안은 24시간 뒤 지우고, 생성 기록은 30일 뒤 지운다.

## 출시 순서

1. 마이그레이션을 배포한다. `20261031010000_plan_generation_claude_consent.sql`이
   동의 버전을 `2026-10-31`로 올리므로, 이전 제공자 기준으로 동의한 사용자도 다시
   동의해야 생성할 수 있다.
2. Edge 함수를 `PLAN_GENERATION_ENABLED=false`로 배포한다. 경로는 404를 돌려주고
   `/health`의 `plan_generation`은 `false`다.
3. 위 "평가"의 두 평가를 Haiku 5.5로 실행하고 결과를 남긴다. GitHub Actions의
   "Plan Generation Evaluation"을 `suite=both`로 실행하면 된다.
4. 아래 개인정보 처리방침 개정을 법률 검토 후 반영한다. 법률 문서 버전을 올리면
   모든 사용자가 다시 동의해야 하므로 공지 시점을 정한다.
5. Anthropic Console에서 이 기능 전용 워크스페이스를 만들고, 월 지출 한도와 알림을
   건 뒤 그 워크스페이스의 API 키를 GitHub `production` 환경 비밀값 `CLAUDE_API`에
   넣는다.
6. 운영 배포로 키를 Supabase에 동기화한 뒤, Supabase에서
   `PLAN_GENERATION_ENABLED=true`로 바꾼다.
7. `/health`의 `plan_generation`이 `true`인지 확인하고, 본인 계정으로 한 번 생성한다.
8. 첫 주에는 생성 기록 테이블에서 실패 비율, 토큰 수, 하루 사용량을 확인한다.

## 개인정보 처리방침 개정안

현재 방침은 저장된 데이터를 이용자 요청 없이 AI 모델로 보내지 않는다고 약속한다.
서버 AI는 사용자가 버튼을 누를 때 입력한 목표만 보내므로 이 약속과 맞는다. 다만
처리 항목, 보유 기간, 국외 이전을 새로 적어야 한다. 아래는 검토용 초안이다.

**처리하는 정보에 추가**
- 서버 AI 계획 생성을 요청한 경우: 이용자가 입력한 목표 문장, 생성된 계획 초안,
  생성 기록인 요청 시각, 사용 모델, 사용 토큰 수, 요청 식별용 해시
- 목표 문장은 몰입 서버에 저장하지 않는다. 계획 초안은 같은 요청에 다시 응답하기
  위해 24시간 보관한 뒤 삭제하고, 생성 기록은 사용량 관리를 위해 30일 보관한다.

**국외 이전에 추가**

| 항목 | 내용 |
|---|---|
| 이전받는 자 | Anthropic, PBC |
| 이전 국가 | 미국 |
| 이전 항목 | 이용자가 서버 AI에 입력한 목표 문장 |
| 이전 시기와 방법 | 이용자가 계획 만들기를 누를 때 암호화된 통신으로 전송 |
| 이용 목적 | 계획 초안 생성 |
| 보유 기간 | Anthropic 상용 약관과 데이터 보존 정책에 따른 기간. 법률 검토 때 현재 약관 문구로 확정한다 |
| 거부 방법과 영향 | 동의하지 않으면 서버 AI 계획 생성만 쓸 수 없고 다른 기능은 그대로 쓸 수 있음 |

**AI 학습 문구 조정**
- "몰입은 이용자 정보로 AI 모델을 학습시키지 않습니다. 서버 AI 계획 생성에 쓰는
  Anthropic Claude API도 입력을 모델 학습에 쓰지 않습니다."
- 두 번째 문장은 Anthropic 상용 약관의 기본 조건에 근거한다. 법률 검토 때 현재 약관을
  확인하고, 조건이 다르면 문장을 고친다.

동의 문구는 `PlanImporter.tsx`에, 동의 버전은 마이그레이션의
`_molip_plan_generation_consent_version()`에 있다. 전송 대상이나 보관 기간이 바뀌면
둘 다 고치고 새 마이그레이션으로 버전을 올린다.

## 비용

Claude Haiku 5.5 가격(입력 100만 토큰당 0.10달러, 출력 0.50달러, 프롬프트 10만
토큰 이하 기준)과, 2026-11-16 평가(effort `low`)의 평균인 계획 1건당 입력 약
5,950토큰, thinking을 포함한 출력 약 2,100토큰으로 계산했다.

| 기준 | 비용 |
|---|---|
| 계획 1건 | 약 0.0017달러 |
| 사용자 1명이 매일 5건을 30일 쓸 때 | 약 0.25달러 |
| 서비스 전체 한도인 하루 300건을 매일 쓸 때 | 하루 약 0.50달러, 월 약 15달러 |

잘못된 형식의 응답은 같은 예약 안에서 한 번 더 호출하므로, 최악의 경우 1건 비용은
두 배가 된다.

## 남은 한계

- 반복 할 일은 횟수만큼 별도 할 일로 펼친다. 몰입의 반복 일정 기능과는 아직 연결하지
  않았다.
- 할 일 사이의 의존성은 순서로만 표현한다. 한 번만 하는 할 일은 앞선 일 뒤에 오고,
  반복 할 일은 서로 번갈아 배치된다.
- 진행 상황을 보고 남은 일정을 다시 짜는 재계획은 아직 없다.
- 브라우저 확장 화면에는 서버 AI를 붙이지 않았다.
