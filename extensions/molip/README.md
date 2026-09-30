# Molip Chrome 가져오기 · 검증 버전

ChatGPT에서 만든 계획을 직접 붙여넣어 정리하는 Chrome 사이드 패널입니다. 같은 화면을 Molip `/import`에서도 사용할 수 있습니다. AI API 키와 유료 추론 서버를 사용하지 않습니다.

## 지금 확인하기

개발 서버 실행: 프로젝트 루트에서 `npm run dev`. 기본 주소는 `http://localhost:3000`입니다.

- 실제 가져오기 화면: <http://localhost:3000/import>
- 저장 시뮬레이션: <http://localhost:3000/tests/browser/plan-import.html>

시뮬레이션은 실제 서비스로 요청을 보내지 않습니다. ‘응답 유실’을 선택하고 두 번 저장하면 ‘요청 2회 · 생성 1개’로 재시도의 중복 방지를 확인할 수 있습니다. 데이터는 해당 페이지의 메모리에만 있으며 새로고침하면 사라집니다.

## Chrome에 직접 설치

1. `npm run build:extension`을 실행합니다. 준비된 패키지는 `artifacts/molip-chrome`입니다.
2. Chrome 주소창에 `chrome://extensions`를 입력하고 ‘개발자 모드’를 켭니다.
3. ‘압축해제된 확장 프로그램을 로드합니다’를 누르고 위 폴더를 선택합니다.
4. 도구 모음에서 Molip을 고정하고 아이콘을 누릅니다.
5. ‘예제로 시작 → 양식으로 정리’를 먼저 확인합니다. 일반 문장은 다운로드 안내에 동의한 뒤 ‘브라우저 AI로 정리’를 누릅니다.

이 개발용 패키지는 `http://localhost:3000/import`로 초안을 전달합니다. 웹사이트와 API 배포 후 `npm run build:extension:production`으로 공개 도메인용 패키지를 만듭니다. 공개 도메인용 결과는 `artifacts/molip-chrome-production`에 따로 생성되므로 이미 설치한 개발 패키지를 덮어쓰지 않습니다. 이 명령은 Store에 업로드하거나 공개하지 않습니다. 운영용을 사용하려면 확장 관리 화면에서 운영용 폴더를 선택해 설치합니다.

## 지원 범위

- JSON, `# 프로젝트 / ## 단계 / - 할 일` 양식: GPU 없이 처리.
- 자유 문장: WebLLM 0.2.85 / Qwen2.5-1.5B-Instruct, GPU Web Worker에서 처리.
- 모델 가중치 약 869 MB와 설정·토크나이저를 최초 다운로드. GPU 메모리 약 1.6 GB 이상을 요구하며 실제 가용성은 기기에 따라 달라짐.
- AI 입력 최대 2,400자, 일반 입력 48 KB. 최대 12단계, 단계당 25개, 전체 100개 할 일.
- 모델은 제목과 메모만 추출. 날짜·시간을 자동 배정하지 않음. 숫자 누락 후보를 경고하지만 모든 의미적 오류를 탐지하는 것은 아님.
- 수정 가능한 미리보기, JSON 내려받기, 취소, 모델 캐시 삭제 지원.
- 검증 범위는 데스크톱 Chrome. 스마트폰 및 GPU가 없는 환경에서는 양식 가져오기 사용.

## 저장과 보안

확장 프로그램은 로그인 토큰이나 서버 비밀키를 보관하지 않습니다. Chrome의 `sidePanel`, `storage`와 대상 사이트 `/import`의 전달 스크립트만 사용합니다. ChatGPT 페이지 읽기, 전체 사이트 접근, 클립보드 감시 권한은 없습니다.

전달 초안은 확장 프로그램의 `storage.session`에 보관합니다. 전달 토큰은 5분간 유효하며 한 번만 사용할 수 있습니다. 소비 시 삭제하고, 새 전달을 시작할 때 만료 데이터를 청소합니다. 브라우저 세션이 끝나면 세션 저장소도 없어집니다. 계획 내용은 URL에 넣지 않습니다.

