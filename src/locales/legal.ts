import type { MessageSegment } from "./types";

export const legalMessages: MessageSegment = {
  en: {
    "6-3. ChatGPT MCP 연결": "6-3. ChatGPT MCP connection",
    "ChatGPT MCP 연결은 위 GPT Action과 같은 저장 항목, OAuth 인증, 보유 기간과 철회 기준을 사용합니다. 미리보기는 저장하지 않으며, 확인한 로드맵만 새 프로젝트로 저장합니다. 기존 프로젝트 조회·수정·삭제 권한은 제공하지 않습니다. Molip 설정의 GPT 연결 해제는 MCP 승인과 토큰도 함께 철회합니다.": "The ChatGPT MCP connection uses the same saved fields, OAuth authentication, retention periods, and revocation rules as the GPT Action above. Preview does not save data; only an approved roadmap is saved as a new project. Access to read, modify, or delete existing projects is not provided. Disconnecting GPT in Molip settings also revokes MCP grants and tokens.",
    "개인정보 처리방침 · 몰입": "Privacy Policy · Molip",
    "몰입이 처리하는 개인정보, 보유 기간과 이용자의 권리를 안내합니다.":
      "Learn what personal data Molip processes, how long it is retained, and what rights you have.",
    "서비스 이용약관 · 몰입": "Terms of Service · Molip",
    "몰입 무료 서비스의 이용 조건과 운영 원칙을 안내합니다.":
      "Learn the terms and operating principles of the free Molip service.",
    "몰입 홈으로 이동": "Go to Molip home",
    "몰입": "Molip",
    "법적 문서": "Legal documents",
    "개인정보 처리방침": "Privacy Policy",
    "이용약관": "Terms of Service",
    "언어": "Language",
    "문서 언어 선택": "Select document language",
    "해야 할 일은 선명하게. 집중은 조용하게.":
      "Clear tasks. Quiet focus.",
    "최종 수정일": "Last updated",
    "시행일": "Effective date",
    "공식 서비스": "Official service",
    "운영 국가": "Operating country",
    "대한민국": "South Korea",
    "사업장 주소": "Business address",
    "현재 별도 사업장 없이 개인이 운영하는 무료 서비스로 공개 주소를 두지 않습니다. 모든 문의와 권리 요청은 위 이메일로 접수합니다.":
      "This free service is operated by an individual without a separate business location, so no public address is provided. All inquiries and rights requests are accepted at the email above.",
    "Supabase Free 플랜의 API·데이터베이스 로그는 현재 최대 1일, Vercel Hobby 플랜에서 운영자가 조회할 수 있는 런타임 로그는 현재 최대 1시간, Sentry 오류 이벤트는 현재 플랜 기준 30일":
      "Supabase Free plan API and database logs are currently available for up to 1 day. On Vercel Hobby, runtime logs currently available to the operator are limited to 1 hour. Sentry error events are kept for the current plan's 30-day period.",
    "데이터베이스 전체를 매일 암호화해 백업하며, 각 백업 사본은 생성일로부터 7일 뒤 자동 삭제. 삭제된 데이터도 삭제 전에 만든 백업 사본에는 그 사본의 생성일로부터 최대 7일 남을 수 있음":
      "The full database is backed up and encrypted daily, and each backup copy is deleted automatically 7 days after it is created. Deleted data may remain in a backup copy made before the deletion for up to 7 days from that copy's creation.",
    "서비스 제공을 위해 아래 사업자가 정보를 처리합니다. 이전은 이용자가 로그인하거나 서비스를 이용할 때, 오류가 발생할 때(Sentry), 매일 백업할 때(GitHub) 암호화된 네트워크를 통해 발생합니다.":
      "The providers below process information to deliver the service. Transfers occur over encrypted networks when you sign in or use the service, when an error occurs (Sentry), and during the daily backup (GitHub).",
    "이전 국가·지역": "Transfer country or region",
    "보유 기준": "Retention basis",
    "일본(도쿄 데이터베이스 리전) 및 Supabase와 하위처리자가 운영하는 지역":
      "Japan (Tokyo database region) and locations where Supabase and its subprocessors operate",
    "계정 유지 기간 또는 이용자의 삭제 요청 시까지. 계약 종료 시 공급자 계약에 따른 삭제 절차 적용":
      "Until the account is deleted or the user requests deletion. On contract termination, the provider's contractual deletion process applies.",
    "미국(주요 처리 시설) 및 요청이 전달되는 Vercel 글로벌 CDN·하위처리자 지역":
      "United States (primary processing facilities) and Vercel global CDN and subprocessor locations through which requests are routed",
    "현재 Hobby 플랜에서 운영자가 조회할 수 있는 런타임 로그는 최대 1시간. 배포된 정적 파일은 배포 유지 기간, 그 밖의 정보는 Vercel의 계약·개인정보 처리 기준과 법적 의무에 필요한 기간":
      "On the current Hobby plan, runtime logs available to the operator are limited to 1 hour. Deployed static files remain for the life of the deployment; other information follows Vercel's contractual and privacy terms and periods required by law.",
    "미국 및 Google 데이터센터 운영 지역":
      "United States and locations where Google operates data centers",
    "Google 계정과 개인정보 처리방침의 데이터 유형별 보유 기준에 따름. Molip 계정에서 받은 로그인 정보는 계정 삭제 시 삭제":
      "According to the retention rules for each data type in the Google account and Privacy Policy. Login information received by Molip is deleted when the Molip account is deleted.",
    "미국 및 OpenAI와 하위처리자가 운영하는 지역":
      "United States and locations where OpenAI and its subprocessors operate",
    "Molip 인증 코드는 일회성 교환에 사용. OpenAI 측 접근·갱신 토큰은 연결 해제·만료·철회 시까지, 사용자 입력과 Action 요청·응답은 ChatGPT 설정과 OpenAI 보유 기준에 따라 처리되며 법적 의무 이행 기간은 예외":
      "Molip authorization codes are used for a one-time exchange. Access and refresh tokens on OpenAI's side are handled until disconnect, expiry, or revocation; user inputs and Action requests and responses follow ChatGPT settings and OpenAI retention rules, subject to periods required by law.",
    "오류 모니터링: 이메일·식별자를 제거한 오류 종류와 메시지, 코드 위치, 요청 ID, 쿼리 문자열을 뺀 화면 경로, 브라우저·기기 정보, 전송 과정에서 확인되는 IP 주소. 오류가 발생한 경우에만 전송":
      "Error monitoring: error type and message with emails and identifiers removed, code location, request ID, page path without the query string, browser and device information, and the IP address seen in transit. Sent only when an error occurs.",
    "미국(Sentry US 리전)": "United States (Sentry US region)",
    "현재 플랜 기준 30일 보관한 뒤 Sentry의 보유 기준에 따라 삭제":
      "Kept for the current plan's 30-day period, then deleted under Sentry's retention rules",
    "데이터베이스 백업의 생성·복원 시험·보관: 계정, 서비스 데이터와 기술 정보를 담은 데이터베이스 전체 사본. 백업 작업이 실행되는 동안에만 평문으로 처리하고 암호화해 보관":
      "Creating, restore-testing, and storing database backups: a full copy of the database with account, service, and technical information. It is processed in plaintext only while the backup job runs and is stored encrypted.",
    "미국 및 GitHub와 하위처리자가 운영하는 지역":
      "United States and locations where GitHub and its subprocessors operate",
    "백업 생성일로부터 7일 뒤 자동 삭제":
      "Deleted automatically 7 days after the backup is created",
    "Vercel·Supabase와 Google 처리는 Molip 웹 서비스 제공에 필수이며, Google 인증을 거부하면 가입하거나 로그인할 수 없습니다. Sentry와 GitHub 처리는 오류 대응과 데이터 복구 등 안정적인 운영에 필요합니다. OpenAI 처리는 이용자가 ChatGPT의 Molip Roadmap GPT와 OAuth Action을 선택해 연결·실행할 때만 발생하며 웹앱 이용에는 필수가 아닙니다. 이용자는 Molip 계정과 저장 내용을 삭제하고 Google 계정 설정에서 Molip 연결을 해제할 수 있습니다. Molip 설정에서 GPT 연결을 해제하면 Molip 측 Action 승인과 토큰이 철회되며, ChatGPT의 연결 관리에서도 Molip 연결을 해제하면 OpenAI 측 이후 Action 호출과 토큰 사용을 중단할 수 있습니다.":
      "Processing by Vercel, Supabase, and Google is required to provide the Molip web service, and declining Google authentication prevents registration or sign-in. Processing by Sentry and GitHub is needed for reliable operation, including error response and data recovery. OpenAI processing occurs only when a user chooses to connect and run the Molip Roadmap GPT and OAuth Action in ChatGPT; it is not required to use the web app. Users can delete their Molip account and saved content and disconnect Molip in Google Account settings. Disconnecting GPT in Molip Settings revokes Molip-side Action grants and tokens; disconnecting Molip in ChatGPT's connection management also stops subsequent OpenAI-side Action calls and token use.",
    "보유 기간이 끝난 데이터는 복구하기 어려운 방식으로 삭제합니다. 운영 데이터는 사용자별 접근통제, 인증 토큰 검증, 입력 검증, 전송 암호화와 최소 권한으로 보호합니다. 데이터베이스 백업은 암호화한 상태로만 보관하고 복호화 키는 운영자만 오프라인으로 보관하며, 법적 보존 또는 보안 조사 자료는 일반 서비스 데이터와 분리합니다.":
      "Data is deleted in a manner designed to make recovery difficult when its retention period ends. Production data is protected through per-user access controls, authentication-token and input validation, encryption in transit, and least privilege. Database backups are stored only in encrypted form, and only the operator holds the decryption key, offline. Any legally retained or security-investigation records are separated from ordinary service data.",
    "서비스 운영자는": "The service operator is",
    "이며 공식 서비스 주소는": ", and the official service URL is",
    "서비스 이용 전 만 14세 이상임을 확인하고, 적용되는 이용약관에 동의하며 개인정보 처리방침을 확인해야 합니다. 동의한 문서 버전과 시각은 계정에 기록됩니다.":
      "Before using the service, you must confirm that you are at least 14 years old, agree to the applicable Terms of Service, and acknowledge the Privacy Policy. The document versions and acceptance time are recorded on your account.",
    "이용자는 설정에서 언제든 계정을 삭제할 수 있으며, 보안을 위해 최근 로그인이 필요할 수 있습니다. 계정 삭제 시 운영 데이터베이스의 계정과 서비스 데이터는 즉시 삭제됩니다. 삭제 전에 만든 암호화 백업 사본에는 그 사본의 생성일로부터 최대 7일 동안 남아 있다가 자동 삭제됩니다. 개별적으로 삭제한 프로젝트·할 일의 내용과 연결된 집중 기록은 즉시 삭제하며, 내용이 없는 최소 삭제 처리 식별자만 삭제일로부터 최대 30일 보관합니다. 법률상 보존 또는 보안 조사가 필요한 정보만 분리 보관할 수 있습니다.":
      "You may delete your account at any time in Settings, and a recent sign-in may be required for security. Account and service data are deleted immediately from the production database. Encrypted backup copies made before the deletion keep that data for up to 7 days from each copy's creation and are then deleted automatically. When a project or task is deleted individually, its content and linked focus records are deleted immediately; only minimal content-free deletion identifiers are retained for up to 30 days after deletion. Information required by law or for a security investigation may be retained separately.",
    "몰입은 할 일과 집중 기능에 필요한 정보만 처리합니다. 광고, 분석, AI 학습 또는 결제를 위해 이용자 정보를 수집하지 않습니다.":
      "Molip processes only the information needed for tasks and focus features. We do not collect user information for advertising, analytics, AI training, or payments.",
    "1. 개인정보처리자": "1. Data controller",
    "운영자": "Operator",
    "개인정보 문의": "Privacy contact",
    "서비스 문의": "Service contact",
    "고객지원 이메일": "Support email",
    "2. 처리하는 정보와 이용 목적":
      "2. Information we process and why",
    "구분": "Category",
    "처리 정보": "Information",
    "목적": "Purpose",
    "계정": "Account",
    "Google 계정 식별자, 이메일, 이름·프로필 이미지 등 Google 인증 응답의 기본 프로필 정보, Molip 사용자 식별자, 로그인 제공자, 시간대, 선택한 언어, 동의한 법적 문서 버전과 시각. Google 계정 인증은 가입과 로그인에 필수이며, Molip은 비밀번호를 수집하거나 저장하지 않습니다.":
      "Google account ID, email address, name, profile image, and other basic profile information in Google’s authentication response; Molip user ID; sign-in provider; time zone; selected language; and the versions and acceptance time of legal documents. Google account authentication is required for registration and sign-in. Molip does not collect or store passwords.",
    "가입, 인증, 계정 설정과 기기 간 동기화":
      "Registration, authentication, account settings, and cross-device sync",
    "할 일": "Tasks",
    "프로젝트, 제목, 메모, 우선순위, 일정, 시작·종료 시각, 소요 시간, 반복·알림 설정, 완료·삭제 시각. 현재 웹 버전은 알림 설정만 저장하며 알림을 발송하지 않습니다.":
      "Projects, titles, notes, priorities, schedules, start and end times, durations, recurrence and reminder settings, and completion and deletion times. The current web version stores reminder settings but does not send reminders.",
    "할 일의 저장, 표시, 알림 설정과 동기화":
      "Storing, displaying, and syncing tasks and reminder settings",
    "집중 기록": "Focus records",
    "타이머 상태, 시작·일시정지·재개·종료 시각, 집중 구간과 누적 시간":
      "Timer status, start, pause, resume, and stop times, focus segments, and accumulated time",
    "타이머 동기화와 집중 기록 제공":
      "Syncing timers and providing focus history",
    "기술 정보": "Technical information",
    "인증 세션, 중복 요청 방지 키, 요청 ID, 일방향 요청 지문(해시), 최대 24시간 보관하는 응답 캐시, IP 주소, 브라우저·기기 정보, 접속·오류·보안 기록. 프로젝트나 할 일을 삭제하면 프로젝트 이름·색상 또는 할 일 내용은 즉시 제거되고, 중복 처리 방지를 위한 요청 ID·일방향 요청 지문(해시)·내용 없는 재실행 표식만 삭제 후 최대 24시간 남을 수 있습니다.":
      "Authentication session; idempotency key; request ID; one-way request fingerprint (hash); response cache retained for up to 24 hours; IP address; browser and device information; and access, error, and security logs. When a project or task is deleted, the project name and color or task content is removed immediately. Only the request ID, one-way request fingerprint (hash), and content-free replay marker may remain for up to 24 hours after deletion to prevent duplicate processing.",
    "로그인 유지, 중복 처리 방지, 보안과 장애 대응":
      "Maintaining sign-in, preventing duplicate processing, security, and incident response",
    "할 일과 메모는 자유 입력란입니다. 건강·금융·신분증 번호 등 불필요한 민감정보는 입력하지 마세요.":
      "Tasks and notes are free-text fields. Do not enter unnecessary sensitive information such as health, financial, or government ID details.",
    "운영자는 이미 저장된 정보로 가입 수, 활성 이용자 수, 집중 세션 수처럼 개인을 식별할 수 없는 집계 수치만 산출해 서비스 운영에 참고하며, 이를 위해 정보를 추가로 수집하거나 개인별 이용 행태를 분석하지 않습니다.":
      "The operator uses information already stored only to compute aggregate figures that cannot identify a person, such as sign-ups, active users, and focus sessions, to guide service operations. No information is collected additionally for this, and individual usage behavior is not analyzed.",
    "3. 처리 근거와 수집 방법": "3. Legal basis and collection",
    "계정·할 일·집중 정보는 이용자가 가입하거나 기능을 사용할 때 직접 입력 또는 생성됩니다.":
      "Account, task, and focus information is entered or generated when you register or use the features.",
    "핵심 정보는 서비스 계약의 체결·이행을 위해, 보안 기록은 안전한 운영과 정당한 이익을 위해 필요한 범위에서 처리합니다.":
      "Core information is processed as needed to enter into and perform the service contract; security records are processed as needed for safe operation and legitimate interests.",
    "별도 동의가 법적으로 필요한 선택 기능은 목적과 항목을 먼저 알리고 동의를 받습니다.":
      "Where an optional feature legally requires separate consent, we explain its purpose and data first and ask for consent.",
    "4. 보유 및 파기 기간": "4. Retention and deletion",
    "보유 기간": "Retention period",
    "계정과 서비스 데이터": "Account and service data",
    "계정 유지 기간. 설정에서 계정을 삭제하면 운영 데이터베이스의 계정·프로젝트·할 일·집중 기록을 즉시 삭제합니다.":
      "For the life of the account. Deleting the account in Settings immediately removes the account, projects, tasks, and focus records from the live database.",
    "삭제한 할 일의 내용과 연결된 집중 기록":
      "Deleted task content and linked focus records",
    "일반 화면에서 제거하는 즉시 삭제":
      "Deleted as soon as the task is removed from ordinary screens",
    "최소 삭제 처리 식별자": "Minimal deletion-processing identifier",
    "삭제일로부터 최대 30일": "Up to 30 days from deletion",
    "중복 요청 방지 기록": "Idempotency records",
    "24시간 동안 유효하며 만료 후 시간별 정리 작업의 제한된 배치에서 삭제":
      "Valid for 24 hours and deleted in a bounded hourly cleanup batch after expiry",
    "Molip OAuth 브로커 기록": "Molip OAuth broker records",
    "인증 요청은 최대 10분, 접근 토큰은 최대 1시간, 갱신 토큰과 승인 기록은 최대 30일. 인증 코드와 접근 토큰은 사용·만료·철회 시 사용할 수 없게 하고, 사용 완료된 갱신 토큰 해시는 재사용 탐지를 위해 토큰 패밀리 만료까지 최대 30일 보관한 뒤 시간별 제한 배치에서 삭제":
      "Authorization requests last up to 10 minutes, access tokens up to one hour, and refresh tokens and grant records up to 30 days. Authorization codes and access tokens become unusable on use, expiry, or revocation. Consumed refresh-token hashes remain until token-family expiry, for up to 30 days, to detect replay and are then removed in bounded hourly cleanup batches.",
    "브라우저의 저장 전 복구본": "Unsaved browser recovery copies",
    "마지막 사용자 변경 후 30일 동안만 복구에 사용하며, 저장·직접 폐기 시 또는 만료 후 앱을 다음에 실행할 때 삭제":
      "Used for recovery for 30 days after the last user edit; deleted when saved or discarded, or the next time the app runs after expiry",
    "인프라 접속·오류·보안 기록":
      "Infrastructure access, error, and security logs",
    "데이터베이스 백업 사본": "Database backup copies",
    "법령상 보존 의무나 분쟁·보안 조사를 위한 보존이 필요한 경우 해당 정보만 다른 데이터와 분리해 필요한 기간 동안 보관한 뒤 삭제합니다. 활성 계정의 할 일은 이용자의 의사 없이 일괄 삭제하지 않습니다.":
      "If retention is required by law or for a dispute or security investigation, only the necessary information is isolated, kept for the required period, and then deleted. We do not bulk-delete tasks from active accounts without the user’s direction.",
    "5. 처리위탁과 국외 이전": "5. Processors and international transfers",
    "사업자": "Provider",
    "역할과 처리 정보": "Role and information processed",
    "인증, 데이터베이스와 API 운영: 계정, 서비스 데이터와 기술 정보":
      "Authentication, database, and API operations: account, service, and technical information",
    "웹 애플리케이션 호스팅, CDN 전송과 Molip API 역방향 프록시: IP 주소, HTTP 요청 정보, 브라우저·기기 정보, 구조화된 Action 요청·응답, Molip OAuth 인증 코드·접근 토큰·갱신 토큰, 접속·오류·보안 기록":
      "Web application hosting, CDN delivery, and Molip API reverse proxying: IP address, HTTP request data, browser and device information, structured Action requests and responses, Molip OAuth authorization codes, access and refresh tokens, and access, error, and security logs",
    "필수 Google 로그인: Google이 승인 화면에 표시한 계정 정보와 인증 응답":
      "Required Google sign-in: account information shown on Google’s consent screen and authentication response",
    "선택적 ChatGPT·GPT Action OAuth 클라이언트: ChatGPT 사용자 입력, 구조화된 Action 요청·응답, Molip OAuth 인증 코드·접근 토큰·갱신 토큰":
      "Optional ChatGPT and GPT Action OAuth client: ChatGPT user inputs; structured Action requests and responses; and Molip OAuth authorization codes, access tokens, and refresh tokens",
    "6. 제공, 광고와 AI": "6. Sharing, advertising, and AI",
    "7. 브라우저 저장 정보와 이용자 기기":
      "7. Browser storage and your device",
    "브라우저에는 로그인 유지를 위한 인증 세션, 선택 언어와 저장 전 할 일 복구본이 저장될 수 있습니다. 사이트 데이터를 삭제하면 로그아웃되거나 저장 전 변경을 복구하지 못할 수 있습니다. 현재 광고·분석 쿠키는 사용하지 않습니다.":
      "Your browser may store an authentication session to keep you signed in, your selected language, and an unsaved task recovery copy. Clearing site data may sign you out or prevent recovery of unsaved changes. We currently use no advertising or analytics cookies.",
    "8. 이용자의 권리": "8. Your rights",
    "이용자는 설정과 할 일 화면에서 정보의 열람·정정·삭제, 언어·시간대 변경, 로그아웃을 할 수 있습니다. 설정의 GPT 연결 해제 기능으로 Molip 측 Action 승인을 철회할 수 있고, 계정 삭제 기능을 통해 탈퇴와 동의 철회를 요청할 수 있습니다. 그 밖의 열람·처리정지·이의 제기 요청은 개인정보 이메일로 접수할 수 있습니다. 현지 법률이 더 넓은 권리를 보장하면 그 권리가 우선합니다.":
      "You can view, correct, or delete information, change your language and time zone, and sign out in Settings and the task screens. Disconnect GPT in Settings revokes Molip-side Action grants, while Delete account lets you close the account and withdraw consent. Send other access, restriction, or objection requests to the privacy email. Broader rights under your local law take priority.",
    "9. 파기와 안전성 확보": "9. Deletion and security",
    "10. 아동의 개인정보": "10. Children’s privacy",
    "몰입은 만 14세 미만의 가입을 허용하지 않습니다. 만 14세 미만 이용자의 정보가 확인되면 계정을 중지하고 필요한 확인 후 삭제합니다. 거주 국가가 더 높은 최소 연령을 정하면 그 기준이 적용됩니다.":
      "Molip does not permit registration by children under 14. If we learn that an account belongs to a child under 14, we will suspend it and delete the information after any necessary verification. A higher minimum age required in the user’s country applies.",
    "11. 문의와 권리 구제": "11. Contact and complaints",
    "로 권리 요청이나 불만을 보낼 수 있습니다. 운영자는 본인 확인에 필요한 최소 정보만 요청하고 적용 법률의 기한 안에 답변합니다. 이용자는 거주 지역의 개인정보 감독기관에도 도움을 요청할 수 있습니다.":
      " can be used to submit rights requests or complaints. The operator will request only the minimum information needed to verify identity and respond within the period required by applicable law. You may also contact the data protection authority where you live.",
    "12. 방침의 변경과 언어": "12. Changes and languages",
    "방침을 바꾸면 시행 전에 서비스에서 알립니다. 권리에 중대한 영향을 주는 변경은 충분한 기간을 두고 안내합니다. 한국어·영어·일본어·중국어 간 의미를 일치시키며, 번역 차이가 있더라도 이용자 거주지의 강행 법률상 권리는 제한되지 않습니다. 중국어 제공만으로 중국 본토를 별도 출시 지역으로 의미하지 않습니다.":
      "We announce policy changes in the service before they take effect and give adequate notice of changes that materially affect rights. We keep the Korean, English, Japanese, and Chinese versions aligned. Translation differences do not limit mandatory rights under the law where you live. Providing a Chinese version alone does not represent a separate launch in mainland China.",
    "다른 법적 문서": "Other legal document",
    "함께 확인해 주세요": "Please also read",
    "이용약관 보기": "View Terms",
    "서비스 이용약관": "Terms of Service",
    "이 약관은 무료 할 일·집중 서비스 몰입의 이용 조건과 운영자와 이용자의 권리·책임을 정합니다.":
      "These Terms set the conditions for using the free Molip task and focus service and the rights and responsibilities of the operator and users.",
    "1. 운영자와 적용 범위": "1. Operator and scope",
    "2. 제공하는 서비스": "2. Service",
    "Google 계정을 통한 필수 로그인과 인증":
      "Required sign-in and authentication with a Google Account",
    "프로젝트, 할 일, 일정, 반복과 알림 설정의 관리·동기화. 현재 웹 버전은 알림을 발송하지 않습니다.":
      "Managing and syncing projects, tasks, schedules, recurrence, and reminder settings. The current web version does not send reminders.",
    "집중 타이머와 일간·주간·월간 집중 기록":
      "Focus timer and daily, weekly, and monthly focus records",
    "3. 가입과 계정": "3. Registration and accounts",
    "이용자는 만 14세 이상이며 거주지 법률상 서비스를 이용할 수 있어야 합니다.":
      "You must be at least 14 and legally able to use the service where you live.",
    "정확한 계정 정보를 사용하고 로그인 수단을 안전하게 관리해야 합니다.":
      "You must use accurate account information and keep your sign-in method secure.",
    "계정의 무단 사용을 발견하면 고객지원 이메일로 알려야 합니다.":
      "Notify the support email if you discover unauthorized use of your account.",
    "4. 이용자 데이터와 권리": "4. User data and rights",
    "프로젝트명, 할 일과 메모 등 이용자가 입력한 내용의 권리는 이용자에게 유지됩니다. 이용자는 몰입에 해당 내용을 저장·동기화·표시하고 알림 설정을 저장하며 장애와 보안 문제를 처리하는 데 필요한 범위의 권한만 부여합니다. 몰입은 이를 광고나 AI 학습에 사용하지 않습니다.":
      "You retain your rights in project names, tasks, notes, and other content you enter. You grant Molip only the permission needed to store, sync, and display that content, store reminder settings, and handle incidents and security issues. Molip does not use it for advertising or AI training.",
    "5. 금지 행위": "5. Prohibited conduct",
    "타인의 계정이나 개인정보를 무단으로 이용하는 행위":
      "Using another person’s account or personal data without permission",
    "서비스에 과도한 부하를 주거나 보안·접근통제를 우회하는 행위":
      "Overloading the service or bypassing security or access controls",
    "불법 또는 타인의 권리를 침해하는 내용을 저장하는 행위":
      "Storing illegal content or content that infringes another person’s rights",
    "악성 코드, 자동화된 공격 또는 서비스 운영을 방해하는 행위":
      "Using malware or automated attacks or otherwise disrupting service operations",
    "6. 변경, 점검과 중단": "6. Changes, maintenance, and interruption",
    "운영자는 보안, 안정성, 법령 준수 또는 기능 개선을 위해 서비스를 변경하거나 잠시 중단할 수 있습니다. 중요한 영향이 있으면 가능한 범위에서 이유와 일정을 미리 알리고, 긴급한 장애·보안 사고는 복구 후 지체 없이 알립니다.":
      "The operator may change or temporarily suspend the service for security, reliability, legal compliance, or product improvements. Where an impact is material, we will provide the reason and schedule in advance when practicable; urgent outages or security incidents will be disclosed promptly after recovery.",
    "7. 타이머와 알림 설정의 한계":
      "7. Timer and reminder-setting limitations",
    "현재 웹 버전은 알림 설정을 저장하지만 알림을 발송하지 않습니다. 타이머와 향후 제공될 수 있는 알림은 네트워크, 브라우저의 백그라운드 제한, 기기 설정과 외부 서비스 상태에 따라 늦거나 누락될 수 있습니다. 생명·안전, 의료, 법적 기한처럼 실패 시 중대한 피해가 생기는 용도의 유일한 수단으로 사용해서는 안 됩니다.":
      "The current web version stores reminder settings but does not send reminders. Timers and any reminders offered in the future may be delayed or missed because of network conditions, browser background limits, device settings, or third-party service status. Do not use them as the sole mechanism for life, safety, medical, legal-deadline, or other uses where failure could cause serious harm.",
    "8. 이용 종료와 계정 삭제": "8. Ending use and deleting an account",
    "중대한 약관 위반이나 보안 위험이 있으면 이용을 제한할 수 있습니다. 가능한 경우 사유와 이의 제기 방법을 알리며, 긴급 위험은 먼저 제한한 뒤 안내할 수 있습니다.":
      "We may restrict use for a material violation or security risk. Where possible, we explain the reason and how to appeal; an urgent risk may be restricted before notice.",
    "9. 책임과 법정 권리": "9. Liability and statutory rights",
    "운영자와 이용자는 자신의 귀책 사유로 생긴 직접 손해에 대해 적용 법률이 정한 범위에서 책임을 집니다. 이 약관은 운영자의 고의·중대한 과실에 대한 책임, 생명·신체 손해 또는 법률상 배제할 수 없는 소비자 권리를 제한하지 않습니다.":
      "The operator and user are responsible for direct loss caused by their own fault to the extent provided by applicable law. These Terms do not limit liability for the operator’s intentional misconduct or gross negligence, death or personal injury, or consumer rights that cannot legally be excluded.",
    "10. 약관 변경": "10. Changes to these Terms",
    "일반적인 변경은 시행 7일 전, 이용자에게 불리하거나 중요한 변경은 시행 30일 전에 적용일과 이유를 알립니다. 법률상 별도 동의가 필요한 변경은 동의를 받습니다. 시행 전에 계정을 삭제해 이용을 종료할 수 있습니다.":
      "We announce ordinary changes and their reasons at least 7 days before they take effect, and adverse or material changes at least 30 days before. We ask for consent where the law requires it. You may end use by deleting your account before the change takes effect.",
    "11. 문의, 준거법과 분쟁 해결":
      "11. Contact, governing law, and disputes",
    "로 문의할 수 있습니다. 이 약관에는 대한민국 법률을 적용하고 분쟁은 민사소송법상 관할 법원에서 해결합니다. 다만 이용자 거주지의 소비자보호·개인정보보호 강행 법률이 더 유리한 권리를 보장하면 그 권리가 우선합니다.":
      " is the contact for service questions. These Terms are governed by the laws of the Republic of Korea, and disputes are resolved in a court with jurisdiction under Korean civil procedure law. Mandatory consumer or privacy law where you live prevails if it gives you more favorable rights.",
    "12. 언어": "12. Languages",
    "네 언어 문서는 같은 의미로 관리합니다. 해석 차이가 있으면 한국어본을 참고하되, 그로 인해 적용 법률상 이용자의 권리가 제한되지는 않습니다. 중국어 문서 제공은 중국 본토에서의 별도 출시를 의미하지 않습니다.":
      "We maintain the four language versions with the same meaning. The Korean version may be consulted if interpretations differ, but this does not limit rights under applicable law. Providing Chinese documents does not represent a separate launch in mainland China.",
    "개인정보 처리방침 보기": "View Privacy Policy",
    "고객지원 · 몰입": "Support · Molip",
    "고객지원": "Support",
    "1. 연락 방법": "1. Contact",
    "2. 지원 범위": "2. Support scope",
    "몰입 웹 서비스의 가입, 계정, 할 일과 집중 기능":
      "Registration, accounts, tasks, and focus features in the Molip web service",
    "개인정보 권리 요청, 개인정보 처리방침과 이용약관 문의":
      "Privacy-rights requests and questions about the Privacy Policy or Terms",
    "접근성 문제, 보안 우려와 서비스 오류 제보":
      "Accessibility issues, security concerns, and service bug reports",
    "3. 안전하게 문의하기": "3. Contact us safely",
    "제품 이름, 사용 환경, 발생 시각, 문제를 재현하는 단계와 민감정보를 제거한 화면 설명을 보내 주세요. 비밀번호, 일회용 인증 코드, API 키, 결제 정보, 신분증 번호 또는 전체 ChatGPT 대화 내용을 보내지 마세요. 문의는 확인 후 가능한 범위에서 답변합니다.":
      "Send the product name, environment, time of occurrence, steps to reproduce, and a screen description with sensitive information removed. Do not send passwords, one-time authentication codes, API keys, payment information, government ID numbers, or full ChatGPT conversations. We review inquiries and respond where reasonably possible.",
    "몰입 웹 서비스, Molip Roadmap Codex 플러그인과 GPT Store Action의 지원 방법을 안내합니다.":
      "Learn how to get support for the Molip web service, the Molip Roadmap Codex plugin, and the GPT Store Action.",
    "GPT Store Action 저장": "GPT Store Action save",
    "저장 요청 ID, 프로젝트 이름·색상, 로드맵 단계의 제목·설명·시작일·목표일, 할 일의 제목·메모·예상 소요시간·우선순위·예정일. 이 정보는 이용자가 저장을 명시적으로 확인하고 Molip OAuth로 계정 연결을 승인한 요청에 한해 ChatGPT에서 Molip으로 전송됩니다.":
      "Save request ID; project name and color; roadmap stage title, description, start date, and target date; and task title, notes, estimated duration, priority, and scheduled date. This information is sent from ChatGPT to Molip only for a request where the user explicitly confirms the save and authorizes account connection through Molip OAuth.",
    "확인한 로드맵을 인증된 Molip 계정에 저장하고 중복 저장 방지":
      "Saving the confirmed roadmap to the authenticated Molip account and preventing duplicate saves",
    "GPT Store Action 저장 정보는 이용자가 ChatGPT에서 저장 내용을 확인하고 Molip OAuth 연결과 저장을 승인할 때 ChatGPT로부터 수집됩니다.":
      "GPT Store Action save information is collected from ChatGPT when the user reviews what will be saved and authorizes the Molip OAuth connection and save.",
    "Molip 웹앱에 이미 저장된 계정·프로젝트·할 일·로드맵·집중 데이터는 이용자의 별도 요청 없이 GPT 또는 다른 AI 모델로 전송되지 않습니다. Molip은 웹앱 데이터나 GPT Store Action으로 받은 정보를 광고, 이용 행태 분석 또는 AI 학습에 사용하지 않습니다. GPT Store Action을 통한 저장은 아래 6-2항에 따라 이용자가 요청하고 승인한 경우에만 처리합니다. 법률상 의무가 있거나 이용자가 별도로 요청·동의한 경우를 제외하고 다른 제3자에게 제공하지 않습니다.":
      "Account, project, task, roadmap, and focus data already stored in the Molip web app is not sent to GPT or another AI model without a separate user request. Molip does not use web-app data or information received through the GPT Store Action for advertising, behavioral analytics, or AI training. Saving through the GPT Store Action is processed only when requested and authorized by the user as described in section 6-2 below. We do not disclose data to other third parties unless required by law or separately requested or consented to by the user.",
    "6-1. Molip Roadmap Codex 플러그인":
      "6-1. Molip Roadmap Codex plugin",
    "이 6-1항은 Codex 안에서 동작하는 Molip Roadmap skills-only 플러그인에만 적용됩니다. 이 플러그인은 아래 6-2항의 GPT Store Action과 별개이며, MCP 서버·Molip API·OAuth 또는 그 밖의 외부 처리 서버에 연결하지 않습니다.":
      "This section 6-1 applies only to the Molip Roadmap skills-only plugin that runs in Codex. This plugin is separate from the GPT Store Action in section 6-2 below and does not connect to an MCP server, the Molip API, OAuth, or any other external processing server.",
    "Codex 플러그인 조항 시행일":
      "Effective date for the Codex plugin terms",
    "Molip은 이용자가 Codex의 skills-only 플러그인에 제공하는 프롬프트·자료 또는 생성된 로드맵과 할 일 목록을 수신하지 않습니다.":
      "Molip does not receive the prompts or resources users provide to the skills-only plugin in Codex, or the roadmaps and Todo lists it generates.",
    "Codex 안에서 이용자가 명시적으로 제공한 내용은 요청한 로드맵과 할 일 목록을 만드는 목적으로만 사용됩니다.":
      "Within Codex, content the user explicitly provides is used only to create the requested roadmap and Todo list.",
    "Molip은 이 Codex 플러그인의 입력과 출력을 수신하지 않으므로 이를 제3자에게 제공하거나 보관하지 않습니다.":
      "Because Molip does not receive inputs or outputs from this Codex plugin, Molip does not disclose or retain them.",
    "Codex에서의 처리와 보유에는 OpenAI의 적용되는 약관, 개인정보 처리방침, 이용자 설정과 데이터 제어가 적용됩니다. 이용자는 공유할 내용을 선택하고 플러그인 사용을 중단하거나 제거할 수 있습니다.":
      "Processing and retention in Codex are governed by OpenAI's applicable terms, privacy policy, user settings, and data controls. Users choose what to share and may stop using or remove the plugin.",
    "Codex 플러그인 개인정보 문의는 고객지원 이메일로 접수합니다. 비밀번호, 인증 코드, API 키나 불필요한 민감정보를 보내지 마세요.":
      "Send privacy questions about the Codex plugin to the support email. Do not send passwords, authentication codes, API keys, or unnecessary sensitive information.",
    "6-2. Molip Roadmap GPT Store Action":
      "6-2. Molip Roadmap GPT Store Action",
    "GPT Store에서 제공하는 별도의 Molip Roadmap GPT는 이용자가 생성된 계획을 확인하고 저장을 명시적으로 승인하며 Molip OAuth로 본인 계정 연결을 허용한 경우에만 확인 후 저장 Action을 호출합니다.":
      "The separate Molip Roadmap GPT offered in the GPT Store calls the reviewed-save Action only after the user reviews the generated plan, explicitly authorizes the save, and permits connection to their account through Molip OAuth.",
    "ChatGPT는 Action을 호출할 때 저장 요청 ID와 프로젝트, 로드맵 단계, 할 일 필드 중 저장에 필요한 값만 Molip으로 보냅니다. Molip은 이를 OAuth로 확인된 이용자의 Molip 계정에 저장합니다.":
      "When ChatGPT calls the Action, it sends Molip only the save request ID and the project, roadmap-stage, and task field values needed for the save. Molip stores them in the user's Molip account verified through OAuth.",
    "OpenAI OpCo, LLC는 ChatGPT 및 GPT Action OAuth 클라이언트로서 이용자가 ChatGPT에 입력한 내용, Molip으로 보내는 구조화된 Action 요청과 Molip의 최소 응답, OpenAI의 GPT Action OAuth 콜백으로 전달되는 Molip 인증 코드 및 토큰 교환으로 받은 접근·갱신 토큰을 처리합니다.":
      "OpenAI OpCo, LLC, as ChatGPT and the GPT Action OAuth client, processes content the user enters in ChatGPT, the structured Action request sent to Molip and Molip's minimal response, the Molip authorization code delivered to OpenAI's GPT Action OAuth callback, and the access and refresh tokens received from the token exchange.",
    "Molip Action API는 저장 처리 시 계정 확인용 Molip OAuth 접근 토큰과 구조화된 Action 요청 본문을 받습니다. Molip의 OAuth 인증 서버는 인증 코드와 접근·갱신 토큰 교환을 처리하지만, Action API 자체는 인증 코드나 갱신 토큰을 받지 않습니다. Google 비밀번호·Google 접근 토큰·Google 인증 코드 등 Google 자격 증명과 Action 요청 본문 밖의 ChatGPT 대화 또는 전체 대화 기록도 Molip Action API로 전송되지 않습니다.":
      "When processing a save, the Molip Action API receives the Molip OAuth access token used to identify the account and the structured Action request body. Molip's OAuth authorization server handles the authorization-code and access/refresh-token exchange, but the Action API itself does not receive the authorization code or refresh token. The Molip Action API does not receive Google credentials such as a Google password, Google access token, or Google authorization code, or ChatGPT messages outside the Action request body or the full conversation history.",
    "이용자는 Molip에서 저장된 프로젝트와 할 일을 삭제하거나 계정을 삭제할 수 있습니다. Action으로 저장된 내용에는 이 방침의 계정·서비스 데이터 보유 및 삭제 기준이 동일하게 적용됩니다.":
      "Users may delete saved projects and tasks in Molip or delete their account. The account and service-data retention and deletion rules in this Policy apply equally to content saved by the Action.",
    "이용자는 Molip 설정의 GPT 연결 해제로 Molip 측 모든 Action 승인을 철회하고 활성 접근·갱신 토큰 해시와 아직 교환되지 않은 본인 승인 코드를 삭제할 수 있습니다. ChatGPT의 연결 관리에서도 Molip 연결을 해제하여 OpenAI 측 이후 Action 호출과 토큰 사용을 중단할 수 있습니다. OpenAI가 보유하는 사용자 입력·Action 요청·응답·OAuth 토큰의 삭제 시점은 OpenAI의 적용되는 설정과 보유 기준을 따릅니다. Molip은 인증 코드와 토큰 원문을 저장하지 않고 SHA-256 해시만 저장하며, 승인 기록에는 사용자·클라이언트·권한·시각 등 최소 정보만 남깁니다. 인증 코드는 1회 사용 즉시, 접근 토큰은 1시간 만료 또는 철회 시 사용할 수 없게 되고, 활성 갱신 토큰과 승인은 최대 30일 뒤 만료됩니다. 사용 완료된 갱신 토큰 해시는 탈취 토큰 재사용을 탐지하기 위해 해당 토큰 패밀리 만료 시점까지 최대 30일 보관하며, 보유기간이 끝난 기록은 시간별 제한 배치에서 삭제합니다. 법적 의무·보안 대응에 필요한 기록만 예외적으로 분리 보관될 수 있습니다.":
      "In Molip Settings, users can disconnect GPT to revoke all Molip-side Action grants and delete active access- and refresh-token hashes and their own unexchanged authorization codes. Users can also disconnect Molip in ChatGPT's connection management to stop subsequent OpenAI-side Action calls and token use. Deletion timing for user inputs, Action requests and responses, and OAuth tokens held by OpenAI follows OpenAI's applicable settings and retention rules. Molip never stores raw authorization codes or tokens; it stores only SHA-256 hashes, while grant records contain only minimal user, client, scope, and timing information. Authorization codes become unusable after one use, access tokens at their one-hour expiry or revocation, and active refresh tokens and grants no later than 30 days. Hashes of consumed refresh tokens remain for up to 30 days, until that token family expires, solely to detect stolen-token replay; records are deleted in bounded hourly batches after retention ends. Records required for legal obligations or security response may be retained separately.",
    "입니다. 이 약관은 Molip 웹 서비스, 공개된 Molip Roadmap Codex 플러그인과 Molip Roadmap GPT Store Action에 적용됩니다.":
      ". These Terms apply to the Molip web service, the published Molip Roadmap Codex plugin, and the Molip Roadmap GPT Store Action.",
    "현재 Molip 웹앱과 Molip의 GPT Store Action은 Molip 이용료가 없고 결제 기능을 제공하지 않습니다. 다만 ChatGPT 이용 자격·구독료, 인터넷 접속료 등 제3자 비용은 각 제공자의 조건에 따릅니다. 유료 기능을 도입하는 경우 가격과 조건에 동의받기 전에는 Molip이 비용을 청구하지 않습니다.":
      "The Molip web app and Molip's GPT Store Action currently charge no Molip fee and provide no payment feature. Separate third-party costs, such as ChatGPT eligibility or subscription fees and internet access charges, follow each provider's terms. If Molip introduces paid features, Molip will not charge the user before the user agrees to the price and conditions.",
    "2-1. Molip Roadmap Codex 플러그인":
      "2-1. Molip Roadmap Codex plugin",
    "Molip Roadmap Codex 플러그인은 Codex에서 이용자의 입력을 바탕으로 계획 초안을 만드는 skills-only 보조 도구입니다. 이 플러그인은 Molip 계정에 할 일을 저장하거나, 알림·캘린더 일정을 만들거나, 외부 계정에 접근하지 않습니다. 생성된 계획은 의료·법률·금융 등 전문 자문이 아니며 이용자가 정확성과 적합성을 검토한 뒤 사용해야 합니다. 플러그인 사용에는 OpenAI의 적용되는 약관과 정책도 함께 적용됩니다.":
      "The Molip Roadmap Codex plugin is a skills-only planning aid that creates draft plans from user input in Codex. It does not save tasks to a Molip account, create reminders or calendar events, or access external accounts. Generated plans are not professional medical, legal, financial, or other advice and must be reviewed by the user for accuracy and suitability. OpenAI's applicable terms and policies also govern use of the plugin.",
    "2-2. Molip Roadmap GPT Store Action":
      "2-2. Molip Roadmap GPT Store Action",
    "Molip Roadmap GPT Store Action은 이용자가 ChatGPT에서 생성된 계획을 검토하고 Molip 저장을 명시적으로 확인한 뒤 Molip OAuth로 본인 계정 연결을 승인한 경우에만 해당 계획을 인증된 Molip 계정에 저장합니다. Action이 저장 성공을 알리기 전에는 저장된 것으로 보아서는 안 됩니다. Action은 알림이나 캘린더 일정을 만들지 않습니다. 이용자는 Molip 설정에서 GPT 연결을 해제해 Molip 측 저장 권한과 활성 토큰을 철회할 수 있습니다. 생성된 계획의 정확성과 적합성은 이용자가 검토해야 하며, ChatGPT 사용에는 OpenAI의 약관과 정책이, Molip 저장에는 이 약관과 개인정보 처리방침이 적용됩니다.":
      "The Molip Roadmap GPT Store Action saves a plan to the authenticated Molip account only after the user reviews the plan generated in ChatGPT, explicitly confirms saving it to Molip, and authorizes connection to their account through Molip OAuth. The plan should not be treated as saved until the Action reports a successful save. The Action does not create reminders or calendar events. Users can disconnect GPT in Molip Settings to revoke Molip-side save permission and active tokens. The user must review the generated plan for accuracy and suitability. OpenAI's terms and policies apply to use of ChatGPT, while these Terms and the Privacy Policy apply to storage in Molip.",
    "Molip 웹 서비스, Molip Roadmap Codex 플러그인과 GPT Store Action에 관한 도움, 오류 제보, 개인정보와 약관 문의를 접수합니다.":
      "We accept requests for help, bug reports, and privacy or terms questions about the Molip web service, the Molip Roadmap Codex plugin, and the GPT Store Action.",
    "Molip Roadmap Codex 플러그인의 설치, 사용 방법과 결과 오류":
      "Installation, usage, and result errors for the Molip Roadmap Codex plugin",
    "Molip Roadmap GPT Store Action의 OAuth 연결, 확인 후 저장과 결과 오류":
      "OAuth connection, reviewed saving, and result errors for the Molip Roadmap GPT Store Action",
    "본문으로 건너뛰기": "Skip to main content",
  },
  ja: {
    "6-3. ChatGPT MCP 연결": "6-3. ChatGPT MCP連携",
    "ChatGPT MCP 연결은 위 GPT Action과 같은 저장 항목, OAuth 인증, 보유 기간과 철회 기준을 사용합니다. 미리보기는 저장하지 않으며, 확인한 로드맵만 새 프로젝트로 저장합니다. 기존 프로젝트 조회·수정·삭제 권한은 제공하지 않습니다. Molip 설정의 GPT 연결 해제는 MCP 승인과 토큰도 함께 철회합니다.": "ChatGPT MCP連携には、上記のGPT Actionと同じ保存項目、OAuth認証、保有期間、取り消し基準が適用されます。プレビューは保存せず、承認されたロードマップのみ新規プロジェクトとして保存します。既存プロジェクトの閲覧・変更・削除権限は提供しません。Molip設定のGPT連携解除はMCPの承認とトークンも取り消します。",
    "개인정보 처리방침 · 몰입": "プライバシーポリシー · Molip",
    "몰입이 처리하는 개인정보, 보유 기간과 이용자의 권리를 안내합니다.":
      "Molipが取り扱う個人情報、保存期間、利用者の権利をご案内します。",
    "서비스 이용약관 · 몰입": "利用規約 · Molip",
    "몰입 무료 서비스의 이용 조건과 운영 원칙을 안내합니다.":
      "無料のMolipサービスの利用条件と運営方針をご案内します。",
    "몰입 홈으로 이동": "Molipホームへ移動",
    "몰입": "Molip",
    "법적 문서": "法的文書",
    "개인정보 처리방침": "プライバシーポリシー",
    "이용약관": "利用規約",
    "언어": "言語",
    "문서 언어 선택": "文書の言語を選択",
    "해야 할 일은 선명하게. 집중은 조용하게.":
      "やることは明確に。集中は静かに。",
    "최종 수정일": "最終更新日",
    "시행일": "施行日",
    "공식 서비스": "公式サービス",
    "운영 국가": "運営国",
    "대한민국": "韓国",
    "사업장 주소": "事業所住所",
    "현재 별도 사업장 없이 개인이 운영하는 무료 서비스로 공개 주소를 두지 않습니다. 모든 문의와 권리 요청은 위 이메일로 접수합니다.":
      "本無料サービスは、別個の事業所を置かず個人が運営しているため、公開住所を設けていません。お問い合わせおよび権利行使の請求は、上記メールアドレスで受け付けます。",
    "Supabase Free 플랜의 API·데이터베이스 로그는 현재 최대 1일, Vercel Hobby 플랜에서 운영자가 조회할 수 있는 런타임 로그는 현재 최대 1시간, Sentry 오류 이벤트는 현재 플랜 기준 30일":
      "Supabase FreeプランのAPI・データベースログは現在最長1日、Vercel Hobbyプランで運営者が閲覧できるランタイムログは現在最長1時間、Sentryのエラーイベントは現在のプランの基準で30日間です。",
    "데이터베이스 전체를 매일 암호화해 백업하며, 각 백업 사본은 생성일로부터 7일 뒤 자동 삭제. 삭제된 데이터도 삭제 전에 만든 백업 사본에는 그 사본의 생성일로부터 최대 7일 남을 수 있음":
      "データベース全体を毎日暗号化してバックアップし、各バックアップコピーは作成日から7日後に自動削除されます。削除されたデータも、削除前に作成されたバックアップコピーには、そのコピーの作成日から最長7日間残る場合があります。",
    "서비스 제공을 위해 아래 사업자가 정보를 처리합니다. 이전은 이용자가 로그인하거나 서비스를 이용할 때, 오류가 발생할 때(Sentry), 매일 백업할 때(GitHub) 암호화된 네트워크를 통해 발생합니다.":
      "サービス提供のため、以下の事業者が情報を処理します。移転は、利用者がログインまたはサービスを利用する際、エラーが発生した際（Sentry）、毎日のバックアップの際（GitHub）に、暗号化されたネットワークを通じて行われます。",
    "이전 국가·지역": "移転先の国・地域",
    "보유 기준": "保存基準",
    "일본(도쿄 데이터베이스 리전) 및 Supabase와 하위처리자가 운영하는 지역":
      "日本（東京データベースリージョン）およびSupabaseとその復処理者が運営する地域",
    "계정 유지 기간 또는 이용자의 삭제 요청 시까지. 계약 종료 시 공급자 계약에 따른 삭제 절차 적용":
      "アカウント削除または利用者からの削除請求まで。契約終了時は、提供者との契約に基づく削除手続が適用されます。",
    "미국(주요 처리 시설) 및 요청이 전달되는 Vercel 글로벌 CDN·하위처리자 지역":
      "米国（主要な処理施設）およびリクエストが経由するVercelのグローバルCDN・復処理者の所在地域",
    "현재 Hobby 플랜에서 운영자가 조회할 수 있는 런타임 로그는 최대 1시간. 배포된 정적 파일은 배포 유지 기간, 그 밖의 정보는 Vercel의 계약·개인정보 처리 기준과 법적 의무에 필요한 기간":
      "現在のHobbyプランで運営者が閲覧できるランタイムログは最長1時間です。デプロイ済み静的ファイルはデプロイの存続期間、その他の情報はVercelの契約・プライバシー基準および法的義務に必要な期間に従います。",
    "미국 및 Google 데이터센터 운영 지역":
      "米国およびGoogleがデータセンターを運営する地域",
    "Google 계정과 개인정보 처리방침의 데이터 유형별 보유 기준에 따름. Molip 계정에서 받은 로그인 정보는 계정 삭제 시 삭제":
      "Googleアカウントおよびプライバシーポリシーに定めるデータ種類別の保存基準に従います。Molipが受領したログイン情報は、Molipアカウントの削除時に削除します。",
    "미국 및 OpenAI와 하위처리자가 운영하는 지역":
      "米国およびOpenAIとその復処理者が運営する地域",
    "Molip 인증 코드는 일회성 교환에 사용. OpenAI 측 접근·갱신 토큰은 연결 해제·만료·철회 시까지, 사용자 입력과 Action 요청·응답은 ChatGPT 설정과 OpenAI 보유 기준에 따라 처리되며 법적 의무 이행 기간은 예외":
      "Molip認証コードは1回限りの交換に使用されます。OpenAI側のアクセス・リフレッシュトークンは接続解除、期限切れ、または失効まで、利用者入力とActionのリクエスト・レスポンスはChatGPTの設定とOpenAIの保存基準に従って処理され、法的義務に必要な期間は例外となります。",
    "오류 모니터링: 이메일·식별자를 제거한 오류 종류와 메시지, 코드 위치, 요청 ID, 쿼리 문자열을 뺀 화면 경로, 브라우저·기기 정보, 전송 과정에서 확인되는 IP 주소. 오류가 발생한 경우에만 전송":
      "エラー監視：メールアドレス・識別子を除去したエラーの種類とメッセージ、コードの位置、リクエストID、クエリ文字列を除いた画面パス、ブラウザ・端末情報、送信時に確認されるIPアドレス。エラーが発生した場合にのみ送信",
    "미국(Sentry US 리전)": "米国（Sentry USリージョン）",
    "현재 플랜 기준 30일 보관한 뒤 Sentry의 보유 기준에 따라 삭제":
      "現在のプランの基準で30日間保存した後、Sentryの保存基準に従って削除",
    "데이터베이스 백업의 생성·복원 시험·보관: 계정, 서비스 데이터와 기술 정보를 담은 데이터베이스 전체 사본. 백업 작업이 실행되는 동안에만 평문으로 처리하고 암호화해 보관":
      "データベースバックアップの作成・復元テスト・保管：アカウント、サービスデータ、技術情報を含むデータベース全体のコピー。バックアップ処理の実行中のみ平文で処理し、暗号化して保管",
    "미국 및 GitHub와 하위처리자가 운영하는 지역":
      "米国およびGitHubとその復処理者が運営する地域",
    "백업 생성일로부터 7일 뒤 자동 삭제":
      "バックアップ作成日から7日後に自動削除",
    "Vercel·Supabase와 Google 처리는 Molip 웹 서비스 제공에 필수이며, Google 인증을 거부하면 가입하거나 로그인할 수 없습니다. Sentry와 GitHub 처리는 오류 대응과 데이터 복구 등 안정적인 운영에 필요합니다. OpenAI 처리는 이용자가 ChatGPT의 Molip Roadmap GPT와 OAuth Action을 선택해 연결·실행할 때만 발생하며 웹앱 이용에는 필수가 아닙니다. 이용자는 Molip 계정과 저장 내용을 삭제하고 Google 계정 설정에서 Molip 연결을 해제할 수 있습니다. Molip 설정에서 GPT 연결을 해제하면 Molip 측 Action 승인과 토큰이 철회되며, ChatGPT의 연결 관리에서도 Molip 연결을 해제하면 OpenAI 측 이후 Action 호출과 토큰 사용을 중단할 수 있습니다.":
      "Vercel、Supabase、Googleによる処理はMolip Webサービスの提供に必須であり、Google認証を拒否すると登録またはログインできません。SentryとGitHubによる処理は、エラー対応やデータ復旧など安定した運営に必要です。OpenAIによる処理は、利用者がChatGPTのMolip Roadmap GPTとOAuth Actionを選択して接続・実行した場合にのみ行われ、Webアプリの利用には必須ではありません。利用者はMolipアカウントと保存内容を削除し、Googleアカウント設定でMolipとの接続を解除できます。Molipの設定でGPT連携を解除するとMolip側のAction承認とトークンが失効し、ChatGPTの接続管理でも解除するとOpenAI側の以後のAction呼び出しとトークン利用を停止できます。",
    "보유 기간이 끝난 데이터는 복구하기 어려운 방식으로 삭제합니다. 운영 데이터는 사용자별 접근통제, 인증 토큰 검증, 입력 검증, 전송 암호화와 최소 권한으로 보호합니다. 데이터베이스 백업은 암호화한 상태로만 보관하고 복호화 키는 운영자만 오프라인으로 보관하며, 법적 보존 또는 보안 조사 자료는 일반 서비스 데이터와 분리합니다.":
      "保存期間が終了したデータは、復元が困難な方法で削除します。運用データは、利用者ごとのアクセス制御、認証トークンと入力の検証、通信の暗号化、最小権限によって保護します。データベースのバックアップは暗号化した状態でのみ保管し、復号鍵は運営者のみがオフラインで保管します。法的保存またはセキュリティ調査資料は通常のサービスデータから分離します。",
    "서비스 운영자는": "サービス運営者は",
    "이며 공식 서비스 주소는": "で、公式サービスURLは",
    "서비스 이용 전 만 14세 이상임을 확인하고, 적용되는 이용약관에 동의하며 개인정보 처리방침을 확인해야 합니다. 동의한 문서 버전과 시각은 계정에 기록됩니다.":
      "サービス利用前に、14歳以上であることを確認し、適用される利用規約に同意し、プライバシーポリシーを確認する必要があります。同意した文書のバージョンと時刻はアカウントに記録されます。",
    "이용자는 설정에서 언제든 계정을 삭제할 수 있으며, 보안을 위해 최근 로그인이 필요할 수 있습니다. 계정 삭제 시 운영 데이터베이스의 계정과 서비스 데이터는 즉시 삭제됩니다. 삭제 전에 만든 암호화 백업 사본에는 그 사본의 생성일로부터 최대 7일 동안 남아 있다가 자동 삭제됩니다. 개별적으로 삭제한 프로젝트·할 일의 내용과 연결된 집중 기록은 즉시 삭제하며, 내용이 없는 최소 삭제 처리 식별자만 삭제일로부터 최대 30일 보관합니다. 법률상 보존 또는 보안 조사가 필요한 정보만 분리 보관할 수 있습니다.":
      "利用者は設定からいつでもアカウントを削除でき、セキュリティのため直近の再ログインが必要となる場合があります。アカウントとサービスデータは運用データベースから直ちに削除されます。削除前に作成された暗号化バックアップコピーには、そのコピーの作成日から最長7日間残り、その後自動削除されます。個別に削除したプロジェクト・タスクの内容と関連する集中記録は直ちに削除し、内容を含まない最小限の削除処理識別子のみを削除日から最長30日間保存します。法令上の保存またはセキュリティ調査に必要な情報のみ、分離して保存する場合があります。",
    "몰입은 할 일과 집중 기능에 필요한 정보만 처리합니다. 광고, 분석, AI 학습 또는 결제를 위해 이용자 정보를 수집하지 않습니다.":
      "Molipは、タスクと集中機能に必要な情報のみを取り扱います。広告、分析、AI学習、決済のために利用者情報を収集しません。",
    "1. 개인정보처리자": "1. 個人情報取扱事業者",
    "운영자": "運営者",
    "개인정보 문의": "プライバシー窓口",
    "서비스 문의": "サービス窓口",
    "고객지원 이메일": "サポートメール",
    "2. 처리하는 정보와 이용 목적": "2. 取り扱う情報と利用目的",
    "구분": "区分",
    "처리 정보": "情報",
    "목적": "目的",
    "계정": "アカウント",
    "Google 계정 식별자, 이메일, 이름·프로필 이미지 등 Google 인증 응답의 기본 프로필 정보, Molip 사용자 식별자, 로그인 제공자, 시간대, 선택한 언어, 동의한 법적 문서 버전과 시각. Google 계정 인증은 가입과 로그인에 필수이며, Molip은 비밀번호를 수집하거나 저장하지 않습니다.":
      "Google認証応答に含まれるGoogleアカウント識別子、メールアドレス、氏名・プロフィール画像などの基本プロフィール情報、Molip利用者識別子、ログインプロバイダー、タイムゾーン、選択言語、同意した法的文書のバージョンと時刻を取り扱います。Googleアカウント認証は登録とログインに必須です。Molipはパスワードを収集または保存しません。",
    "가입, 인증, 계정 설정과 기기 간 동기화":
      "登録、認証、アカウント設定、端末間同期",
    "할 일": "タスク",
    "프로젝트, 제목, 메모, 우선순위, 일정, 시작·종료 시각, 소요 시간, 반복·알림 설정, 완료·삭제 시각. 현재 웹 버전은 알림 설정만 저장하며 알림을 발송하지 않습니다.":
      "プロジェクト、タイトル、メモ、優先度、予定、開始・終了時刻、所要時間、繰り返し・通知設定、完了・削除時刻。現在のWeb版は通知設定を保存しますが、通知は送信しません。",
    "할 일의 저장, 표시, 알림 설정과 동기화":
      "タスクと通知設定の保存・表示・同期",
    "집중 기록": "集中記録",
    "타이머 상태, 시작·일시정지·재개·종료 시각, 집중 구간과 누적 시간":
      "タイマー状態、開始・一時停止・再開・終了時刻、集中区間、累積時間",
    "타이머 동기화와 집중 기록 제공": "タイマー同期と集中履歴の提供",
    "기술 정보": "技術情報",
    "인증 세션, 중복 요청 방지 키, 요청 ID, 일방향 요청 지문(해시), 최대 24시간 보관하는 응답 캐시, IP 주소, 브라우저·기기 정보, 접속·오류·보안 기록. 프로젝트나 할 일을 삭제하면 프로젝트 이름·색상 또는 할 일 내용은 즉시 제거되고, 중복 처리 방지를 위한 요청 ID·일방향 요청 지문(해시)·내용 없는 재실행 표식만 삭제 후 최대 24시간 남을 수 있습니다.":
      "認証セッション、重複リクエスト防止キー、リクエストID、一方向のリクエストフィンガープリント（ハッシュ）、最長24時間保存する応答キャッシュ、IPアドレス、ブラウザ・端末情報、アクセス・エラー・セキュリティログ。プロジェクトまたはタスクを削除すると、プロジェクト名・色またはタスク内容は直ちに削除され、重複処理を防ぐためのリクエストID、一方向のリクエストフィンガープリント（ハッシュ）、内容を含まないリプレイマーカーのみが削除後最長24時間残る場合があります。",
    "로그인 유지, 중복 처리 방지, 보안과 장애 대응":
      "ログイン維持、重複処理防止、セキュリティ、障害対応",
    "할 일과 메모는 자유 입력란입니다. 건강·금융·신분증 번호 등 불필요한 민감정보는 입력하지 마세요.":
      "タスクとメモは自由入力欄です。健康・金融・身分証番号など不要な機微情報は入力しないでください。",
    "운영자는 이미 저장된 정보로 가입 수, 활성 이용자 수, 집중 세션 수처럼 개인을 식별할 수 없는 집계 수치만 산출해 서비스 운영에 참고하며, 이를 위해 정보를 추가로 수집하거나 개인별 이용 행태를 분석하지 않습니다.":
      "運営者は、保存済みの情報から登録数、アクティブ利用者数、集中セッション数など個人を識別できない集計値のみを算出してサービス運営の参考にし、そのために情報を追加で収集したり、個人ごとの利用行動を分析したりしません。",
    "3. 처리 근거와 수집 방법": "3. 処理根拠と収集方法",
    "계정·할 일·집중 정보는 이용자가 가입하거나 기능을 사용할 때 직접 입력 또는 생성됩니다.":
      "アカウント・タスク・集中情報は、利用者が登録または機能を使用するときに入力または生成されます。",
    "핵심 정보는 서비스 계약의 체결·이행을 위해, 보안 기록은 안전한 운영과 정당한 이익을 위해 필요한 범위에서 처리합니다.":
      "中核情報はサービス契約の締結・履行に必要な範囲で、セキュリティ記録は安全な運営と正当な利益に必要な範囲で取り扱います。",
    "별도 동의가 법적으로 필요한 선택 기능은 목적과 항목을 먼저 알리고 동의를 받습니다.":
      "任意機能について法律上別途同意が必要な場合は、目的と項目を事前に示して同意を得ます。",
    "4. 보유 및 파기 기간": "4. 保存・削除期間",
    "보유 기간": "保存期間",
    "계정과 서비스 데이터": "アカウントとサービスデータ",
    "계정 유지 기간. 설정에서 계정을 삭제하면 운영 데이터베이스의 계정·프로젝트·할 일·집중 기록을 즉시 삭제합니다.":
      "アカウントの存続期間。設定でアカウントを削除すると、本番データベースのアカウント・プロジェクト・タスク・集中記録を直ちに削除します。",
    "삭제한 할 일의 내용과 연결된 집중 기록":
      "削除したタスクの内容と関連する集中記録",
    "일반 화면에서 제거하는 즉시 삭제":
      "通常画面から除外すると同時に削除",
    "최소 삭제 처리 식별자": "最小限の削除処理識別子",
    "삭제일로부터 최대 30일": "削除日から最長30日",
    "중복 요청 방지 기록": "重複リクエスト防止記録",
    "24시간 동안 유효하며 만료 후 시간별 정리 작업의 제한된 배치에서 삭제":
      "24時間有効で、期限後は時間単位のクリーンアップ処理の制限付きバッチで削除",
    "Molip OAuth 브로커 기록": "Molip OAuthブローカー記録",
    "인증 요청은 최대 10분, 접근 토큰은 최대 1시간, 갱신 토큰과 승인 기록은 최대 30일. 인증 코드와 접근 토큰은 사용·만료·철회 시 사용할 수 없게 하고, 사용 완료된 갱신 토큰 해시는 재사용 탐지를 위해 토큰 패밀리 만료까지 최대 30일 보관한 뒤 시간별 제한 배치에서 삭제":
      "認証リクエストは最長10分、アクセストークンは最長1時間、リフレッシュトークンと承認記録は最長30日です。認証コードとアクセストークンは使用、期限切れ、または取消し時に使用不能となります。使用済みリフレッシュトークンのハッシュは再利用検知のためトークンファミリー満了まで最長30日保存し、その後、時間単位の限定バッチ処理で削除します。",
    "브라우저의 저장 전 복구본": "ブラウザ内の未保存復元コピー",
    "마지막 사용자 변경 후 30일 동안만 복구에 사용하며, 저장·직접 폐기 시 또는 만료 후 앱을 다음에 실행할 때 삭제":
      "利用者による最後の編集から30日間のみ復元に使用し、保存・破棄時、または期限後に次回アプリを実行したときに削除",
    "인프라 접속·오류·보안 기록":
      "インフラのアクセス・エラー・セキュリティ記録",
    "데이터베이스 백업 사본": "データベースのバックアップコピー",
    "법령상 보존 의무나 분쟁·보안 조사를 위한 보존이 필요한 경우 해당 정보만 다른 데이터와 분리해 필요한 기간 동안 보관한 뒤 삭제합니다. 활성 계정의 할 일은 이용자의 의사 없이 일괄 삭제하지 않습니다.":
      "法令上の保存義務、紛争またはセキュリティ調査のため保存が必要な場合は、必要な情報のみを分離し、必要期間の経過後に削除します。利用中のアカウントのタスクを、利用者の意思なく一括削除しません。",
    "5. 처리위탁과 국외 이전": "5. 委託先と国外移転",
    "사업자": "事業者",
    "역할과 처리 정보": "役割と取扱情報",
    "인증, 데이터베이스와 API 운영: 계정, 서비스 데이터와 기술 정보":
      "認証、データベース、API運用：アカウント、サービスデータ、技術情報",
    "웹 애플리케이션 호스팅, CDN 전송과 Molip API 역방향 프록시: IP 주소, HTTP 요청 정보, 브라우저·기기 정보, 구조화된 Action 요청·응답, Molip OAuth 인증 코드·접근 토큰·갱신 토큰, 접속·오류·보안 기록":
      "Webアプリのホスティング、CDN配信、およびMolip APIのリバースプロキシ：IPアドレス、HTTPリクエスト情報、ブラウザ・端末情報、構造化されたActionのリクエスト・レスポンス、Molip OAuthの認証コード・アクセス・リフレッシュトークン、アクセス・エラー・セキュリティログ",
    "필수 Google 로그인: Google이 승인 화면에 표시한 계정 정보와 인증 응답":
      "必須のGoogleログイン：Googleの同意画面に表示されたアカウント情報と認証応答",
    "선택적 ChatGPT·GPT Action OAuth 클라이언트: ChatGPT 사용자 입력, 구조화된 Action 요청·응답, Molip OAuth 인증 코드·접근 토큰·갱신 토큰":
      "任意のChatGPT・GPT Action OAuthクライアント：ChatGPTへの利用者入力、構造化されたActionのリクエスト・レスポンス、Molip OAuthの認証コード・アクセストークン・リフレッシュトークン",
    "6. 제공, 광고와 AI": "6. 提供、広告、AI",
    "7. 브라우저 저장 정보와 이용자 기기":
      "7. ブラウザ保存情報と利用者の端末",
    "브라우저에는 로그인 유지를 위한 인증 세션, 선택 언어와 저장 전 할 일 복구본이 저장될 수 있습니다. 사이트 데이터를 삭제하면 로그아웃되거나 저장 전 변경을 복구하지 못할 수 있습니다. 현재 광고·분석 쿠키는 사용하지 않습니다.":
      "ブラウザにはログイン維持用の認証セッション、選択言語、未保存タスクの復元コピーが保存される場合があります。サイトデータを削除するとログアウトしたり、未保存の変更を復元できなくなったりします。現在、広告・分析Cookieは使用していません。",
    "8. 이용자의 권리": "8. 利用者の権利",
    "이용자는 설정과 할 일 화면에서 정보의 열람·정정·삭제, 언어·시간대 변경, 로그아웃을 할 수 있습니다. 설정의 GPT 연결 해제 기능으로 Molip 측 Action 승인을 철회할 수 있고, 계정 삭제 기능을 통해 탈퇴와 동의 철회를 요청할 수 있습니다. 그 밖의 열람·처리정지·이의 제기 요청은 개인정보 이메일로 접수할 수 있습니다. 현지 법률이 더 넓은 권리를 보장하면 그 권리가 우선합니다.":
      "利用者は、設定とタスク画面で情報の閲覧・訂正・削除、言語・タイムゾーンの変更、ログアウトができます。設定のGPT連携解除でMolip側のAction承認を撤回でき、アカウント削除機能で退会と同意撤回を請求できます。その他の開示・処理停止・異議申立てはプライバシー担当メールで請求できます。居住地の法律がより広い権利を保障する場合は、その権利が優先します。",
    "9. 파기와 안전성 확보": "9. 削除と安全管理",
    "10. 아동의 개인정보": "10. 子どもの個人情報",
    "몰입은 만 14세 미만의 가입을 허용하지 않습니다. 만 14세 미만 이용자의 정보가 확인되면 계정을 중지하고 필요한 확인 후 삭제합니다. 거주 국가가 더 높은 최소 연령을 정하면 그 기준이 적용됩니다.":
      "Molipは14歳未満の登録を認めません。14歳未満の利用者の情報を確認した場合、アカウントを停止し、必要な確認後に削除します。居住国がより高い最低年齢を定める場合は、その基準を適用します。",
    "11. 문의와 권리 구제": "11. お問い合わせと救済",
    "로 권리 요청이나 불만을 보낼 수 있습니다. 운영자는 본인 확인에 필요한 최소 정보만 요청하고 적용 법률의 기한 안에 답변합니다. 이용자는 거주 지역의 개인정보 감독기관에도 도움을 요청할 수 있습니다.":
      "宛てに権利請求や苦情を送ることができます。運営者は本人確認に必要な最小限の情報のみを求め、適用法の期限内に回答します。居住地域の個人情報保護監督機関にも相談できます。",
    "12. 방침의 변경과 언어": "12. ポリシーの変更と言語",
    "방침을 바꾸면 시행 전에 서비스에서 알립니다. 권리에 중대한 영향을 주는 변경은 충분한 기간을 두고 안내합니다. 한국어·영어·일본어·중국어 간 의미를 일치시키며, 번역 차이가 있더라도 이용자 거주지의 강행 법률상 권리는 제한되지 않습니다. 중국어 제공만으로 중국 본토를 별도 출시 지역으로 의미하지 않습니다.":
      "ポリシーを変更する場合は施行前にサービス内で告知し、権利に重大な影響を与える変更は十分な期間を設けて案内します。韓国語・英語・日本語・中国語の意味を一致させ、翻訳に差異があっても居住地の強行法規上の権利を制限しません。中国語版の提供のみをもって、中国本土での別途リリースを意味しません。",
    "다른 법적 문서": "その他の法的文書",
    "함께 확인해 주세요": "あわせてご確認ください",
    "이용약관 보기": "利用規約を見る",
    "서비스 이용약관": "サービス利用規約",
    "이 약관은 무료 할 일·집중 서비스 몰입의 이용 조건과 운영자와 이용자의 권리·책임을 정합니다.":
      "本規約は、無料のタスク・集中サービスMolipの利用条件と、運営者および利用者の権利・責任を定めます。",
    "1. 운영자와 적용 범위": "1. 運営者と適用範囲",
    "2. 제공하는 서비스": "2. 提供するサービス",
    "Google 계정을 통한 필수 로그인과 인증":
      "Googleアカウントによる必須のログインと認証",
    "프로젝트, 할 일, 일정, 반복과 알림 설정의 관리·동기화. 현재 웹 버전은 알림을 발송하지 않습니다.":
      "プロジェクト、タスク、予定、繰り返し、通知設定の管理・同期。現在のWeb版は通知を送信しません。",
    "집중 타이머와 일간·주간·월간 집중 기록":
      "集中タイマーと日次・週次・月次の集中記録",
    "3. 가입과 계정": "3. 登録とアカウント",
    "이용자는 만 14세 이상이며 거주지 법률상 서비스를 이용할 수 있어야 합니다.":
      "利用者は14歳以上で、居住地の法律上サービスを利用できる必要があります。",
    "정확한 계정 정보를 사용하고 로그인 수단을 안전하게 관리해야 합니다.":
      "正確なアカウント情報を使用し、ログイン手段を安全に管理してください。",
    "계정의 무단 사용을 발견하면 고객지원 이메일로 알려야 합니다.":
      "アカウントの不正利用を発見した場合はサポートメールにご連絡ください。",
    "4. 이용자 데이터와 권리": "4. 利用者データと権利",
    "프로젝트명, 할 일과 메모 등 이용자가 입력한 내용의 권리는 이용자에게 유지됩니다. 이용자는 몰입에 해당 내용을 저장·동기화·표시하고 알림 설정을 저장하며 장애와 보안 문제를 처리하는 데 필요한 범위의 권한만 부여합니다. 몰입은 이를 광고나 AI 학습에 사용하지 않습니다.":
      "プロジェクト名、タスク、メモなど利用者が入力した内容の権利は利用者に留保されます。利用者はMolipに対し、内容の保存・同期・表示、通知設定の保存、障害・セキュリティ問題への対応に必要な範囲の権限のみを付与します。Molipは広告やAI学習に使用しません。",
    "5. 금지 행위": "5. 禁止行為",
    "타인의 계정이나 개인정보를 무단으로 이용하는 행위":
      "他人のアカウントや個人情報を無断で利用する行為",
    "서비스에 과도한 부하를 주거나 보안·접근통제를 우회하는 행위":
      "サービスに過度な負荷をかけ、またはセキュリティ・アクセス制御を迂回する行為",
    "불법 또는 타인의 권리를 침해하는 내용을 저장하는 행위":
      "違法または他人の権利を侵害する内容を保存する行為",
    "악성 코드, 자동화된 공격 또는 서비스 운영을 방해하는 행위":
      "マルウェア、自動攻撃その他サービス運営を妨害する行為",
    "6. 변경, 점검과 중단": "6. 変更、保守、中断",
    "운영자는 보안, 안정성, 법령 준수 또는 기능 개선을 위해 서비스를 변경하거나 잠시 중단할 수 있습니다. 중요한 영향이 있으면 가능한 범위에서 이유와 일정을 미리 알리고, 긴급한 장애·보안 사고는 복구 후 지체 없이 알립니다.":
      "運営者は、セキュリティ、安定性、法令遵守、機能改善のためサービスを変更または一時中断できます。重大な影響がある場合は可能な範囲で理由と予定を事前に告知し、緊急の障害・セキュリティ事故は復旧後速やかに通知します。",
    "7. 타이머와 알림 설정의 한계":
      "7. タイマーと通知設定の制限",
    "현재 웹 버전은 알림 설정을 저장하지만 알림을 발송하지 않습니다. 타이머와 향후 제공될 수 있는 알림은 네트워크, 브라우저의 백그라운드 제한, 기기 설정과 외부 서비스 상태에 따라 늦거나 누락될 수 있습니다. 생명·안전, 의료, 법적 기한처럼 실패 시 중대한 피해가 생기는 용도의 유일한 수단으로 사용해서는 안 됩니다.":
      "現在のWeb版は通知設定を保存しますが、通知は送信しません。タイマーと今後提供される可能性のある通知は、ネットワーク、ブラウザのバックグラウンド制限、端末設定、外部サービスの状態により遅延または欠落する場合があります。生命・安全、医療、法的期限など、失敗により重大な損害が生じる用途の唯一の手段として使用しないでください。",
    "8. 이용 종료와 계정 삭제": "8. 利用終了とアカウント削除",
    "중대한 약관 위반이나 보안 위험이 있으면 이용을 제한할 수 있습니다. 가능한 경우 사유와 이의 제기 방법을 알리며, 긴급 위험은 먼저 제한한 뒤 안내할 수 있습니다.":
      "重大な規約違反やセキュリティ上の危険がある場合、利用を制限できます。可能な場合は理由と異議申立て方法を通知し、緊急時は先に制限してから通知することがあります。",
    "9. 책임과 법정 권리": "9. 責任と法定の権利",
    "운영자와 이용자는 자신의 귀책 사유로 생긴 직접 손해에 대해 적용 법률이 정한 범위에서 책임을 집니다. 이 약관은 운영자의 고의·중대한 과실에 대한 책임, 생명·신체 손해 또는 법률상 배제할 수 없는 소비자 권리를 제한하지 않습니다.":
      "運営者と利用者は自己の帰責事由により生じた直接損害について適用法の範囲で責任を負います。本規約は、運営者の故意・重過失、生命・身体損害、または法的に排除できない消費者の権利を制限しません。",
    "10. 약관 변경": "10. 規約の変更",
    "일반적인 변경은 시행 7일 전, 이용자에게 불리하거나 중요한 변경은 시행 30일 전에 적용일과 이유를 알립니다. 법률상 별도 동의가 필요한 변경은 동의를 받습니다. 시행 전에 계정을 삭제해 이용을 종료할 수 있습니다.":
      "通常の変更は施行7日前、不利益または重要な変更は施行30日前までに適用日と理由を通知します。法律上別途同意が必要な変更は同意を得ます。施行前にアカウントを削除して利用を終了できます。",
    "11. 문의, 준거법과 분쟁 해결": "11. 問い合わせ、準拠法、紛争解決",
    "로 문의할 수 있습니다. 이 약관에는 대한민국 법률을 적용하고 분쟁은 민사소송법상 관할 법원에서 해결합니다. 다만 이용자 거주지의 소비자보호·개인정보보호 강행 법률이 더 유리한 권리를 보장하면 그 권리가 우선합니다.":
      "にお問い合わせいただけます。本規約には大韓民国法を適用し、紛争は韓国民事訴訟法上の管轄裁判所で解決します。ただし、利用者の居住地の消費者保護・個人情報保護に関する強行法規がより有利な権利を保障する場合、その権利が優先します。",
    "12. 언어": "12. 言語",
    "네 언어 문서는 같은 의미로 관리합니다. 해석 차이가 있으면 한국어본을 참고하되, 그로 인해 적용 법률상 이용자의 권리가 제한되지는 않습니다. 중국어 문서 제공은 중국 본토에서의 별도 출시를 의미하지 않습니다.":
      "4言語の文書は同じ意味になるよう管理します。解釈に差がある場合は韓国語版を参照しますが、適用法上の利用者の権利を制限しません。中国語文書の提供は、中国本土での別途リリースを意味しません。",
    "개인정보 처리방침 보기": "プライバシーポリシーを見る",
    "고객지원 · 몰입": "サポート · Molip",
    "고객지원": "サポート",
    "1. 연락 방법": "1. 連絡方法",
    "2. 지원 범위": "2. サポート範囲",
    "몰입 웹 서비스의 가입, 계정, 할 일과 집중 기능":
      "Molip Webサービスの登録、アカウント、タスク、集中機能",
    "개인정보 권리 요청, 개인정보 처리방침과 이용약관 문의":
      "個人情報の権利請求、プライバシーポリシーおよび利用規約の問い合わせ",
    "접근성 문제, 보안 우려와 서비스 오류 제보":
      "アクセシビリティ問題、セキュリティ上の懸念、サービス不具合の報告",
    "3. 안전하게 문의하기": "3. 安全な問い合わせ方法",
    "제품 이름, 사용 환경, 발생 시각, 문제를 재현하는 단계와 민감정보를 제거한 화면 설명을 보내 주세요. 비밀번호, 일회용 인증 코드, API 키, 결제 정보, 신분증 번호 또는 전체 ChatGPT 대화 내용을 보내지 마세요. 문의는 확인 후 가능한 범위에서 답변합니다.":
      "製品名、利用環境、発生時刻、再現手順、機微情報を除いた画面説明をお送りください。パスワード、ワンタイム認証コード、APIキー、決済情報、公的身分証番号、ChatGPTの会話全文は送信しないでください。内容を確認し、可能な範囲で回答します。",
    "몰입 웹 서비스, Molip Roadmap Codex 플러그인과 GPT Store Action의 지원 방법을 안내합니다.":
      "Molip Webサービス、Molip Roadmap Codexプラグイン、GPT Store Actionのサポート方法をご案内します。",
    "GPT Store Action 저장": "GPT Store Actionによる保存",
    "저장 요청 ID, 프로젝트 이름·색상, 로드맵 단계의 제목·설명·시작일·목표일, 할 일의 제목·메모·예상 소요시간·우선순위·예정일. 이 정보는 이용자가 저장을 명시적으로 확인하고 Molip OAuth로 계정 연결을 승인한 요청에 한해 ChatGPT에서 Molip으로 전송됩니다.":
      "保存リクエストID、プロジェクト名・色、ロードマップ段階のタイトル・説明・開始日・目標日、タスクのタイトル・メモ・見積時間・優先度・予定日。この情報は、利用者が保存を明示的に確認し、Molip OAuthによるアカウント接続を承認したリクエストに限り、ChatGPTからMolipへ送信されます。",
    "확인한 로드맵을 인증된 Molip 계정에 저장하고 중복 저장 방지":
      "確認済みロードマップの認証済みMolipアカウントへの保存と重複保存の防止",
    "GPT Store Action 저장 정보는 이용자가 ChatGPT에서 저장 내용을 확인하고 Molip OAuth 연결과 저장을 승인할 때 ChatGPT로부터 수집됩니다.":
      "GPT Store Actionの保存情報は、利用者がChatGPTで保存内容を確認し、Molip OAuth接続と保存を承認したときにChatGPTから収集されます。",
    "Molip 웹앱에 이미 저장된 계정·프로젝트·할 일·로드맵·집중 데이터는 이용자의 별도 요청 없이 GPT 또는 다른 AI 모델로 전송되지 않습니다. Molip은 웹앱 데이터나 GPT Store Action으로 받은 정보를 광고, 이용 행태 분석 또는 AI 학습에 사용하지 않습니다. GPT Store Action을 통한 저장은 아래 6-2항에 따라 이용자가 요청하고 승인한 경우에만 처리합니다. 법률상 의무가 있거나 이용자가 별도로 요청·동의한 경우를 제외하고 다른 제3자에게 제공하지 않습니다.":
      "Molip Webアプリにすでに保存されているアカウント、プロジェクト、タスク、ロードマップ、集中データは、利用者からの別途の依頼なしにGPTその他のAIモデルへ送信されません。MolipはWebアプリのデータまたはGPT Store Actionから受け取った情報を、広告、行動分析、AI学習に使用しません。GPT Store Actionによる保存は、下記6-2項に従い利用者が依頼し承認した場合に限り処理します。法的義務がある場合または利用者が別途依頼・同意した場合を除き、他の第三者へ提供しません。",
    "6-1. Molip Roadmap Codex 플러그인":
      "6-1. Molip Roadmap Codexプラグイン",
    "이 6-1항은 Codex 안에서 동작하는 Molip Roadmap skills-only 플러그인에만 적용됩니다. 이 플러그인은 아래 6-2항의 GPT Store Action과 별개이며, MCP 서버·Molip API·OAuth 또는 그 밖의 외부 처리 서버에 연결하지 않습니다.":
      "本6-1項は、Codex内で動作するMolip Roadmap skills-onlyプラグインにのみ適用されます。このプラグインは下記6-2項のGPT Store Actionとは別であり、MCPサーバー、Molip API、OAuth、その他の外部処理サーバーには接続しません。",
    "Codex 플러그인 조항 시행일":
      "Codexプラグイン条項の施行日",
    "Molip은 이용자가 Codex의 skills-only 플러그인에 제공하는 프롬프트·자료 또는 생성된 로드맵과 할 일 목록을 수신하지 않습니다.":
      "Molipは、利用者がCodexのskills-onlyプラグインに提供するプロンプトや資料、または生成されたロードマップやTodoリストを受信しません。",
    "Codex 안에서 이용자가 명시적으로 제공한 내용은 요청한 로드맵과 할 일 목록을 만드는 목적으로만 사용됩니다.":
      "Codex内で利用者が明示的に提供した内容は、依頼されたロードマップとTodoリストを作成する目的にのみ使用されます。",
    "Molip은 이 Codex 플러그인의 입력과 출력을 수신하지 않으므로 이를 제3자에게 제공하거나 보관하지 않습니다.":
      "MolipはこのCodexプラグインの入力と出力を受信しないため、それらを第三者へ提供または保存しません。",
    "Codex에서의 처리와 보유에는 OpenAI의 적용되는 약관, 개인정보 처리방침, 이용자 설정과 데이터 제어가 적용됩니다. 이용자는 공유할 내용을 선택하고 플러그인 사용을 중단하거나 제거할 수 있습니다.":
      "Codexでの処理と保存には、OpenAIの適用される規約、プライバシーポリシー、利用者設定、データ管理が適用されます。利用者は共有内容を選択し、プラグインの利用を停止または削除できます。",
    "Codex 플러그인 개인정보 문의는 고객지원 이메일로 접수합니다. 비밀번호, 인증 코드, API 키나 불필요한 민감정보를 보내지 마세요.":
      "Codexプラグインのプライバシーに関するお問い合わせはサポートメールで受け付けます。パスワード、認証コード、APIキー、不要な機微情報は送信しないでください。",
    "6-2. Molip Roadmap GPT Store Action":
      "6-2. Molip Roadmap GPT Store Action",
    "GPT Store에서 제공하는 별도의 Molip Roadmap GPT는 이용자가 생성된 계획을 확인하고 저장을 명시적으로 승인하며 Molip OAuth로 본인 계정 연결을 허용한 경우에만 확인 후 저장 Action을 호출합니다.":
      "GPT Storeで提供される別のMolip Roadmap GPTは、利用者が生成された計画を確認し、保存を明示的に承認し、Molip OAuthによる本人アカウントへの接続を許可した場合にのみ確認後の保存Actionを呼び出します。",
    "ChatGPT는 Action을 호출할 때 저장 요청 ID와 프로젝트, 로드맵 단계, 할 일 필드 중 저장에 필요한 값만 Molip으로 보냅니다. Molip은 이를 OAuth로 확인된 이용자의 Molip 계정에 저장합니다.":
      "ChatGPTはActionを呼び出す際、保存リクエストIDと、プロジェクト、ロードマップ段階、タスクの各フィールドのうち保存に必要な値だけをMolipへ送信します。MolipはこれらをOAuthで確認された利用者のMolipアカウントに保存します。",
    "OpenAI OpCo, LLC는 ChatGPT 및 GPT Action OAuth 클라이언트로서 이용자가 ChatGPT에 입력한 내용, Molip으로 보내는 구조화된 Action 요청과 Molip의 최소 응답, OpenAI의 GPT Action OAuth 콜백으로 전달되는 Molip 인증 코드 및 토큰 교환으로 받은 접근·갱신 토큰을 처리합니다.":
      "OpenAI OpCo, LLCは、ChatGPTおよびGPT ActionのOAuthクライアントとして、利用者がChatGPTへ入力した内容、Molipへ送る構造化されたActionリクエストとMolipの最小限のレスポンス、OpenAIのGPT Action OAuthコールバックへ渡されるMolip認証コード、ならびにトークン交換で受け取るアクセス・リフレッシュトークンを処理します。",
    "Molip Action API는 저장 처리 시 계정 확인용 Molip OAuth 접근 토큰과 구조화된 Action 요청 본문을 받습니다. Molip의 OAuth 인증 서버는 인증 코드와 접근·갱신 토큰 교환을 처리하지만, Action API 자체는 인증 코드나 갱신 토큰을 받지 않습니다. Google 비밀번호·Google 접근 토큰·Google 인증 코드 등 Google 자격 증명과 Action 요청 본문 밖의 ChatGPT 대화 또는 전체 대화 기록도 Molip Action API로 전송되지 않습니다.":
      "Molip Action APIは、保存処理時にアカウント確認用のMolip OAuthアクセストークンと構造化されたActionリクエスト本文を受信します。MolipのOAuth認証サーバーは認証コードとアクセス・リフレッシュトークンの交換を処理しますが、Action API自体は認証コードやリフレッシュトークンを受信しません。Molip Action APIは、Googleパスワード、Googleアクセストークン、Google認証コードなどのGoogle認証情報を受信せず、Actionリクエスト本文外のChatGPTメッセージや会話履歴全体も受信しません。",
    "이용자는 Molip에서 저장된 프로젝트와 할 일을 삭제하거나 계정을 삭제할 수 있습니다. Action으로 저장된 내용에는 이 방침의 계정·서비스 데이터 보유 및 삭제 기준이 동일하게 적용됩니다.":
      "利用者はMolipで保存されたプロジェクトとタスクを削除するか、アカウントを削除できます。Actionで保存された内容にも、本ポリシーのアカウント・サービスデータの保存および削除基準が同様に適用されます。",
    "이용자는 Molip 설정의 GPT 연결 해제로 Molip 측 모든 Action 승인을 철회하고 활성 접근·갱신 토큰 해시와 아직 교환되지 않은 본인 승인 코드를 삭제할 수 있습니다. ChatGPT의 연결 관리에서도 Molip 연결을 해제하여 OpenAI 측 이후 Action 호출과 토큰 사용을 중단할 수 있습니다. OpenAI가 보유하는 사용자 입력·Action 요청·응답·OAuth 토큰의 삭제 시점은 OpenAI의 적용되는 설정과 보유 기준을 따릅니다. Molip은 인증 코드와 토큰 원문을 저장하지 않고 SHA-256 해시만 저장하며, 승인 기록에는 사용자·클라이언트·권한·시각 등 최소 정보만 남깁니다. 인증 코드는 1회 사용 즉시, 접근 토큰은 1시간 만료 또는 철회 시 사용할 수 없게 되고, 활성 갱신 토큰과 승인은 최대 30일 뒤 만료됩니다. 사용 완료된 갱신 토큰 해시는 탈취 토큰 재사용을 탐지하기 위해 해당 토큰 패밀리 만료 시점까지 최대 30일 보관하며, 보유기간이 끝난 기록은 시간별 제한 배치에서 삭제합니다. 법적 의무·보안 대응에 필요한 기록만 예외적으로 분리 보관될 수 있습니다.":
      "利用者はMolipの設定でGPT連携を解除し、Molip側のすべてのAction承認を取り消して、アクティブなアクセス・リフレッシュトークンのハッシュと未交換の本人認証コードを削除できます。ChatGPTの接続管理でもMolipとの接続を解除し、OpenAI側の以後のAction呼び出しとトークン利用を停止できます。OpenAIが保有する利用者入力、Actionのリクエスト・レスポンス、OAuthトークンの削除時期は、OpenAIの適用される設定と保存基準に従います。Molipは認証コードやトークンの生の値を保存せず、SHA-256ハッシュのみを保存し、承認記録には利用者、クライアント、権限、時刻など最小限の情報だけを残します。認証コードは1回の使用直後、アクセストークンは1時間の期限切れまたは取消し時に使用不能となり、アクティブなリフレッシュトークンと承認は最長30日で期限切れになります。使用済みリフレッシュトークンのハッシュは盗難トークンの再利用検知のみを目的として、そのトークンファミリーの満了まで最長30日保存し、保存期間終了後に時間単位の限定バッチで削除します。法的義務またはセキュリティ対応に必要な記録のみ例外的に分離保存される場合があります。",
    "입니다. 이 약관은 Molip 웹 서비스, 공개된 Molip Roadmap Codex 플러그인과 Molip Roadmap GPT Store Action에 적용됩니다.":
      "です。本規約はMolip Webサービス、公開されたMolip Roadmap Codexプラグイン、Molip Roadmap GPT Store Actionに適用されます。",
    "현재 Molip 웹앱과 Molip의 GPT Store Action은 Molip 이용료가 없고 결제 기능을 제공하지 않습니다. 다만 ChatGPT 이용 자격·구독료, 인터넷 접속료 등 제3자 비용은 각 제공자의 조건에 따릅니다. 유료 기능을 도입하는 경우 가격과 조건에 동의받기 전에는 Molip이 비용을 청구하지 않습니다.":
      "現在、Molip WebアプリとMolipのGPT Store ActionにはMolip利用料がなく、決済機能も提供していません。ただし、ChatGPTの利用資格・サブスクリプション料金、インターネット接続料などの第三者費用は、各提供者の条件に従います。Molipが有料機能を導入する場合、利用者が価格と条件に同意する前にMolipが料金を請求することはありません。",
    "2-1. Molip Roadmap Codex 플러그인":
      "2-1. Molip Roadmap Codexプラグイン",
    "Molip Roadmap Codex 플러그인은 Codex에서 이용자의 입력을 바탕으로 계획 초안을 만드는 skills-only 보조 도구입니다. 이 플러그인은 Molip 계정에 할 일을 저장하거나, 알림·캘린더 일정을 만들거나, 외부 계정에 접근하지 않습니다. 생성된 계획은 의료·법률·금융 등 전문 자문이 아니며 이용자가 정확성과 적합성을 검토한 뒤 사용해야 합니다. 플러그인 사용에는 OpenAI의 적용되는 약관과 정책도 함께 적용됩니다.":
      "Molip Roadmap Codexプラグインは、Codexで利用者の入力に基づく計画案を作成するskills-onlyの補助ツールです。このプラグインはMolipアカウントへのタスク保存、通知やカレンダー予定の作成、外部アカウントへのアクセスを行いません。生成された計画は医療、法律、金融その他の専門助言ではなく、利用者が正確性と適合性を確認して使用する必要があります。プラグインの利用にはOpenAIの適用される規約とポリシーも適用されます。",
    "2-2. Molip Roadmap GPT Store Action":
      "2-2. Molip Roadmap GPT Store Action",
    "Molip Roadmap GPT Store Action은 이용자가 ChatGPT에서 생성된 계획을 검토하고 Molip 저장을 명시적으로 확인한 뒤 Molip OAuth로 본인 계정 연결을 승인한 경우에만 해당 계획을 인증된 Molip 계정에 저장합니다. Action이 저장 성공을 알리기 전에는 저장된 것으로 보아서는 안 됩니다. Action은 알림이나 캘린더 일정을 만들지 않습니다. 이용자는 Molip 설정에서 GPT 연결을 해제해 Molip 측 저장 권한과 활성 토큰을 철회할 수 있습니다. 생성된 계획의 정확성과 적합성은 이용자가 검토해야 하며, ChatGPT 사용에는 OpenAI의 약관과 정책이, Molip 저장에는 이 약관과 개인정보 처리방침이 적용됩니다.":
      "Molip Roadmap GPT Store Actionは、利用者がChatGPTで生成された計画を確認し、Molipへの保存を明示的に確認した後、Molip OAuthによる本人アカウントへの接続を承認した場合にのみ、その計画を認証済みMolipアカウントへ保存します。Actionが保存成功を通知するまでは、保存済みとみなさないでください。Actionは通知やカレンダー予定を作成しません。利用者はMolipの設定でGPT連携を解除し、Molip側の保存権限とアクティブなトークンを取り消せます。生成された計画の正確性と適合性は利用者が確認する必要があります。ChatGPTの利用にはOpenAIの規約とポリシーが、Molipへの保存には本規約とプライバシーポリシーが適用されます。",
    "Molip 웹 서비스, Molip Roadmap Codex 플러그인과 GPT Store Action에 관한 도움, 오류 제보, 개인정보와 약관 문의를 접수합니다.":
      "Molip Webサービス、Molip Roadmap Codexプラグイン、GPT Store Actionに関するサポート、バグ報告、プライバシーおよび規約の問い合わせを受け付けます。",
    "Molip Roadmap Codex 플러그인의 설치, 사용 방법과 결과 오류":
      "Molip Roadmap Codexプラグインのインストール、利用方法、結果の不具合",
    "Molip Roadmap GPT Store Action의 OAuth 연결, 확인 후 저장과 결과 오류":
      "Molip Roadmap GPT Store ActionのOAuth接続、確認後の保存、結果の不具合",
    "본문으로 건너뛰기": "本文へスキップ",
  },
  "zh-CN": {
    "6-3. ChatGPT MCP 연결": "6-3. ChatGPT MCP连接",
    "ChatGPT MCP 연결은 위 GPT Action과 같은 저장 항목, OAuth 인증, 보유 기간과 철회 기준을 사용합니다. 미리보기는 저장하지 않으며, 확인한 로드맵만 새 프로젝트로 저장합니다. 기존 프로젝트 조회·수정·삭제 권한은 제공하지 않습니다. Molip 설정의 GPT 연결 해제는 MCP 승인과 토큰도 함께 철회합니다.": "ChatGPT MCP连接采用与上述GPT Action相同的保存字段、OAuth认证、保留期限和撤销规则。预览不会保存数据，仅将已确认的路线图保存为新项目。不提供读取、修改或删除现有项目的权限。在Molip设置中解除GPT连接也会撤销MCP授权和令牌。",
    "개인정보 처리방침 · 몰입": "隐私政策 · Molip",
    "몰입이 처리하는 개인정보, 보유 기간과 이용자의 권리를 안내합니다.":
      "说明Molip处理的个人信息、保存期限及用户权利。",
    "서비스 이용약관 · 몰입": "服务条款 · Molip",
    "몰입 무료 서비스의 이용 조건과 운영 원칙을 안내합니다.":
      "说明免费Molip服务的使用条件与运营原则。",
    "몰입 홈으로 이동": "前往Molip首页",
    "몰입": "Molip",
    "법적 문서": "法律文件",
    "개인정보 처리방침": "隐私政策",
    "이용약관": "服务条款",
    "언어": "语言",
    "문서 언어 선택": "选择文件语言",
    "해야 할 일은 선명하게. 집중은 조용하게.":
      "任务清晰，专注安静。",
    "최종 수정일": "最后更新日期",
    "시행일": "生效日期",
    "공식 서비스": "官方网站",
    "운영 국가": "运营国家",
    "대한민국": "韩国",
    "사업장 주소": "经营地址",
    "현재 별도 사업장 없이 개인이 운영하는 무료 서비스로 공개 주소를 두지 않습니다. 모든 문의와 권리 요청은 위 이메일로 접수합니다.":
      "本免费服务由个人运营，目前没有单独的经营场所，因此不公开地址。所有咨询与权利请求均通过上述邮箱受理。",
    "Supabase Free 플랜의 API·데이터베이스 로그는 현재 최대 1일, Vercel Hobby 플랜에서 운영자가 조회할 수 있는 런타임 로그는 현재 최대 1시간, Sentry 오류 이벤트는 현재 플랜 기준 30일":
      "Supabase Free套餐的API与数据库日志目前最长可查1天；在Vercel Hobby套餐中，运营者目前可查的运行时日志最长为1小时；Sentry错误事件按当前套餐保存30天。",
    "데이터베이스 전체를 매일 암호화해 백업하며, 각 백업 사본은 생성일로부터 7일 뒤 자동 삭제. 삭제된 데이터도 삭제 전에 만든 백업 사본에는 그 사본의 생성일로부터 최대 7일 남을 수 있음":
      "每天对整个数据库进行加密备份，每份备份副本在创建7天后自动删除。已删除的数据可能仍保留在删除前创建的备份副本中，最长至该副本创建之日起7天。",
    "서비스 제공을 위해 아래 사업자가 정보를 처리합니다. 이전은 이용자가 로그인하거나 서비스를 이용할 때, 오류가 발생할 때(Sentry), 매일 백업할 때(GitHub) 암호화된 네트워크를 통해 발생합니다.":
      "为提供服务，以下服务商将处理信息。用户登录或使用服务时、发生错误时（Sentry）以及每日备份时（GitHub），相关传输会通过加密网络进行。",
    "이전 국가·지역": "传输国家或地区",
    "보유 기준": "保存依据",
    "일본(도쿄 데이터베이스 리전) 및 Supabase와 하위처리자가 운영하는 지역":
      "日本（东京数据库区域）以及Supabase及其子处理者运营所在地区",
    "계정 유지 기간 또는 이용자의 삭제 요청 시까지. 계약 종료 시 공급자 계약에 따른 삭제 절차 적용":
      "保存至账户删除或用户提出删除请求。合同终止时，按照服务商合同规定的删除程序处理。",
    "미국(주요 처리 시설) 및 요청이 전달되는 Vercel 글로벌 CDN·하위처리자 지역":
      "美国（主要处理设施）以及请求所经过的Vercel全球CDN和子处理者所在地区",
    "현재 Hobby 플랜에서 운영자가 조회할 수 있는 런타임 로그는 최대 1시간. 배포된 정적 파일은 배포 유지 기간, 그 밖의 정보는 Vercel의 계약·개인정보 처리 기준과 법적 의무에 필요한 기간":
      "在当前Hobby套餐中，运营者可查的运行时日志最长为1小时。已部署的静态文件在部署存续期间保留；其他信息依Vercel合同与隐私处理标准以及履行法律义务所需期间处理。",
    "미국 및 Google 데이터센터 운영 지역":
      "美国及Google运营数据中心的地区",
    "Google 계정과 개인정보 처리방침의 데이터 유형별 보유 기준에 따름. Molip 계정에서 받은 로그인 정보는 계정 삭제 시 삭제":
      "按照Google账户及其隐私政策针对各类数据规定的保存标准处理。Molip收到的登录信息将在Molip账户删除时删除。",
    "미국 및 OpenAI와 하위처리자가 운영하는 지역":
      "美国以及OpenAI及其子处理者运营所在地区",
    "Molip 인증 코드는 일회성 교환에 사용. OpenAI 측 접근·갱신 토큰은 연결 해제·만료·철회 시까지, 사용자 입력과 Action 요청·응답은 ChatGPT 설정과 OpenAI 보유 기준에 따라 처리되며 법적 의무 이행 기간은 예외":
      "Molip授权代码仅用于一次性交换。OpenAI侧的访问令牌和刷新令牌处理至连接解除、到期或撤销；用户输入及Action请求与响应依ChatGPT设置和OpenAI保存标准处理，但履行法律义务所需期间除外。",
    "오류 모니터링: 이메일·식별자를 제거한 오류 종류와 메시지, 코드 위치, 요청 ID, 쿼리 문자열을 뺀 화면 경로, 브라우저·기기 정보, 전송 과정에서 확인되는 IP 주소. 오류가 발생한 경우에만 전송":
      "错误监控：已移除电子邮件和标识符的错误类型与消息、代码位置、请求ID、不含查询字符串的页面路径、浏览器与设备信息，以及传输过程中可见的IP地址。仅在发生错误时发送",
    "미국(Sentry US 리전)": "美国（Sentry美国区域）",
    "현재 플랜 기준 30일 보관한 뒤 Sentry의 보유 기준에 따라 삭제":
      "按当前套餐保存30天，之后依照Sentry的保存标准删除",
    "데이터베이스 백업의 생성·복원 시험·보관: 계정, 서비스 데이터와 기술 정보를 담은 데이터베이스 전체 사본. 백업 작업이 실행되는 동안에만 평문으로 처리하고 암호화해 보관":
      "数据库备份的创建、恢复测试与保管：包含账户、服务数据和技术信息的整个数据库副本。仅在备份作业运行期间以明文处理，并以加密形式保管",
    "미국 및 GitHub와 하위처리자가 운영하는 지역":
      "美国以及GitHub及其子处理者运营所在地区",
    "백업 생성일로부터 7일 뒤 자동 삭제":
      "自备份创建之日起7天后自动删除",
    "Vercel·Supabase와 Google 처리는 Molip 웹 서비스 제공에 필수이며, Google 인증을 거부하면 가입하거나 로그인할 수 없습니다. Sentry와 GitHub 처리는 오류 대응과 데이터 복구 등 안정적인 운영에 필요합니다. OpenAI 처리는 이용자가 ChatGPT의 Molip Roadmap GPT와 OAuth Action을 선택해 연결·실행할 때만 발생하며 웹앱 이용에는 필수가 아닙니다. 이용자는 Molip 계정과 저장 내용을 삭제하고 Google 계정 설정에서 Molip 연결을 해제할 수 있습니다. Molip 설정에서 GPT 연결을 해제하면 Molip 측 Action 승인과 토큰이 철회되며, ChatGPT의 연결 관리에서도 Molip 연결을 해제하면 OpenAI 측 이후 Action 호출과 토큰 사용을 중단할 수 있습니다.":
      "Vercel、Supabase与Google的处理是提供Molip Web服务所必需的；若拒绝Google认证，将无法注册或登录。Sentry与GitHub的处理是应对错误和恢复数据等稳定运营所必需的。OpenAI处理仅在用户选择连接并运行ChatGPT中的Molip Roadmap GPT及OAuth Action时发生，并非使用Web应用的必需条件。用户可以删除Molip账户和已保存内容，并在Google账户设置中解除Molip连接。在Molip设置中解除GPT连接会撤销Molip侧的Action授权与令牌；同时在ChatGPT的连接管理中解除连接，可停止OpenAI侧后续Action调用与令牌使用。",
    "보유 기간이 끝난 데이터는 복구하기 어려운 방식으로 삭제합니다. 운영 데이터는 사용자별 접근통제, 인증 토큰 검증, 입력 검증, 전송 암호화와 최소 권한으로 보호합니다. 데이터베이스 백업은 암호화한 상태로만 보관하고 복호화 키는 운영자만 오프라인으로 보관하며, 법적 보존 또는 보안 조사 자료는 일반 서비스 데이터와 분리합니다.":
      "保存期限结束后，数据将以难以恢复的方式删除。生产数据通过用户级访问控制、认证令牌和输入验证、传输加密及最小权限原则保护。数据库备份仅以加密形式保管，解密密钥仅由运营者离线保管；依法留存或用于安全调查的资料将与一般服务数据分离。",
    "서비스 운영자는": "服务运营者为",
    "이며 공식 서비스 주소는": "，官方网站为",
    "서비스 이용 전 만 14세 이상임을 확인하고, 적용되는 이용약관에 동의하며 개인정보 처리방침을 확인해야 합니다. 동의한 문서 버전과 시각은 계정에 기록됩니다.":
      "使用服务前，用户须确认已满14周岁，同意适用的服务条款，并确认已阅读隐私政策。所同意文件的版本与时间将记录在账户中。",
    "이용자는 설정에서 언제든 계정을 삭제할 수 있으며, 보안을 위해 최근 로그인이 필요할 수 있습니다. 계정 삭제 시 운영 데이터베이스의 계정과 서비스 데이터는 즉시 삭제됩니다. 삭제 전에 만든 암호화 백업 사본에는 그 사본의 생성일로부터 최대 7일 동안 남아 있다가 자동 삭제됩니다. 개별적으로 삭제한 프로젝트·할 일의 내용과 연결된 집중 기록은 즉시 삭제하며, 내용이 없는 최소 삭제 처리 식별자만 삭제일로부터 최대 30일 보관합니다. 법률상 보존 또는 보안 조사가 필요한 정보만 분리 보관할 수 있습니다.":
      "用户可随时在设置中删除账户；为保障安全，可能需要近期重新登录。账户与服务数据将立即从生产数据库中删除。删除前创建的加密备份副本会自该副本创建之日起保留最长7天，随后自动删除。单独删除的项目、待办内容及其关联专注记录将立即删除，仅将不含内容的最小删除处理标识符自删除日起保留最长30天。依法保存或安全调查所需的信息可被单独保存。",
    "몰입은 할 일과 집중 기능에 필요한 정보만 처리합니다. 광고, 분석, AI 학습 또는 결제를 위해 이용자 정보를 수집하지 않습니다.":
      "Molip仅处理待办与专注功能所需的信息。我们不会为广告、分析、AI训练或支付而收集用户信息。",
    "1. 개인정보처리자": "1. 个人信息处理者",
    "운영자": "运营者",
    "개인정보 문의": "隐私咨询",
    "서비스 문의": "服务咨询",
    "고객지원 이메일": "客服邮箱",
    "2. 처리하는 정보와 이용 목적": "2. 处理的信息及用途",
    "구분": "类别",
    "처리 정보": "信息",
    "목적": "目的",
    "계정": "账户",
    "Google 계정 식별자, 이메일, 이름·프로필 이미지 등 Google 인증 응답의 기본 프로필 정보, Molip 사용자 식별자, 로그인 제공자, 시간대, 선택한 언어, 동의한 법적 문서 버전과 시각. Google 계정 인증은 가입과 로그인에 필수이며, Molip은 비밀번호를 수집하거나 저장하지 않습니다.":
      "我们会处理Google认证响应中的Google账户标识符、邮箱、姓名、头像等基本资料，以及Molip用户标识符、登录服务商、时区、所选语言和已同意法律文件的版本与时间。使用Google账户认证是注册和登录的必要条件。Molip不收集或存储密码。",
    "가입, 인증, 계정 설정과 기기 간 동기화":
      "注册、身份验证、账户设置及跨设备同步",
    "할 일": "待办",
    "프로젝트, 제목, 메모, 우선순위, 일정, 시작·종료 시각, 소요 시간, 반복·알림 설정, 완료·삭제 시각. 현재 웹 버전은 알림 설정만 저장하며 알림을 발송하지 않습니다.":
      "项目、标题、备注、优先级、日程、开始与结束时间、时长、重复与提醒设置、完成与删除时间。当前 Web 版本仅保存提醒设置，不发送提醒。",
    "할 일의 저장, 표시, 알림 설정과 동기화":
      "保存、显示并同步待办及提醒设置",
    "집중 기록": "专注记录",
    "타이머 상태, 시작·일시정지·재개·종료 시각, 집중 구간과 누적 시간":
      "计时器状态，开始、暂停、继续与结束时间，专注区间及累计时长",
    "타이머 동기화와 집중 기록 제공": "同步计时器并提供专注记录",
    "기술 정보": "技术信息",
    "인증 세션, 중복 요청 방지 키, 요청 ID, 일방향 요청 지문(해시), 최대 24시간 보관하는 응답 캐시, IP 주소, 브라우저·기기 정보, 접속·오류·보안 기록. 프로젝트나 할 일을 삭제하면 프로젝트 이름·색상 또는 할 일 내용은 즉시 제거되고, 중복 처리 방지를 위한 요청 ID·일방향 요청 지문(해시)·내용 없는 재실행 표식만 삭제 후 최대 24시간 남을 수 있습니다.":
      "认证会话、防重复请求密钥、请求ID、单向请求指纹（哈希）、最长保留24小时的响应缓存、IP地址、浏览器与设备信息、访问、错误与安全日志。删除项目或待办后，项目名称和颜色或待办内容会立即移除；为防止重复处理，只有请求ID、单向请求指纹（哈希）和不含内容的重放标记可能在删除后继续保留最长24小时。",
    "로그인 유지, 중복 처리 방지, 보안과 장애 대응":
      "保持登录、防止重复处理、保障安全并处理故障",
    "할 일과 메모는 자유 입력란입니다. 건강·금융·신분증 번호 등 불필요한 민감정보는 입력하지 마세요.":
      "待办与备注为自由输入栏。请勿填写健康、金融、身份证件号码等不必要的敏感信息。",
    "운영자는 이미 저장된 정보로 가입 수, 활성 이용자 수, 집중 세션 수처럼 개인을 식별할 수 없는 집계 수치만 산출해 서비스 운영에 참고하며, 이를 위해 정보를 추가로 수집하거나 개인별 이용 행태를 분석하지 않습니다.":
      "运营者仅利用已保存的信息计算注册数、活跃用户数、专注会话数等无法识别个人的汇总数值，作为服务运营的参考，不会为此额外收集信息，也不会分析个人的使用行为。",
    "3. 처리 근거와 수집 방법": "3. 处理依据与收集方式",
    "계정·할 일·집중 정보는 이용자가 가입하거나 기능을 사용할 때 직접 입력 또는 생성됩니다.":
      "账户、待办与专注信息由用户在注册或使用功能时输入或生成。",
    "핵심 정보는 서비스 계약의 체결·이행을 위해, 보안 기록은 안전한 운영과 정당한 이익을 위해 필요한 범위에서 처리합니다.":
      "核心信息在订立与履行服务合同所需范围内处理；安全记录在安全运营与合法利益所需范围内处理。",
    "별도 동의가 법적으로 필요한 선택 기능은 목적과 항목을 먼저 알리고 동의를 받습니다.":
      "可选功能依法需要单独同意时，我们会先说明目的与信息项目，再征得同意。",
    "4. 보유 및 파기 기간": "4. 保存与删除期限",
    "보유 기간": "保存期限",
    "계정과 서비스 데이터": "账户与服务数据",
    "계정 유지 기간. 설정에서 계정을 삭제하면 운영 데이터베이스의 계정·프로젝트·할 일·집중 기록을 즉시 삭제합니다.":
      "账户存续期间。在设置中删除账户后，将立即从生产数据库中删除账户、项目、待办及专注记录。",
    "삭제한 할 일의 내용과 연결된 집중 기록":
      "已删除待办的内容及关联专注记录",
    "일반 화면에서 제거하는 즉시 삭제":
      "从常规页面移除时立即删除",
    "최소 삭제 처리 식별자": "最小删除处理标识符",
    "삭제일로부터 최대 30일": "自删除日起最长 30 天",
    "중복 요청 방지 기록": "防重复请求记录",
    "24시간 동안 유효하며 만료 후 시간별 정리 작업의 제한된 배치에서 삭제":
      "有效期为24小时，过期后由每小时清理任务的有限批次删除",
    "Molip OAuth 브로커 기록": "Molip OAuth代理记录",
    "인증 요청은 최대 10분, 접근 토큰은 최대 1시간, 갱신 토큰과 승인 기록은 최대 30일. 인증 코드와 접근 토큰은 사용·만료·철회 시 사용할 수 없게 하고, 사용 완료된 갱신 토큰 해시는 재사용 탐지를 위해 토큰 패밀리 만료까지 최대 30일 보관한 뒤 시간별 제한 배치에서 삭제":
      "授权请求最长10分钟，访问令牌最长1小时，刷新令牌与授权记录最长30天。授权代码与访问令牌在使用、到期或撤销后即无法使用。已使用刷新令牌的哈希为检测重放而保留至令牌族到期，最长30天，随后由每小时执行的有限批次删除。",
    "브라우저의 저장 전 복구본": "浏览器内未保存的恢复副本",
    "마지막 사용자 변경 후 30일 동안만 복구에 사용하며, 저장·직접 폐기 시 또는 만료 후 앱을 다음에 실행할 때 삭제":
      "仅在用户最后一次编辑后的30天内用于恢复；保存、主动丢弃时，或过期后下次运行应用时删除",
    "인프라 접속·오류·보안 기록": "基础设施访问、错误与安全记录",
    "데이터베이스 백업 사본": "数据库备份副本",
    "법령상 보존 의무나 분쟁·보안 조사를 위한 보존이 필요한 경우 해당 정보만 다른 데이터와 분리해 필요한 기간 동안 보관한 뒤 삭제합니다. 활성 계정의 할 일은 이용자의 의사 없이 일괄 삭제하지 않습니다.":
      "依法需要保存，或因争议、安全调查需要保存时，仅隔离保存必要信息，并在必要期限结束后删除。我们不会违背用户意愿批量删除活跃账户中的待办。",
    "5. 처리위탁과 국외 이전": "5. 委托处理与跨境传输",
    "사업자": "服务商",
    "역할과 처리 정보": "角色与处理信息",
    "인증, 데이터베이스와 API 운영: 계정, 서비스 데이터와 기술 정보":
      "身份验证、数据库与API运营：账户、服务数据与技术信息",
    "웹 애플리케이션 호스팅, CDN 전송과 Molip API 역방향 프록시: IP 주소, HTTP 요청 정보, 브라우저·기기 정보, 구조화된 Action 요청·응답, Molip OAuth 인증 코드·접근 토큰·갱신 토큰, 접속·오류·보안 기록":
      "Web应用托管、CDN传输及Molip API反向代理：IP地址、HTTP请求信息、浏览器与设备信息、结构化Action请求与响应、Molip OAuth授权代码、访问令牌与刷新令牌，以及访问、错误与安全日志",
    "필수 Google 로그인: Google이 승인 화면에 표시한 계정 정보와 인증 응답":
      "必要的Google登录：Google授权页面显示的账户信息与认证响应",
    "선택적 ChatGPT·GPT Action OAuth 클라이언트: ChatGPT 사용자 입력, 구조화된 Action 요청·응답, Molip OAuth 인증 코드·접근 토큰·갱신 토큰":
      "可选的ChatGPT与GPT Action OAuth客户端：ChatGPT用户输入、结构化Action请求与响应，以及Molip OAuth授权代码、访问令牌和刷新令牌",
    "6. 제공, 광고와 AI": "6. 提供、广告与AI",
    "7. 브라우저 저장 정보와 이용자 기기": "7. 浏览器存储与用户设备",
    "브라우저에는 로그인 유지를 위한 인증 세션, 선택 언어와 저장 전 할 일 복구본이 저장될 수 있습니다. 사이트 데이터를 삭제하면 로그아웃되거나 저장 전 변경을 복구하지 못할 수 있습니다. 현재 광고·분석 쿠키는 사용하지 않습니다.":
      "浏览器可能保存用于保持登录的认证会话、所选语言及未保存待办的恢复副本。清除网站数据可能会退出登录或无法恢复未保存的更改。目前不使用广告或分析Cookie。",
    "8. 이용자의 권리": "8. 用户权利",
    "이용자는 설정과 할 일 화면에서 정보의 열람·정정·삭제, 언어·시간대 변경, 로그아웃을 할 수 있습니다. 설정의 GPT 연결 해제 기능으로 Molip 측 Action 승인을 철회할 수 있고, 계정 삭제 기능을 통해 탈퇴와 동의 철회를 요청할 수 있습니다. 그 밖의 열람·처리정지·이의 제기 요청은 개인정보 이메일로 접수할 수 있습니다. 현지 법률이 더 넓은 권리를 보장하면 그 권리가 우선합니다.":
      "用户可在设置与待办页面查看、更正、删除信息，修改语言与时区并退出登录。可通过设置中的GPT连接解除功能撤销Molip侧Action授权，并通过删除账户功能注销与撤回同意。其他查阅、限制处理或异议请求可发送至隐私邮箱。当地法律提供更广泛权利的，以当地权利为准。",
    "9. 파기와 안전성 확보": "9. 删除与安全措施",
    "10. 아동의 개인정보": "10. 儿童个人信息",
    "몰입은 만 14세 미만의 가입을 허용하지 않습니다. 만 14세 미만 이용자의 정보가 확인되면 계정을 중지하고 필요한 확인 후 삭제합니다. 거주 국가가 더 높은 최소 연령을 정하면 그 기준이 적용됩니다.":
      "Molip不允许未满14周岁的用户注册。如确认账户属于未满14周岁的用户，我们将暂停账户并在必要核实后删除信息。居住国规定更高最低年龄的，适用该标准。",
    "11. 문의와 권리 구제": "11. 联系与救济",
    "로 권리 요청이나 불만을 보낼 수 있습니다. 운영자는 본인 확인에 필요한 최소 정보만 요청하고 적용 법률의 기한 안에 답변합니다. 이용자는 거주 지역의 개인정보 감독기관에도 도움을 요청할 수 있습니다.":
      "可用于提交权利请求或投诉。运营者仅要求核实身份所需的最少信息，并在适用法律规定的期限内答复。用户也可向居住地的个人信息监管机构寻求帮助。",
    "12. 방침의 변경과 언어": "12. 政策变更与语言",
    "방침을 바꾸면 시행 전에 서비스에서 알립니다. 권리에 중대한 영향을 주는 변경은 충분한 기간을 두고 안내합니다. 한국어·영어·일본어·중국어 간 의미를 일치시키며, 번역 차이가 있더라도 이용자 거주지의 강행 법률상 권리는 제한되지 않습니다. 중국어 제공만으로 중국 본토를 별도 출시 지역으로 의미하지 않습니다.":
      "政策变更将在生效前通过服务告知；对权利有重大影响的变更将提前充分通知。韩语、英语、日语与中文版本保持含义一致，翻译差异不限制用户居住地强制性法律赋予的权利。仅提供中文版本不代表在中国大陆单独上线。",
    "다른 법적 문서": "其他法律文件",
    "함께 확인해 주세요": "另请阅读",
    "이용약관 보기": "查看服务条款",
    "서비스 이용약관": "服务条款",
    "이 약관은 무료 할 일·집중 서비스 몰입의 이용 조건과 운영자와 이용자의 권리·책임을 정합니다.":
      "本条款规定免费待办与专注服务Molip的使用条件，以及运营者和用户的权利与责任。",
    "1. 운영자와 적용 범위": "1. 运营者与适用范围",
    "2. 제공하는 서비스": "2. 服务内容",
    "Google 계정을 통한 필수 로그인과 인증":
      "通过Google账户进行必要的登录与认证",
    "프로젝트, 할 일, 일정, 반복과 알림 설정의 관리·동기화. 현재 웹 버전은 알림을 발송하지 않습니다.":
      "管理与同步项目、待办、日程、重复及提醒设置。当前 Web 版本不发送提醒。",
    "집중 타이머와 일간·주간·월간 집중 기록":
      "专注计时器与每日、每周、每月专注记录",
    "3. 가입과 계정": "3. 注册与账户",
    "이용자는 만 14세 이상이며 거주지 법률상 서비스를 이용할 수 있어야 합니다.":
      "用户须年满14周岁，并依据居住地法律具备使用本服务的资格。",
    "정확한 계정 정보를 사용하고 로그인 수단을 안전하게 관리해야 합니다.":
      "用户应使用准确的账户信息并妥善保管登录方式。",
    "계정의 무단 사용을 발견하면 고객지원 이메일로 알려야 합니다.":
      "发现账户被未经授权使用时，应通过客服邮箱通知我们。",
    "4. 이용자 데이터와 권리": "4. 用户数据与权利",
    "프로젝트명, 할 일과 메모 등 이용자가 입력한 내용의 권리는 이용자에게 유지됩니다. 이용자는 몰입에 해당 내용을 저장·동기화·표시하고 알림 설정을 저장하며 장애와 보안 문제를 처리하는 데 필요한 범위의 권한만 부여합니다. 몰입은 이를 광고나 AI 학습에 사용하지 않습니다.":
      "项目名、待办、备注等用户输入内容的权利仍归用户所有。用户仅授予 Molip 为保存、同步、显示内容、保存提醒设置以及处理故障与安全问题所必需的权限。Molip 不会将其用于广告或 AI 训练。",
    "5. 금지 행위": "5. 禁止行为",
    "타인의 계정이나 개인정보를 무단으로 이용하는 행위":
      "未经授权使用他人账户或个人信息",
    "서비스에 과도한 부하를 주거나 보안·접근통제를 우회하는 행위":
      "对服务造成过度负荷或绕过安全、访问控制",
    "불법 또는 타인의 권리를 침해하는 내용을 저장하는 행위":
      "存储违法或侵犯他人权利的内容",
    "악성 코드, 자동화된 공격 또는 서비스 운영을 방해하는 행위":
      "使用恶意代码、自动化攻击或其他方式妨碍服务运营",
    "6. 변경, 점검과 중단": "6. 变更、维护与中断",
    "운영자는 보안, 안정성, 법령 준수 또는 기능 개선을 위해 서비스를 변경하거나 잠시 중단할 수 있습니다. 중요한 영향이 있으면 가능한 범위에서 이유와 일정을 미리 알리고, 긴급한 장애·보안 사고는 복구 후 지체 없이 알립니다.":
      "运营者可因安全、稳定、遵守法律或功能改进而变更或暂时中断服务。如有重大影响，将在可行范围内提前告知原因与安排；紧急故障或安全事件将在恢复后及时通知。",
    "7. 타이머와 알림 설정의 한계": "7. 计时器与提醒设置的限制",
    "현재 웹 버전은 알림 설정을 저장하지만 알림을 발송하지 않습니다. 타이머와 향후 제공될 수 있는 알림은 네트워크, 브라우저의 백그라운드 제한, 기기 설정과 외부 서비스 상태에 따라 늦거나 누락될 수 있습니다. 생명·안전, 의료, 법적 기한처럼 실패 시 중대한 피해가 생기는 용도의 유일한 수단으로 사용해서는 안 됩니다.":
      "当前 Web 版本会保存提醒设置，但不发送提醒。计时器及未来可能提供的提醒可能因网络、浏览器后台限制、设备设置或外部服务状态而延迟或遗漏。请勿将其作为生命安全、医疗、法律期限等一旦失败可能造成重大损害用途的唯一手段。",
    "8. 이용 종료와 계정 삭제": "8. 终止使用与删除账户",
    "중대한 약관 위반이나 보안 위험이 있으면 이용을 제한할 수 있습니다. 가능한 경우 사유와 이의 제기 방법을 알리며, 긴급 위험은 먼저 제한한 뒤 안내할 수 있습니다.":
      "发生重大条款违反或安全风险时，我们可限制使用。可行时会告知理由与申诉方式；紧急风险可先行限制后再通知。",
    "9. 책임과 법정 권리": "9. 责任与法定权利",
    "운영자와 이용자는 자신의 귀책 사유로 생긴 직접 손해에 대해 적용 법률이 정한 범위에서 책임을 집니다. 이 약관은 운영자의 고의·중대한 과실에 대한 책임, 생명·신체 손해 또는 법률상 배제할 수 없는 소비자 권리를 제한하지 않습니다.":
      "运营者与用户对因自身过错造成的直接损失，在适用法律规定范围内承担责任。本条款不限制运营者故意或重大过失的责任、生命身体损害责任或法律不得排除的消费者权利。",
    "10. 약관 변경": "10. 条款变更",
    "일반적인 변경은 시행 7일 전, 이용자에게 불리하거나 중요한 변경은 시행 30일 전에 적용일과 이유를 알립니다. 법률상 별도 동의가 필요한 변경은 동의를 받습니다. 시행 전에 계정을 삭제해 이용을 종료할 수 있습니다.":
      "一般变更至少在生效前7天告知生效日期与理由；对用户不利或重大的变更至少提前30天告知。法律要求另行同意时将征得同意。用户可在生效前删除账户并终止使用。",
    "11. 문의, 준거법과 분쟁 해결": "11. 联系、适用法律与争议解决",
    "로 문의할 수 있습니다. 이 약관에는 대한민국 법률을 적용하고 분쟁은 민사소송법상 관할 법원에서 해결합니다. 다만 이용자 거주지의 소비자보호·개인정보보호 강행 법률이 더 유리한 권리를 보장하면 그 권리가 우선합니다.":
      "可用于服务咨询。本条款适用大韩民国法律，争议由韩国民事诉讼法规定的有管辖权法院解决。但用户居住地消费者保护或个人信息保护强制性法律提供更有利权利的，以该权利为准。",
    "12. 언어": "12. 语言",
    "네 언어 문서는 같은 의미로 관리합니다. 해석 차이가 있으면 한국어본을 참고하되, 그로 인해 적용 법률상 이용자의 권리가 제한되지는 않습니다. 중국어 문서 제공은 중국 본토에서의 별도 출시를 의미하지 않습니다.":
      "四种语言文件保持含义一致。如有解释差异，可参考韩语版本，但不因此限制适用法律赋予用户的权利。提供中文文件不代表在中国大陆单独上线。",
    "개인정보 처리방침 보기": "查看隐私政策",
    "고객지원 · 몰입": "支持 · Molip",
    "고객지원": "支持",
    "1. 연락 방법": "1. 联系方式",
    "2. 지원 범위": "2. 支持范围",
    "몰입 웹 서비스의 가입, 계정, 할 일과 집중 기능":
      "Molip Web服务的注册、账户、待办和专注功能",
    "개인정보 권리 요청, 개인정보 처리방침과 이용약관 문의":
      "个人信息权利请求以及隐私政策和使用条款咨询",
    "접근성 문제, 보안 우려와 서비스 오류 제보":
      "无障碍问题、安全疑虑和服务错误报告",
    "3. 안전하게 문의하기": "3. 安全咨询",
    "제품 이름, 사용 환경, 발생 시각, 문제를 재현하는 단계와 민감정보를 제거한 화면 설명을 보내 주세요. 비밀번호, 일회용 인증 코드, API 키, 결제 정보, 신분증 번호 또는 전체 ChatGPT 대화 내용을 보내지 마세요. 문의는 확인 후 가능한 범위에서 답변합니다.":
      "请提供产品名称、使用环境、发生时间、复现步骤，以及已移除敏感信息的页面说明。请勿发送密码、一次性验证码、API密钥、支付信息、身份证件号码或完整ChatGPT对话。我们会审核咨询并在合理可行范围内回复。",
    "몰입 웹 서비스, Molip Roadmap Codex 플러그인과 GPT Store Action의 지원 방법을 안내합니다.":
      "说明如何获得Molip Web服务、Molip Roadmap Codex插件和GPT Store Action的支持。",
    "GPT Store Action 저장": "GPT Store Action保存",
    "저장 요청 ID, 프로젝트 이름·색상, 로드맵 단계의 제목·설명·시작일·목표일, 할 일의 제목·메모·예상 소요시간·우선순위·예정일. 이 정보는 이용자가 저장을 명시적으로 확인하고 Molip OAuth로 계정 연결을 승인한 요청에 한해 ChatGPT에서 Molip으로 전송됩니다.":
      "保存请求ID、项目名称与颜色、路线图阶段的标题、说明、开始日期与目标日期，以及待办的标题、备注、预计用时、优先级与计划日期。仅当用户明确确认保存并通过Molip OAuth授权连接账户时，这些信息才会从ChatGPT发送至Molip。",
    "확인한 로드맵을 인증된 Molip 계정에 저장하고 중복 저장 방지":
      "将已确认的路线图保存至已认证的Molip账户并防止重复保存",
    "GPT Store Action 저장 정보는 이용자가 ChatGPT에서 저장 내용을 확인하고 Molip OAuth 연결과 저장을 승인할 때 ChatGPT로부터 수집됩니다.":
      "当用户在ChatGPT中查看保存内容并授权Molip OAuth连接及保存时，GPT Store Action保存信息将从ChatGPT收集。",
    "Molip 웹앱에 이미 저장된 계정·프로젝트·할 일·로드맵·집중 데이터는 이용자의 별도 요청 없이 GPT 또는 다른 AI 모델로 전송되지 않습니다. Molip은 웹앱 데이터나 GPT Store Action으로 받은 정보를 광고, 이용 행태 분석 또는 AI 학습에 사용하지 않습니다. GPT Store Action을 통한 저장은 아래 6-2항에 따라 이용자가 요청하고 승인한 경우에만 처리합니다. 법률상 의무가 있거나 이용자가 별도로 요청·동의한 경우를 제외하고 다른 제3자에게 제공하지 않습니다.":
      "已保存在Molip Web应用中的账户、项目、待办、路线图与专注数据，不会在用户未另行请求的情况下发送至GPT或其他AI模型。Molip不会将Web应用数据或通过GPT Store Action收到的信息用于广告、行为分析或AI训练。通过GPT Store Action保存仅在用户依照下述第6-2节提出请求并授权时处理。除法律要求或用户另行请求、同意外，我们不会向其他第三方提供数据。",
    "6-1. Molip Roadmap Codex 플러그인":
      "6-1. Molip Roadmap Codex插件",
    "이 6-1항은 Codex 안에서 동작하는 Molip Roadmap skills-only 플러그인에만 적용됩니다. 이 플러그인은 아래 6-2항의 GPT Store Action과 별개이며, MCP 서버·Molip API·OAuth 또는 그 밖의 외부 처리 서버에 연결하지 않습니다.":
      "本第6-1节仅适用于在Codex内运行的Molip Roadmap skills-only插件。该插件与下述第6-2节的GPT Store Action彼此独立，不连接MCP服务器、Molip API、OAuth或其他外部处理服务器。",
    "Codex 플러그인 조항 시행일":
      "Codex插件条款生效日期",
    "Molip은 이용자가 Codex의 skills-only 플러그인에 제공하는 프롬프트·자료 또는 생성된 로드맵과 할 일 목록을 수신하지 않습니다.":
      "Molip不会接收用户向Codex的skills-only插件提供的提示词、资料或其生成的路线图与待办清单。",
    "Codex 안에서 이용자가 명시적으로 제공한 내용은 요청한 로드맵과 할 일 목록을 만드는 목적으로만 사용됩니다.":
      "在Codex内，用户明确提供的内容仅用于创建所请求的路线图与待办清单。",
    "Molip은 이 Codex 플러그인의 입력과 출력을 수신하지 않으므로 이를 제3자에게 제공하거나 보관하지 않습니다.":
      "由于Molip不接收此Codex插件的输入或输出，因此不会向第三方提供或保存这些内容。",
    "Codex에서의 처리와 보유에는 OpenAI의 적용되는 약관, 개인정보 처리방침, 이용자 설정과 데이터 제어가 적용됩니다. 이용자는 공유할 내용을 선택하고 플러그인 사용을 중단하거나 제거할 수 있습니다.":
      "Codex中的处理与保存受OpenAI适用条款、隐私政策、用户设置和数据控制约束。用户可选择分享内容，并可停止使用或移除插件。",
    "Codex 플러그인 개인정보 문의는 고객지원 이메일로 접수합니다. 비밀번호, 인증 코드, API 키나 불필요한 민감정보를 보내지 마세요.":
      "Codex插件隐私问题请发送至客服邮箱。请勿发送密码、验证码、API密钥或不必要的敏感信息。",
    "6-2. Molip Roadmap GPT Store Action":
      "6-2. Molip Roadmap GPT Store Action",
    "GPT Store에서 제공하는 별도의 Molip Roadmap GPT는 이용자가 생성된 계획을 확인하고 저장을 명시적으로 승인하며 Molip OAuth로 본인 계정 연결을 허용한 경우에만 확인 후 저장 Action을 호출합니다.":
      "GPT Store中另行提供的Molip Roadmap GPT仅在用户查看生成的计划、明确授权保存并允许通过Molip OAuth连接本人账户后，才会调用确认后保存Action。",
    "ChatGPT는 Action을 호출할 때 저장 요청 ID와 프로젝트, 로드맵 단계, 할 일 필드 중 저장에 필요한 값만 Molip으로 보냅니다. Molip은 이를 OAuth로 확인된 이용자의 Molip 계정에 저장합니다.":
      "ChatGPT调用Action时，仅向Molip发送保存请求ID，以及项目、路线图阶段和待办字段中保存所需的值。Molip将其保存到通过OAuth确认的用户Molip账户。",
    "OpenAI OpCo, LLC는 ChatGPT 및 GPT Action OAuth 클라이언트로서 이용자가 ChatGPT에 입력한 내용, Molip으로 보내는 구조화된 Action 요청과 Molip의 최소 응답, OpenAI의 GPT Action OAuth 콜백으로 전달되는 Molip 인증 코드 및 토큰 교환으로 받은 접근·갱신 토큰을 처리합니다.":
      "OpenAI OpCo, LLC作为ChatGPT及GPT Action的OAuth客户端，会处理用户在ChatGPT中输入的内容、发送至Molip的结构化Action请求与Molip的最小响应、传至OpenAI GPT Action OAuth回调地址的Molip授权代码，以及通过令牌交换取得的访问令牌和刷新令牌。",
    "Molip Action API는 저장 처리 시 계정 확인용 Molip OAuth 접근 토큰과 구조화된 Action 요청 본문을 받습니다. Molip의 OAuth 인증 서버는 인증 코드와 접근·갱신 토큰 교환을 처리하지만, Action API 자체는 인증 코드나 갱신 토큰을 받지 않습니다. Google 비밀번호·Google 접근 토큰·Google 인증 코드 등 Google 자격 증명과 Action 요청 본문 밖의 ChatGPT 대화 또는 전체 대화 기록도 Molip Action API로 전송되지 않습니다.":
      "Molip Action API在处理保存时接收用于确认账户的Molip OAuth访问令牌和结构化Action请求正文。Molip的OAuth授权服务器处理授权代码及访问令牌、刷新令牌的交换，但Action API本身不会接收授权代码或刷新令牌。Molip Action API不会接收Google密码、Google访问令牌、Google授权代码等Google凭据，也不会接收Action请求正文之外的ChatGPT消息或完整对话记录。",
    "이용자는 Molip에서 저장된 프로젝트와 할 일을 삭제하거나 계정을 삭제할 수 있습니다. Action으로 저장된 내용에는 이 방침의 계정·서비스 데이터 보유 및 삭제 기준이 동일하게 적용됩니다.":
      "用户可在Molip中删除已保存的项目和待办，或删除账户。通过Action保存的内容同样适用本政策中的账户与服务数据保存和删除标准。",
    "이용자는 Molip 설정의 GPT 연결 해제로 Molip 측 모든 Action 승인을 철회하고 활성 접근·갱신 토큰 해시와 아직 교환되지 않은 본인 승인 코드를 삭제할 수 있습니다. ChatGPT의 연결 관리에서도 Molip 연결을 해제하여 OpenAI 측 이후 Action 호출과 토큰 사용을 중단할 수 있습니다. OpenAI가 보유하는 사용자 입력·Action 요청·응답·OAuth 토큰의 삭제 시점은 OpenAI의 적용되는 설정과 보유 기준을 따릅니다. Molip은 인증 코드와 토큰 원문을 저장하지 않고 SHA-256 해시만 저장하며, 승인 기록에는 사용자·클라이언트·권한·시각 등 최소 정보만 남깁니다. 인증 코드는 1회 사용 즉시, 접근 토큰은 1시간 만료 또는 철회 시 사용할 수 없게 되고, 활성 갱신 토큰과 승인은 최대 30일 뒤 만료됩니다. 사용 완료된 갱신 토큰 해시는 탈취 토큰 재사용을 탐지하기 위해 해당 토큰 패밀리 만료 시점까지 최대 30일 보관하며, 보유기간이 끝난 기록은 시간별 제한 배치에서 삭제합니다. 법적 의무·보안 대응에 필요한 기록만 예외적으로 분리 보관될 수 있습니다.":
      "用户可在Molip设置中解除GPT连接，撤销Molip侧全部Action授权，并删除有效访问令牌、刷新令牌的哈希及本人尚未交换的授权代码。用户也可在ChatGPT的连接管理中解除Molip连接，以停止OpenAI侧后续Action调用与令牌使用。OpenAI所持用户输入、Action请求与响应以及OAuth令牌的删除时间，依OpenAI适用设置和保存标准处理。Molip不保存授权代码或令牌原文，仅保存SHA-256哈希；授权记录仅保留用户、客户端、权限与时间等最少信息。授权代码在一次使用后立即失效，访问令牌在一小时到期或撤销时失效，有效刷新令牌与授权最迟30天到期。已使用刷新令牌的哈希仅为检测被盗令牌重放而保留至该令牌族到期，最长30天；保存期结束后由每小时有限批次删除。履行法律义务或安全响应所需记录可例外单独保存。",
    "입니다. 이 약관은 Molip 웹 서비스, 공개된 Molip Roadmap Codex 플러그인과 Molip Roadmap GPT Store Action에 적용됩니다.":
      "。本条款适用于Molip Web服务、已公开的Molip Roadmap Codex插件和Molip Roadmap GPT Store Action。",
    "현재 Molip 웹앱과 Molip의 GPT Store Action은 Molip 이용료가 없고 결제 기능을 제공하지 않습니다. 다만 ChatGPT 이용 자격·구독료, 인터넷 접속료 등 제3자 비용은 각 제공자의 조건에 따릅니다. 유료 기능을 도입하는 경우 가격과 조건에 동의받기 전에는 Molip이 비용을 청구하지 않습니다.":
      "目前Molip Web应用和Molip的GPT Store Action不收取Molip使用费，也不提供支付功能。但ChatGPT使用资格或订阅费、网络接入费等第三方费用，依各提供商的条件执行。若Molip引入付费功能，在用户同意价格和条件前，Molip不会收费。",
    "2-1. Molip Roadmap Codex 플러그인":
      "2-1. Molip Roadmap Codex插件",
    "Molip Roadmap Codex 플러그인은 Codex에서 이용자의 입력을 바탕으로 계획 초안을 만드는 skills-only 보조 도구입니다. 이 플러그인은 Molip 계정에 할 일을 저장하거나, 알림·캘린더 일정을 만들거나, 외부 계정에 접근하지 않습니다. 생성된 계획은 의료·법률·금융 등 전문 자문이 아니며 이용자가 정확성과 적합성을 검토한 뒤 사용해야 합니다. 플러그인 사용에는 OpenAI의 적용되는 약관과 정책도 함께 적용됩니다.":
      "Molip Roadmap Codex插件是在Codex中根据用户输入创建计划草案的skills-only辅助工具。该插件不会把待办保存到Molip账户，不会创建提醒或日历事件，也不会访问外部账户。生成的计划不构成医疗、法律、金融或其他专业建议，用户应在使用前审查其准确性与适用性。插件使用还受OpenAI适用条款与政策约束。",
    "2-2. Molip Roadmap GPT Store Action":
      "2-2. Molip Roadmap GPT Store Action",
    "Molip Roadmap GPT Store Action은 이용자가 ChatGPT에서 생성된 계획을 검토하고 Molip 저장을 명시적으로 확인한 뒤 Molip OAuth로 본인 계정 연결을 승인한 경우에만 해당 계획을 인증된 Molip 계정에 저장합니다. Action이 저장 성공을 알리기 전에는 저장된 것으로 보아서는 안 됩니다. Action은 알림이나 캘린더 일정을 만들지 않습니다. 이용자는 Molip 설정에서 GPT 연결을 해제해 Molip 측 저장 권한과 활성 토큰을 철회할 수 있습니다. 생성된 계획의 정확성과 적합성은 이용자가 검토해야 하며, ChatGPT 사용에는 OpenAI의 약관과 정책이, Molip 저장에는 이 약관과 개인정보 처리방침이 적용됩니다.":
      "Molip Roadmap GPT Store Action仅在用户查看ChatGPT生成的计划、明确确认保存至Molip并通过Molip OAuth授权连接本人账户后，才会将该计划保存到已认证的Molip账户。在Action报告保存成功前，不应视为已经保存。Action不会创建提醒或日历事件。用户可在Molip设置中解除GPT连接，以撤销Molip侧保存权限与有效令牌。用户应审查生成计划的准确性与适用性。使用ChatGPT适用OpenAI的条款与政策，Molip中的保存适用本条款与隐私政策。",
    "Molip 웹 서비스, Molip Roadmap Codex 플러그인과 GPT Store Action에 관한 도움, 오류 제보, 개인정보와 약관 문의를 접수합니다.":
      "我们受理Molip Web服务、Molip Roadmap Codex插件和GPT Store Action的帮助请求、错误报告以及隐私和条款咨询。",
    "Molip Roadmap Codex 플러그인의 설치, 사용 방법과 결과 오류":
      "Molip Roadmap Codex插件的安装、使用方法和结果错误",
    "Molip Roadmap GPT Store Action의 OAuth 연결, 확인 후 저장과 결과 오류":
      "Molip Roadmap GPT Store Action的OAuth连接、确认后保存和结果错误",
    "본문으로 건너뛰기": "跳到主要内容",
  },
};