웹사이트는 전달된 초안을 다시 검증하고, 사용자가 로그인 계정과 내용을 확인한 뒤 저장하도록 합니다. 서버는 일반 Google 웹 세션과 현재 약관 동의를 요구합니다. 기존 GPT/MCP 인증 경로의 권한을 변경하지 않았습니다. 새 프로젝트·단계·할 일 생성만 가능하며, 기존 ID 지정·수정·삭제는 거부합니다. 저장은 단일 DB 트랜잭션, 동일 요청 재시도, 사용자별 시간당 10회 제한을 적용합니다.

원문은 정리 과정에서 외부 AI로 전송하지 않습니다. 모델 다운로드 시 Hugging Face에 접속합니다. 최종 저장을 선택하면 정리한 내용이 Molip에 저장됩니다. 모델 캐시는 ‘모델 삭제’로 지울 수 있으며, 입력 원문은 앱 자체가 영속 저장하지 않습니다.

## 서버 반영 순서

저장 버튼은 서버의 `browser_roadmap_import` 지원 여부가 확인될 때만 활성화됩니다. 로그인과 내용 확인을 완료해도 저장 서버 업데이트 전에는 버튼이 비활성화되며, 버튼 옆에서 이유와 연결 다시 확인을 제공합니다.

1. PR의 Web·Edge·Database·통합 테스트 및 Vercel 빌드 통과 후 main에 반영.
2. 같은 main SHA의 미승격 Vercel 배포를 준비하고, `.github/workflows/supabase.yml`의 `backend_handoff` 실행. 이 경로로 새 migration과 Edge를 순서대로 배포하고 `/health`의 `browser_roadmap_import: true` 확인.
3. 해당 Vercel 배포만 승격 후 `post_promotion_smoke` 실행. 웹 `/import`에서 로그인 계정의 실제 저장·조회 검증.
4. 공개 도메인용 확장 패키지로 설치·전달·GPU 실행 검증 후 Store 제출 준비.

단위 테스트는 PostgreSQL WASM에서 새 함수와 기존 인증·동의 함수를 실행합니다. 별도로 CI에서 전체 Supabase 마이그레이션·pgTAP·Auth/Edge/Realtime 검증을 실행합니다. `supabase/tests/edge_e2e.mjs`에는 일반 로그인 저장, 재시도 중복 방지, 충돌, 날짜 보존, 다른 계정 격리, 미동의·비로그인 거부를 포함합니다.

## 재현 가능한 검사

```sh
npm test
npm run lint
npm run build
npm run build:extension
npx deno check --config supabase/functions/api/deno.json supabase/functions/api/index.ts
npx deno test --config supabase/functions/api/deno.json --allow-env --allow-net supabase/functions/api/api_test.ts
```

브라우저에서 실제 GPU 한국어 변환(3단계·6개 행동), 양식 변환, 저장 전 확인, 응답 유실 후 재시도(2회 요청·1개 생성), 390px 화면 배치를 확인했습니다. 최초 GPU 결과는 행동을 합치고 수량을 누락하는 문제가 있어 행동 분리 지시문과 숫자 누락 경고를 추가했습니다. 이 결과는 전반적인 한국어 정확도를 보장하는 벤치마크는 아닙니다.

Chrome 확장 관리 화면에서의 실제 설치 및 확장→웹 전달은 별도 확인이 필요합니다. 전달 프로토콜은 단위 테스트로 origin·경로·만료·동시 소비를 검사했습니다. 외부 JavaScript/WASM을 실행하지 않도록 런타임을 패키지에 포함하고, 다운로드한 런타임의 SHA-256을 `model-lock.json`으로 고정합니다. 가중치도 고정된 저장소 revision을 사용합니다.
