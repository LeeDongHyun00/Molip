import type { MessageSegment } from "./types";

export const legalMessages: MessageSegment = {
  en: {
    "개인정보 처리방침 · 몰입": "Privacy Policy · Molip",
    "몰입이 처리하는 개인정보, 보유 기간과 이용자의 권리를 안내합니다.":
      "Learn what personal data Molip processes, how long it is retained, and what rights you have.",
    "서비스 이용약관 · 몰입": "Terms of Service · Molip",
    "몰입 무료 서비스의 이용 조건과 운영 원칙을 안내합니다.":
      "Learn the terms and operating principles of the free Molip service.",
    "공개 전 확인 필요": "Required before publication",
    "몰입 홈으로 이동": "Go to Molip home",
    "몰입": "Molip",
    "법적 문서": "Legal documents",
    "개인정보 처리방침": "Privacy Policy",
    "이용약관": "Terms of Service",
    "언어": "Language",
    "문서 언어 선택": "Select document language",
    "운영 정보를 채운 뒤 최종 공개해야 합니다.":
      "Complete the operator details before publication.",
    "이 검토본에는 운영자의 법적 명칭과 주소, 개인정보·고객지원 이메일, Supabase·OpenAI Sites·Google의 실제 계약 법인과 처리 리전, 로그·백업 보존 설정, 최종 시행일 확인이 남아 있습니다. 확인되지 않은 값은 임의로 기재하지 않았습니다.":
      "This review draft still requires confirmation of the operator’s legal name and address, privacy and support email addresses, the actual contracting entities and processing regions for Supabase, OpenAI Sites, and Google, log and backup retention settings, and the final effective date. No unverified value has been invented.",
    "해야 할 일은 선명하게. 집중은 조용하게.":
      "Clear tasks. Quiet focus.",
    "검토 기준일": "Reviewed on",
    "최종 수정일": "Last updated",
    "시행일": "Effective date",
    "공식 서비스": "Official service",
    "운영 국가": "Operating country",
    "대한민국": "South Korea",
    "사업장 주소": "Business address",
    "현재 별도 사업장 없이 개인이 운영하는 무료 서비스로 공개 주소를 두지 않습니다. 모든 문의와 권리 요청은 위 이메일로 접수합니다.":
      "This free service is operated by an individual without a separate business location, so no public address is provided. All inquiries and rights requests are accepted at the email above.",
    "Supabase Free 플랜의 API·데이터베이스 로그는 1일. OpenAI Sites는 접속 로그의 고정 보유 기간을 공개하지 않으며 호스팅 계약과 공급자 정책에 따라 처리":
      "Supabase Free plan API and database logs: 1 day. OpenAI Sites does not publish a fixed retention period for access logs; they are handled under the hosting agreement and provider policy.",
    "운영자가 별도 백업을 만들지 않으며, 현재 Supabase Free 플랜은 자동 백업과 PITR을 제공하지 않음":
      "The operator creates no separate backups, and the current Supabase Free plan includes neither automatic backups nor point-in-time recovery (PITR).",
    "서비스 제공을 위해 아래 사업자가 정보를 처리합니다. 이전은 이용자가 로그인하거나 서비스를 이용할 때 암호화된 네트워크를 통해 계속 발생합니다.":
      "The providers below process information to deliver the service. Transfers occur continuously over encrypted networks when you sign in or use the service.",
    "이전 국가·지역": "Transfer country or region",
    "보유 기준": "Retention basis",
    "일본(도쿄 리전), 싱가포르 및 공급자의 하위처리자 지역":
      "Japan (Tokyo region), Singapore, and provider subprocessor locations",
    "계정 유지 기간 또는 이용자의 삭제 요청 시까지. 계약 종료 시 공급자 계약에 따른 삭제 절차 적용":
      "Until the account is deleted or the user requests deletion. On contract termination, the provider's contractual deletion process applies.",
    "미국 및 OpenAI 하위처리자 지역. ChatGPT Sites는 고정 데이터 레지던시를 제공하지 않음":
      "United States and OpenAI subprocessor locations. ChatGPT Sites does not provide fixed data residency.",
    "호스팅 계약 기간과 종료 후 데이터 반환·삭제 및 법적 의무 이행에 필요한 기간":
      "For the hosting term and the period afterward needed to return or delete data and meet legal obligations.",
    "미국 및 Google 데이터센터 운영 지역":
      "United States and locations where Google operates data centers",
    "Google 계정과 개인정보 처리방침의 데이터 유형별 보유 기준에 따름. Molip 계정에서 받은 로그인 정보는 계정 삭제 시 삭제":
      "According to the retention rules for each data type in the Google account and Privacy Policy. Login information received by Molip is deleted when the Molip account is deleted.",
    "Supabase, OpenAI Sites와 Google의 처리는 서비스 제공에 필수입니다. Google 인증을 거부하면 가입하거나 로그인할 수 없습니다. 설정에서 Molip 계정을 삭제하고 Google 계정 설정에서 Molip 연결을 해제하여 이후 처리를 중단할 수 있습니다.":
      "Processing by Supabase, OpenAI Sites, and Google is required to provide the service. If you decline Google authentication, you cannot register or sign in. You can stop future processing by deleting your Molip account in Settings and disconnecting Molip in your Google Account settings.",
    "보유 기간이 끝난 데이터는 복구하기 어려운 방식으로 삭제합니다. 운영 데이터는 사용자별 접근통제, 인증 토큰 검증, 입력 검증, 전송 암호화와 최소 권한으로 보호합니다. 운영자는 별도 데이터베이스 백업을 만들지 않으며, 법적 보존 또는 보안 조사 자료는 일반 서비스 데이터와 분리합니다.":
      "Data is deleted in a manner designed to make recovery difficult when its retention period ends. Production data is protected through per-user access controls, authentication-token and input validation, encryption in transit, and least privilege. The operator creates no separate database backups, and any legally retained or security-investigation records are separated from ordinary service data.",
    "서비스 운영자는": "The service operator is",
    "이며 공식 서비스 주소는": ", and the official service URL is",
    "서비스 이용 전 만 14세 이상임을 확인하고, 적용되는 이용약관에 동의하며 개인정보 처리방침을 확인해야 합니다. 동의한 문서 버전과 시각은 계정에 기록됩니다.":
      "Before using the service, you must confirm that you are at least 14 years old, agree to the applicable Terms of Service, and acknowledge the Privacy Policy. The document versions and acceptance time are recorded on your account.",
    "이용자는 설정에서 언제든 계정을 삭제할 수 있으며, 보안을 위해 최근 로그인이 필요할 수 있습니다. 계정 삭제 시 운영 데이터베이스의 계정과 서비스 데이터는 즉시 삭제됩니다. 운영자는 별도 백업을 만들지 않고 현재 Supabase Free 플랜에는 자동 백업과 PITR이 없습니다. 개별적으로 삭제한 프로젝트·할 일의 내용과 연결된 집중 기록은 즉시 삭제하며, 내용이 없는 최소 삭제 처리 식별자만 삭제일로부터 최대 30일 보관합니다. 법률상 보존 또는 보안 조사가 필요한 정보만 분리 보관할 수 있습니다.":
      "You may delete your account at any time in Settings, and a recent sign-in may be required for security. Account and service data are deleted immediately from the production database. The operator creates no separate backups, and the current Supabase Free plan includes neither automatic backups nor PITR. When a project or task is deleted individually, its content and linked focus records are deleted immediately; only minimal content-free deletion identifiers are retained for up to 30 days after deletion. Information required by law or for a security investigation may be retained separately.",
    "몰입은 할 일과 집중 기능에 필요한 정보만 처리합니다. 광고, 분석, AI 학습 또는 결제를 위해 이용자 정보를 수집하지 않습니다.":
      "Molip processes only the information needed for tasks and focus features. We do not collect user information for advertising, analytics, AI training, or payments.",
    "1. 개인정보처리자": "1. Data controller",
    "운영자": "Operator",
    "법적 명칭과 주소": "Legal name and address",
    "개인정보 문의": "Privacy contact",
    "개인정보 담당 이메일": "Privacy email",
    "개인정보 문의 이메일": "Privacy email",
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
    "브라우저의 저장 전 복구본": "Unsaved browser recovery copies",
    "마지막 사용자 변경 후 30일 동안만 복구에 사용하며, 저장·직접 폐기 시 또는 만료 후 앱을 다음에 실행할 때 삭제":
      "Used for recovery for 30 days after the last user edit; deleted when saved or discarded, or the next time the app runs after expiry",
    "인프라 접속·오류·보안 기록":
      "Infrastructure access, error, and security logs",
    "최대 90일": "Up to 90 days",
    "삭제된 데이터의 백업 사본": "Backup copies of deleted data",
    "순환 백업에서 최대 30일": "Up to 30 days in rotating backups",
    "법령상 보존 의무나 분쟁·보안 조사를 위한 보존이 필요한 경우 해당 정보만 다른 데이터와 분리해 필요한 기간 동안 보관한 뒤 삭제합니다. 활성 계정의 할 일은 이용자의 의사 없이 일괄 삭제하지 않습니다.":
      "If retention is required by law or for a dispute or security investigation, only the necessary information is isolated, kept for the required period, and then deleted. We do not bulk-delete tasks from active accounts without the user’s direction.",
    "5. 처리위탁과 국외 이전": "5. Processors and international transfers",
    "서비스 제공을 위해 아래 사업자가 정보를 처리할 수 있습니다. 실제 계약 법인, 프로젝트 리전과 이전 국가를 확인한 뒤 최종 게시본에 반영해야 합니다.":
      "The providers below may process information to deliver the service. Their actual contracting entities, project regions, and transfer countries must be confirmed in the final published version.",
    "사업자": "Provider",
    "역할과 처리 정보": "Role and information processed",
    "확인할 정보": "Details to confirm",
    "인증, 데이터베이스와 API 운영: 계정, 서비스 데이터와 기술 정보":
      "Authentication, database, and API operations: account, service, and technical information",
    "계약 법인·프로젝트 리전": "Contracting entity and project region",
    "웹 애플리케이션 호스팅과 전송: IP, 브라우저·기기 및 접속 기록":
      "Web application hosting and delivery: IP, browser, device, and access records",
    "계약 법인·처리 리전": "Contracting entity and processing region",
    "필수 Google 로그인: Google이 승인 화면에 표시한 계정 정보와 인증 응답":
      "Required Google sign-in: account information shown on Google’s consent screen and authentication response",
    "계약·서비스 법인과 처리 지역":
      "Contracting/service entity and processing location",
    "국외 이전이 발생하면 적용 법률에 따라 이전받는 자, 국가, 항목, 목적, 시기·방법, 보유 기간, 법적 근거와 거부 방법을 알립니다. 필수 처리의 이전을 거부하면 계정 또는 해당 기능을 제공하지 못할 수 있습니다.":
      "Where an international transfer occurs, we disclose the recipient, country, data, purpose, timing and method, retention period, legal basis, and how to object as required by applicable law. Refusing a transfer essential to processing may prevent us from providing the account or feature.",
    "6. 제공, 광고와 AI": "6. Sharing, advertising, and AI",
    "GPT 기반 로드맵 설계는 현재 소개 화면의 미리보기이며 작동하는 서비스 기능이 아닙니다. 몰입은 개인정보나 할 일·로드맵·집중 내용을 GPT 또는 다른 AI 모델로 전송하거나 입력·학습에 사용하지 않고, 맞춤 광고나 이용 행태 분석을 위해서도 사용하지 않습니다. 법률상 의무가 있거나 이용자가 별도로 요청·동의한 경우를 제외하고 다른 제3자에게 제공하지 않습니다.":
      "GPT-based roadmap design is currently a preview on the introduction screen, not an operational service feature. Molip does not transmit personal data or task, roadmap, or focus content to GPT or any other AI model, use it as model input or training data, or use it for targeted advertising or behavioral analytics. We do not disclose it to other third parties unless required by law or separately requested or consented to by the user.",
    "7. 브라우저 저장 정보와 이용자 기기":
      "7. Browser storage and your device",
    "브라우저에는 로그인 유지를 위한 인증 세션, 선택 언어와 저장 전 할 일 복구본이 저장될 수 있습니다. 사이트 데이터를 삭제하면 로그아웃되거나 저장 전 변경을 복구하지 못할 수 있습니다. 현재 광고·분석 쿠키는 사용하지 않습니다.":
      "Your browser may store an authentication session to keep you signed in, your selected language, and an unsaved task recovery copy. Clearing site data may sign you out or prevent recovery of unsaved changes. We currently use no advertising or analytics cookies.",
    "8. 이용자의 권리": "8. Your rights",
    "이용자는 설정과 할 일 화면에서 정보의 열람·정정·삭제, 언어·시간대 변경, 로그아웃을 할 수 있습니다. 설정의 계정 삭제 기능을 통해 탈퇴와 동의 철회를 요청할 수 있고, 그 밖의 열람·처리정지·이의 제기 요청은 개인정보 이메일로 접수할 수 있습니다. 현지 법률이 더 넓은 권리를 보장하면 그 권리가 우선합니다.":
      "You can view, correct, or delete information, change your language and time zone, and sign out in Settings and the task screens. You may withdraw and close your account with Delete account in Settings, and send other access, restriction, or objection requests to the privacy email. Broader rights under your local law take priority.",
    "9. 파기와 안전성 확보": "9. Deletion and security",
    "보유 기간이 끝난 데이터는 복구하기 어려운 방식으로 삭제합니다. 운영 데이터는 사용자별 접근통제, 인증 토큰 검증, 입력 검증, 전송 암호화와 최소 권한으로 보호하며, 백업 사본은 순환 만료 때 삭제합니다. 법적 보존 또는 보안 조사 자료는 일반 서비스 데이터와 분리합니다.":
      "Data is deleted in a manner designed to prevent recovery when its retention period ends. Live data is protected through per-user access controls, authentication-token and input validation, encryption in transit, and least privilege. Backup copies are removed as they rotate out. Legal holds and security investigation material are separated from ordinary service data.",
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
    "서비스 운영자의 법적 명칭과 주소":
      "The service operator’s legal name and address",
    "입니다. 이 약관은 몰입 웹 서비스와 그 안에서 제공하는 기능에 적용됩니다.":
      ". These Terms apply to the Molip web service and its features.",
    "2. 제공하는 서비스": "2. Service",
    "Google 계정을 통한 필수 로그인과 인증":
      "Required sign-in and authentication with a Google Account",
    "프로젝트, 할 일, 일정, 반복과 알림 설정의 관리·동기화. 현재 웹 버전은 알림을 발송하지 않습니다.":
      "Managing and syncing projects, tasks, schedules, recurrence, and reminder settings. The current web version does not send reminders.",
    "집중 타이머와 일간·주간·월간 집중 기록":
      "Focus timer and daily, weekly, and monthly focus records",
    "현재 서비스는 무료이며 결제 기능을 제공하지 않습니다. 소개 화면의 GPT 기반 로드맵 설계는 미리보기이며 현재 서비스 기능이 아닙니다. 이용자가 입력한 계정·프로젝트·할 일·로드맵·집중 데이터는 GPT 또는 다른 AI 모델로 전송되지 않고 AI 입력·학습에 사용되지 않습니다. 유료 기능을 도입하는 경우 가격과 조건에 동의받기 전에는 비용을 청구하지 않습니다.":
      "The service is currently free and provides no payment features. GPT-based roadmap design on the introduction screen is a preview, not a current service feature. Account, project, task, roadmap, and focus data entered by users is not transmitted to GPT or any other AI model or used as AI input or training data. If paid features are introduced, we will not charge you before you agree to the price and terms.",
    "3. 가입과 계정": "3. Registration and accounts",
    "이용자는 만 14세 이상이며 거주지 법률상 서비스를 이용할 수 있어야 합니다.":
      "You must be at least 14 and legally able to use the service where you live.",
    "정확한 계정 정보를 사용하고 로그인 수단을 안전하게 관리해야 합니다.":
      "You must use accurate account information and keep your sign-in method secure.",
    "계정의 무단 사용을 발견하면 고객지원 이메일로 알려야 합니다.":
      "Notify the support email if you discover unauthorized use of your account.",
    "가입을 완료하면 이 약관과 개인정보 처리방침을 확인하고 동의한 것으로 봅니다.":
      "By completing registration, you confirm that you have reviewed and agreed to these Terms and the Privacy Policy.",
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
    "이용자는 설정에서 언제든 계정을 삭제할 수 있으며, 보안을 위해 최근 로그인이 필요할 수 있습니다. 계정 삭제 시 운영 데이터베이스의 계정과 서비스 데이터는 즉시 삭제되고, 백업 사본은 공개 전 확인된 공급자 설정의 순환 기간 후 삭제됩니다. 개별적으로 삭제한 할 일의 내용과 연결된 집중 기록은 즉시 삭제하며, 내용이 없는 최소 삭제 처리 식별자만 삭제일로부터 최대 30일 보관합니다. 법률상 보존 또는 보안 조사가 필요한 정보만 분리 보관할 수 있습니다.":
      "You may delete your account in Settings at any time, and a recent sign-in may be required for security. Account and service data are removed immediately from the live database. Backup copies are deleted after the provider’s rotating period, which must be verified before publication. Individually deleted task content and linked focus records are deleted immediately; only a content-free deletion-processing identifier is kept for up to 30 days from deletion. Information required by law or for a security investigation may be isolated and retained.",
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
    "몰입 웹 서비스와 Molip Roadmap 플러그인의 지원 방법을 안내합니다.":
      "Learn how to get support for the Molip web service and Molip Roadmap plugin.",
    "고객지원": "Support",
    "6-1. Molip Roadmap 플러그인": "6-1. Molip Roadmap plugin",
    "Molip Roadmap 조항 시행일": "Effective date for the Molip Roadmap terms",
    "Molip Roadmap은 ChatGPT 안에서 동작하는 skills-only 플러그인입니다. 이 플러그인은 MCP 서버나 그 밖의 Molip 외부 처리 서버를 운영하지 않습니다.":
      "Molip Roadmap is a skills-only plugin that runs inside ChatGPT. The plugin does not operate an MCP server or any other external Molip processing server.",
    "Molip은 이용자가 ChatGPT에서 플러그인에 제공하는 프롬프트·자료 또는 생성된 로드맵과 할 일 목록을 수신하지 않습니다.":
      "Molip does not receive the prompts or resources users provide to the plugin in ChatGPT, or the roadmaps and Todo lists it generates.",
    "ChatGPT 안에서 이용자가 명시적으로 제공한 내용은 요청한 로드맵과 할 일 목록을 만드는 목적으로만 사용됩니다.":
      "Within ChatGPT, content the user explicitly provides is used only to create the requested roadmap and Todo list.",
    "Molip은 플러그인 입력과 출력을 수신하지 않으므로 이를 제3자에게 제공하거나 보관하지 않습니다.":
      "Because Molip does not receive plugin inputs or outputs, Molip does not disclose them to third parties or retain them.",
    "ChatGPT의 처리와 보유에는 OpenAI의 적용되는 약관, 개인정보 처리방침, 이용자 설정과 데이터 제어가 적용됩니다. 이용자는 공유할 내용을 선택하고 플러그인 사용을 중단하거나 제거할 수 있습니다.":
      "ChatGPT processing and retention are governed by OpenAI's applicable terms, privacy policy, user settings, and data controls. Users choose what to share and may stop using or remove the plugin.",
    "플러그인 개인정보 문의는 고객지원 이메일로 접수합니다. 비밀번호, 인증 코드, API 키나 불필요한 민감정보를 보내지 마세요.":
      "Send plugin privacy questions to the support email. Do not send passwords, authentication codes, API keys, or unnecessary sensitive information.",
    "입니다. 이 약관은 몰입 웹 서비스와 공개된 Molip Roadmap 플러그인에 적용됩니다.":
      ". These Terms apply to the Molip web service and the published Molip Roadmap plugin.",
    "현재 몰입 웹 앱은 무료이며 결제 기능을 제공하지 않습니다. 유료 기능을 도입하는 경우 가격과 조건에 동의받기 전에는 비용을 청구하지 않습니다.":
      "The current Molip web app is free and provides no payment feature. If paid features are introduced, no charge will be made before the user agrees to the price and conditions.",
    "2-1. Molip Roadmap 플러그인": "2-1. Molip Roadmap plugin",
    "Molip Roadmap은 ChatGPT에서 이용자의 입력을 바탕으로 계획 초안을 만드는 skills-only 보조 도구입니다. Molip 계정에 할 일을 저장하거나, 알림·캘린더 일정을 만들거나, 외부 계정에 접근하지 않습니다. 생성된 계획은 의료·법률·금융 등 전문 자문이 아니며 이용자가 정확성과 적합성을 검토한 뒤 사용해야 합니다. 플러그인 사용에는 OpenAI의 적용되는 약관과 정책도 함께 적용됩니다.":
      "Molip Roadmap is a skills-only planning aid that creates draft plans from user input in ChatGPT. It does not save tasks to a Molip account, create reminders or calendar events, or access external accounts. Generated plans are not professional medical, legal, financial, or other advice and must be reviewed by the user for accuracy and suitability. OpenAI's applicable terms and policies also govern use of the plugin.",
    "몰입 웹 서비스와 Molip Roadmap 플러그인에 관한 도움, 오류 제보, 개인정보와 약관 문의를 접수합니다.":
      "We accept requests for help, bug reports, and privacy or terms questions about the Molip web service and Molip Roadmap plugin.",
    "1. 연락 방법": "1. Contact",
    "2. 지원 범위": "2. Support scope",
    "몰입 웹 서비스의 가입, 계정, 할 일과 집중 기능":
      "Registration, accounts, tasks, and focus features in the Molip web service",
    "Molip Roadmap 플러그인의 설치, 사용 방법과 결과 오류":
      "Installation, usage, and result errors for the Molip Roadmap plugin",
    "개인정보 권리 요청, 개인정보 처리방침과 이용약관 문의":
      "Privacy-rights requests and questions about the Privacy Policy or Terms",
    "접근성 문제, 보안 우려와 서비스 오류 제보":
      "Accessibility issues, security concerns, and service bug reports",
    "3. 안전하게 문의하기": "3. Contact us safely",
    "제품 이름, 사용 환경, 발생 시각, 문제를 재현하는 단계와 민감정보를 제거한 화면 설명을 보내 주세요. 비밀번호, 일회용 인증 코드, API 키, 결제 정보, 신분증 번호 또는 전체 ChatGPT 대화 내용을 보내지 마세요. 문의는 확인 후 가능한 범위에서 답변합니다.":
      "Send the product name, environment, time of occurrence, steps to reproduce, and a screen description with sensitive information removed. Do not send passwords, one-time authentication codes, API keys, payment information, government ID numbers, or full ChatGPT conversations. We review inquiries and respond where reasonably possible.",
    "본문으로 건너뛰기": "Skip to main content",
  },
  ja: {
    "개인정보 처리방침 · 몰입": "プライバシーポリシー · Molip",
    "몰입이 처리하는 개인정보, 보유 기간과 이용자의 권리를 안내합니다.":
      "Molipが取り扱う個人情報、保存期間、利用者の権利をご案内します。",
    "서비스 이용약관 · 몰입": "利用規約 · Molip",
    "몰입 무료 서비스의 이용 조건과 운영 원칙을 안내합니다.":
      "無料のMolipサービスの利用条件と運営方針をご案内します。",
    "공개 전 확인 필요": "公開前に確認が必要",
    "몰입 홈으로 이동": "Molipホームへ移動",
    "몰입": "Molip",
    "법적 문서": "法的文書",
    "개인정보 처리방침": "プライバシーポリシー",
    "이용약관": "利用規約",
    "언어": "言語",
    "문서 언어 선택": "文書の言語を選択",
    "운영 정보를 채운 뒤 최종 공개해야 합니다.":
      "運営者情報を入力してから最終公開してください。",
    "이 검토본에는 운영자의 법적 명칭과 주소, 개인정보·고객지원 이메일, Supabase·OpenAI Sites·Google의 실제 계약 법인과 처리 리전, 로그·백업 보존 설정, 최종 시행일 확인이 남아 있습니다. 확인되지 않은 값은 임의로 기재하지 않았습니다.":
      "この確認用文書には、運営者の法的名称・住所、プライバシー・サポート用メールアドレス、Supabase・OpenAI Sites・Googleの実際の契約法人と処理リージョン、ログ・バックアップの保存設定、最終施行日の確認が残っています。未確認の値は記載していません。",
    "해야 할 일은 선명하게. 집중은 조용하게.":
      "やることは明確に。集中は静かに。",
    "검토 기준일": "確認基準日",
    "최종 수정일": "最終更新日",
    "시행일": "施行日",
    "공식 서비스": "公式サービス",
    "운영 국가": "運営国",
    "대한민국": "韓国",
    "사업장 주소": "事業所住所",
    "현재 별도 사업장 없이 개인이 운영하는 무료 서비스로 공개 주소를 두지 않습니다. 모든 문의와 권리 요청은 위 이메일로 접수합니다.":
      "本無料サービスは、別個の事業所を置かず個人が運営しているため、公開住所を設けていません。お問い合わせおよび権利行使の請求は、上記メールアドレスで受け付けます。",
    "Supabase Free 플랜의 API·데이터베이스 로그는 1일. OpenAI Sites는 접속 로그의 고정 보유 기간을 공개하지 않으며 호스팅 계약과 공급자 정책에 따라 처리":
      "Supabase FreeプランのAPI・データベースログは1日。OpenAI Sitesはアクセスログの固定保存期間を公表しておらず、ホスティング契約および提供者のポリシーに従って処理されます。",
    "운영자가 별도 백업을 만들지 않으며, 현재 Supabase Free 플랜은 자동 백업과 PITR을 제공하지 않음":
      "運営者は別途バックアップを作成せず、現在のSupabase Freeプランには自動バックアップおよびポイントインタイムリカバリ（PITR）が含まれません。",
    "서비스 제공을 위해 아래 사업자가 정보를 처리합니다. 이전은 이용자가 로그인하거나 서비스를 이용할 때 암호화된 네트워크를 통해 계속 발생합니다.":
      "サービス提供のため、以下の事業者が情報を処理します。移転は、利用者がログインまたはサービスを利用する際に、暗号化されたネットワークを通じて継続的に行われます。",
    "이전 국가·지역": "移転先の国・地域",
    "보유 기준": "保存基準",
    "일본(도쿄 리전), 싱가포르 및 공급자의 하위처리자 지역":
      "日本（東京リージョン）、シンガポール、および提供者の復処理者の所在地域",
    "계정 유지 기간 또는 이용자의 삭제 요청 시까지. 계약 종료 시 공급자 계약에 따른 삭제 절차 적용":
      "アカウント削除または利用者からの削除請求まで。契約終了時は、提供者との契約に基づく削除手続が適用されます。",
    "미국 및 OpenAI 하위처리자 지역. ChatGPT Sites는 고정 데이터 레지던시를 제공하지 않음":
      "米国およびOpenAIの復処理者の所在地域。ChatGPT Sitesは固定されたデータレジデンシーを提供していません。",
    "호스팅 계약 기간과 종료 후 데이터 반환·삭제 및 법적 의무 이행에 필요한 기간":
      "ホスティング契約期間および終了後のデータ返却・削除と法的義務の履行に必要な期間。",
    "미국 및 Google 데이터센터 운영 지역":
      "米国およびGoogleがデータセンターを運営する地域",
    "Google 계정과 개인정보 처리방침의 데이터 유형별 보유 기준에 따름. Molip 계정에서 받은 로그인 정보는 계정 삭제 시 삭제":
      "Googleアカウントおよびプライバシーポリシーに定めるデータ種類別の保存基準に従います。Molipが受領したログイン情報は、Molipアカウントの削除時に削除します。",
    "Supabase, OpenAI Sites와 Google의 처리는 서비스 제공에 필수입니다. Google 인증을 거부하면 가입하거나 로그인할 수 없습니다. 설정에서 Molip 계정을 삭제하고 Google 계정 설정에서 Molip 연결을 해제하여 이후 처리를 중단할 수 있습니다.":
      "Supabase、OpenAI Sites、Googleによる処理はサービス提供に必須です。Google認証を拒否すると、登録またはログインできません。設定からMolipアカウントを削除し、Googleアカウント設定でMolipとの接続を解除することで、その後の処理を停止できます。",
    "보유 기간이 끝난 데이터는 복구하기 어려운 방식으로 삭제합니다. 운영 데이터는 사용자별 접근통제, 인증 토큰 검증, 입력 검증, 전송 암호화와 최소 권한으로 보호합니다. 운영자는 별도 데이터베이스 백업을 만들지 않으며, 법적 보존 또는 보안 조사 자료는 일반 서비스 데이터와 분리합니다.":
      "保存期間が終了したデータは、復元が困難な方法で削除します。運用データは、利用者ごとのアクセス制御、認証トークンと入力の検証、通信の暗号化、最小権限によって保護します。運営者は別途データベースのバックアップを作成せず、法的保存またはセキュリティ調査資料は通常のサービスデータから分離します。",
    "서비스 운영자는": "サービス運営者は",
    "이며 공식 서비스 주소는": "で、公式サービスURLは",
    "서비스 이용 전 만 14세 이상임을 확인하고, 적용되는 이용약관에 동의하며 개인정보 처리방침을 확인해야 합니다. 동의한 문서 버전과 시각은 계정에 기록됩니다.":
      "サービス利用前に、14歳以上であることを確認し、適用される利用規約に同意し、プライバシーポリシーを確認する必要があります。同意した文書のバージョンと時刻はアカウントに記録されます。",
    "이용자는 설정에서 언제든 계정을 삭제할 수 있으며, 보안을 위해 최근 로그인이 필요할 수 있습니다. 계정 삭제 시 운영 데이터베이스의 계정과 서비스 데이터는 즉시 삭제됩니다. 운영자는 별도 백업을 만들지 않고 현재 Supabase Free 플랜에는 자동 백업과 PITR이 없습니다. 개별적으로 삭제한 프로젝트·할 일의 내용과 연결된 집중 기록은 즉시 삭제하며, 내용이 없는 최소 삭제 처리 식별자만 삭제일로부터 최대 30일 보관합니다. 법률상 보존 또는 보안 조사가 필요한 정보만 분리 보관할 수 있습니다.":
      "利用者は設定からいつでもアカウントを削除でき、セキュリティのため直近の再ログインが必要となる場合があります。アカウントとサービスデータは運用データベースから直ちに削除されます。運営者は別途バックアップを作成せず、現在のSupabase Freeプランには自動バックアップおよびPITRがありません。個別に削除したプロジェクト・タスクの内容と関連する集中記録は直ちに削除し、内容を含まない最小限の削除処理識別子のみを削除日から最長30日間保存します。法令上の保存またはセキュリティ調査に必要な情報のみ、分離して保存する場合があります。",
    "몰입은 할 일과 집중 기능에 필요한 정보만 처리합니다. 광고, 분석, AI 학습 또는 결제를 위해 이용자 정보를 수집하지 않습니다.":
      "Molipは、タスクと集中機能に必要な情報のみを取り扱います。広告、分析、AI学習、決済のために利用者情報を収集しません。",
    "1. 개인정보처리자": "1. 個人情報取扱事業者",
    "운영자": "運営者",
    "법적 명칭과 주소": "法的名称と住所",
    "개인정보 문의": "プライバシー窓口",
    "개인정보 담당 이메일": "プライバシー担当メール",
    "개인정보 문의 이메일": "プライバシー窓口メール",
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
    "브라우저의 저장 전 복구본": "ブラウザ内の未保存復元コピー",
    "마지막 사용자 변경 후 30일 동안만 복구에 사용하며, 저장·직접 폐기 시 또는 만료 후 앱을 다음에 실행할 때 삭제":
      "利用者による最後の編集から30日間のみ復元に使用し、保存・破棄時、または期限後に次回アプリを実行したときに削除",
    "인프라 접속·오류·보안 기록":
      "インフラのアクセス・エラー・セキュリティ記録",
    "최대 90일": "最長90日",
    "삭제된 데이터의 백업 사본": "削除データのバックアップコピー",
    "순환 백업에서 최대 30일": "ローテーションバックアップで最長30日",
    "법령상 보존 의무나 분쟁·보안 조사를 위한 보존이 필요한 경우 해당 정보만 다른 데이터와 분리해 필요한 기간 동안 보관한 뒤 삭제합니다. 활성 계정의 할 일은 이용자의 의사 없이 일괄 삭제하지 않습니다.":
      "法令上の保存義務、紛争またはセキュリティ調査のため保存が必要な場合は、必要な情報のみを分離し、必要期間の経過後に削除します。利用中のアカウントのタスクを、利用者の意思なく一括削除しません。",
    "5. 처리위탁과 국외 이전": "5. 委託先と国外移転",
    "서비스 제공을 위해 아래 사업자가 정보를 처리할 수 있습니다. 실제 계약 법인, 프로젝트 리전과 이전 국가를 확인한 뒤 최종 게시본에 반영해야 합니다.":
      "サービス提供のため、以下の事業者が情報を取り扱う場合があります。実際の契約法人、プロジェクトリージョン、移転国を確認して最終公開版に反映する必要があります。",
    "사업자": "事業者",
    "역할과 처리 정보": "役割と取扱情報",
    "확인할 정보": "確認事項",
    "인증, 데이터베이스와 API 운영: 계정, 서비스 데이터와 기술 정보":
      "認証、データベース、API運用：アカウント、サービスデータ、技術情報",
    "계약 법인·프로젝트 리전": "契約法人・プロジェクトリージョン",
    "웹 애플리케이션 호스팅과 전송: IP, 브라우저·기기 및 접속 기록":
      "Webアプリのホスティングと配信：IP、ブラウザ・端末、アクセス記録",
    "계약 법인·처리 리전": "契約法人・処理リージョン",
    "필수 Google 로그인: Google이 승인 화면에 표시한 계정 정보와 인증 응답":
      "必須のGoogleログイン：Googleの同意画面に表示されたアカウント情報と認証応答",
    "계약·서비스 법인과 처리 지역": "契約・サービス法人と処理地域",
    "국외 이전이 발생하면 적용 법률에 따라 이전받는 자, 국가, 항목, 목적, 시기·방법, 보유 기간, 법적 근거와 거부 방법을 알립니다. 필수 처리의 이전을 거부하면 계정 또는 해당 기능을 제공하지 못할 수 있습니다.":
      "国外移転が生じる場合、適用法に従い、移転先、国、項目、目的、時期・方法、保存期間、法的根拠、拒否方法を通知します。必須処理の移転を拒否すると、アカウントまたは機能を提供できない場合があります。",
    "6. 제공, 광고와 AI": "6. 提供、広告、AI",
    "GPT 기반 로드맵 설계는 현재 소개 화면의 미리보기이며 작동하는 서비스 기능이 아닙니다. 몰입은 개인정보나 할 일·로드맵·집중 내용을 GPT 또는 다른 AI 모델로 전송하거나 입력·학습에 사용하지 않고, 맞춤 광고나 이용 행태 분석을 위해서도 사용하지 않습니다. 법률상 의무가 있거나 이용자가 별도로 요청·동의한 경우를 제외하고 다른 제3자에게 제공하지 않습니다.":
      "GPTによるロードマップ設計は現在、紹介画面上のプレビューであり、実際に動作するサービス機能ではありません。Molipは個人情報やタスク・ロードマップ・集中内容をGPTその他のAIモデルへ送信せず、モデルへの入力・学習、パーソナライズ広告、行動分析にも使用しません。法令上の義務がある場合、または利用者が別途依頼・同意した場合を除き、他の第三者に提供しません。",
    "7. 브라우저 저장 정보와 이용자 기기":
      "7. ブラウザ保存情報と利用者の端末",
    "브라우저에는 로그인 유지를 위한 인증 세션, 선택 언어와 저장 전 할 일 복구본이 저장될 수 있습니다. 사이트 데이터를 삭제하면 로그아웃되거나 저장 전 변경을 복구하지 못할 수 있습니다. 현재 광고·분석 쿠키는 사용하지 않습니다.":
      "ブラウザにはログイン維持用の認証セッション、選択言語、未保存タスクの復元コピーが保存される場合があります。サイトデータを削除するとログアウトしたり、未保存の変更を復元できなくなったりします。現在、広告・分析Cookieは使用していません。",
    "8. 이용자의 권리": "8. 利用者の権利",
    "이용자는 설정과 할 일 화면에서 정보의 열람·정정·삭제, 언어·시간대 변경, 로그아웃을 할 수 있습니다. 설정의 계정 삭제 기능을 통해 탈퇴와 동의 철회를 요청할 수 있고, 그 밖의 열람·처리정지·이의 제기 요청은 개인정보 이메일로 접수할 수 있습니다. 현지 법률이 더 넓은 권리를 보장하면 그 권리가 우선합니다.":
      "利用者は、設定とタスク画面で情報の閲覧・訂正・削除、言語・タイムゾーンの変更、ログアウトができます。設定のアカウント削除機能で退会と同意撤回を行い、その他の開示・処理停止・異議申立てはプライバシー担当メールで請求できます。居住地の法律がより広い権利を保障する場合は、その権利が優先します。",
    "9. 파기와 안전성 확보": "9. 削除と安全管理",
    "보유 기간이 끝난 데이터는 복구하기 어려운 방식으로 삭제합니다. 운영 데이터는 사용자별 접근통제, 인증 토큰 검증, 입력 검증, 전송 암호화와 최소 권한으로 보호하며, 백업 사본은 순환 만료 때 삭제합니다. 법적 보존 또는 보안 조사 자료는 일반 서비스 데이터와 분리합니다.":
      "保存期間を終えたデータは復元が困難な方法で削除します。本番データは利用者ごとのアクセス制御、認証トークン・入力の検証、通信の暗号化、最小権限で保護し、バックアップはローテーション満了時に削除します。法的保存またはセキュリティ調査資料は通常のサービスデータと分離します。",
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
    "서비스 운영자의 법적 명칭과 주소": "サービス運営者の法的名称と住所",
    "입니다. 이 약관은 몰입 웹 서비스와 그 안에서 제공하는 기능에 적용됩니다.":
      "です。本規約はMolipのWebサービスとその機能に適用されます。",
    "2. 제공하는 서비스": "2. 提供するサービス",
    "Google 계정을 통한 필수 로그인과 인증":
      "Googleアカウントによる必須のログインと認証",
    "프로젝트, 할 일, 일정, 반복과 알림 설정의 관리·동기화. 현재 웹 버전은 알림을 발송하지 않습니다.":
      "プロジェクト、タスク、予定、繰り返し、通知設定の管理・同期。現在のWeb版は通知を送信しません。",
    "집중 타이머와 일간·주간·월간 집중 기록":
      "集中タイマーと日次・週次・月次の集中記録",
    "현재 서비스는 무료이며 결제 기능을 제공하지 않습니다. 소개 화면의 GPT 기반 로드맵 설계는 미리보기이며 현재 서비스 기능이 아닙니다. 이용자가 입력한 계정·프로젝트·할 일·로드맵·집중 데이터는 GPT 또는 다른 AI 모델로 전송되지 않고 AI 입력·학습에 사용되지 않습니다. 유료 기능을 도입하는 경우 가격과 조건에 동의받기 전에는 비용을 청구하지 않습니다.":
      "現在のサービスは無料で、決済機能を提供していません。紹介画面のGPTによるロードマップ設計はプレビューであり、現在のサービス機能ではありません。利用者が入力したアカウント・プロジェクト・タスク・ロードマップ・集中データはGPTその他のAIモデルへ送信されず、AIへの入力や学習にも使用されません。有料機能を導入する場合、価格と条件に同意いただく前に料金を請求しません。",
    "3. 가입과 계정": "3. 登録とアカウント",
    "이용자는 만 14세 이상이며 거주지 법률상 서비스를 이용할 수 있어야 합니다.":
      "利用者は14歳以上で、居住地の法律上サービスを利用できる必要があります。",
    "정확한 계정 정보를 사용하고 로그인 수단을 안전하게 관리해야 합니다.":
      "正確なアカウント情報を使用し、ログイン手段を安全に管理してください。",
    "계정의 무단 사용을 발견하면 고객지원 이메일로 알려야 합니다.":
      "アカウントの不正利用を発見した場合はサポートメールにご連絡ください。",
    "가입을 완료하면 이 약관과 개인정보 처리방침을 확인하고 동의한 것으로 봅니다.":
      "登録を完了すると、本規約とプライバシーポリシーを確認し同意したものとみなします。",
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
    "이용자는 설정에서 언제든 계정을 삭제할 수 있으며, 보안을 위해 최근 로그인이 필요할 수 있습니다. 계정 삭제 시 운영 데이터베이스의 계정과 서비스 데이터는 즉시 삭제되고, 백업 사본은 공개 전 확인된 공급자 설정의 순환 기간 후 삭제됩니다. 개별적으로 삭제한 할 일의 내용과 연결된 집중 기록은 즉시 삭제하며, 내용이 없는 최소 삭제 처리 식별자만 삭제일로부터 최대 30일 보관합니다. 법률상 보존 또는 보안 조사가 필요한 정보만 분리 보관할 수 있습니다.":
      "利用者は設定からいつでもアカウントを削除でき、セキュリティのため直近のログインが必要になる場合があります。削除時、本番データベースのアカウントとサービスデータは直ちに削除されます。バックアップは、公開前に確認した事業者設定のローテーション期間後に削除されます。個別に削除したタスクの内容と関連する集中記録は直ちに削除し、内容を含まない最小限の削除処理識別子のみ削除日から最長30日保存します。法的保存またはセキュリティ調査に必要な情報のみ分離保管する場合があります。",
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
    "몰입 웹 서비스와 Molip Roadmap 플러그인의 지원 방법을 안내합니다.":
      "MolipのWebサービスとMolip Roadmapプラグインのサポート方法をご案内します。",
    "고객지원": "サポート",
    "6-1. Molip Roadmap 플러그인": "6-1. Molip Roadmapプラグイン",
    "Molip Roadmap 조항 시행일": "Molip Roadmap条項の施行日",
    "Molip Roadmap은 ChatGPT 안에서 동작하는 skills-only 플러그인입니다. 이 플러그인은 MCP 서버나 그 밖의 Molip 외부 처리 서버를 운영하지 않습니다.":
      "Molip RoadmapはChatGPT内で動作するskills-onlyプラグインです。このプラグインはMCPサーバーその他のMolip外部処理サーバーを運営しません。",
    "Molip은 이용자가 ChatGPT에서 플러그인에 제공하는 프롬프트·자료 또는 생성된 로드맵과 할 일 목록을 수신하지 않습니다.":
      "Molipは、利用者がChatGPTでプラグインに提供するプロンプトや資料、生成されたロードマップやTodoリストを受信しません。",
    "ChatGPT 안에서 이용자가 명시적으로 제공한 내용은 요청한 로드맵과 할 일 목록을 만드는 목적으로만 사용됩니다.":
      "ChatGPT内で利用者が明示的に提供した内容は、依頼されたロードマップとTodoリストを作成する目的にのみ使用されます。",
    "Molip은 플러그인 입력과 출력을 수신하지 않으므로 이를 제3자에게 제공하거나 보관하지 않습니다.":
      "Molipはプラグインの入力と出力を受信しないため、第三者への提供や保存を行いません。",
    "ChatGPT의 처리와 보유에는 OpenAI의 적용되는 약관, 개인정보 처리방침, 이용자 설정과 데이터 제어가 적용됩니다. 이용자는 공유할 내용을 선택하고 플러그인 사용을 중단하거나 제거할 수 있습니다.":
      "ChatGPTでの処理と保存には、OpenAIの適用される規約、プライバシーポリシー、利用者設定、データ管理が適用されます。利用者は共有内容を選択し、プラグインの利用を停止または削除できます。",
    "플러그인 개인정보 문의는 고객지원 이메일로 접수합니다. 비밀번호, 인증 코드, API 키나 불필요한 민감정보를 보내지 마세요.":
      "プラグインのプライバシーに関するお問い合わせはサポートメールで受け付けます。パスワード、認証コード、APIキー、不要な機微情報は送信しないでください。",
    "입니다. 이 약관은 몰입 웹 서비스와 공개된 Molip Roadmap 플러그인에 적용됩니다.":
      "です。本規約はMolipのWebサービスおよび公開されたMolip Roadmapプラグインに適用されます。",
    "현재 몰입 웹 앱은 무료이며 결제 기능을 제공하지 않습니다. 유료 기능을 도입하는 경우 가격과 조건에 동의받기 전에는 비용을 청구하지 않습니다.":
      "現在のMolip Webアプリは無料で、決済機能を提供していません。有料機能を導入する場合、価格と条件への同意前に請求することはありません。",
    "2-1. Molip Roadmap 플러그인": "2-1. Molip Roadmapプラグイン",
    "Molip Roadmap은 ChatGPT에서 이용자의 입력을 바탕으로 계획 초안을 만드는 skills-only 보조 도구입니다. Molip 계정에 할 일을 저장하거나, 알림·캘린더 일정을 만들거나, 외부 계정에 접근하지 않습니다. 생성된 계획은 의료·법률·금융 등 전문 자문이 아니며 이용자가 정확성과 적합성을 검토한 뒤 사용해야 합니다. 플러그인 사용에는 OpenAI의 적용되는 약관과 정책도 함께 적용됩니다.":
      "Molip Roadmapは、ChatGPTで利用者の入力に基づく計画案を作成するskills-onlyの補助ツールです。Molipアカウントへのタスク保存、通知やカレンダー予定の作成、外部アカウントへのアクセスは行いません。生成された計画は医療・法律・金融その他の専門助言ではなく、利用者が正確性と適合性を確認して使用する必要があります。プラグインの利用にはOpenAIの適用される規約とポリシーも適用されます。",
    "몰입 웹 서비스와 Molip Roadmap 플러그인에 관한 도움, 오류 제보, 개인정보와 약관 문의를 접수합니다.":
      "MolipのWebサービスとMolip Roadmapプラグインに関するサポート、バグ報告、プライバシーおよび規約の問い合わせを受け付けます。",
    "1. 연락 방법": "1. 連絡方法",
    "2. 지원 범위": "2. サポート範囲",
    "몰입 웹 서비스의 가입, 계정, 할 일과 집중 기능":
      "Molip Webサービスの登録、アカウント、タスク、集中機能",
    "Molip Roadmap 플러그인의 설치, 사용 방법과 결과 오류":
      "Molip Roadmapプラグインのインストール、利用方法、結果の不具合",
    "개인정보 권리 요청, 개인정보 처리방침과 이용약관 문의":
      "個人情報の権利請求、プライバシーポリシーおよび利用規約の問い合わせ",
    "접근성 문제, 보안 우려와 서비스 오류 제보":
      "アクセシビリティ問題、セキュリティ上の懸念、サービス不具合の報告",
    "3. 안전하게 문의하기": "3. 安全な問い合わせ方法",
    "제품 이름, 사용 환경, 발생 시각, 문제를 재현하는 단계와 민감정보를 제거한 화면 설명을 보내 주세요. 비밀번호, 일회용 인증 코드, API 키, 결제 정보, 신분증 번호 또는 전체 ChatGPT 대화 내용을 보내지 마세요. 문의는 확인 후 가능한 범위에서 답변합니다.":
      "製品名、利用環境、発生時刻、再現手順、機微情報を除いた画面説明をお送りください。パスワード、ワンタイム認証コード、APIキー、決済情報、公的身分証番号、ChatGPTの会話全文は送信しないでください。内容を確認し、可能な範囲で回答します。",
    "본문으로 건너뛰기": "本文へスキップ",
  },
  "zh-CN": {
    "개인정보 처리방침 · 몰입": "隐私政策 · Molip",
    "몰입이 처리하는 개인정보, 보유 기간과 이용자의 권리를 안내합니다.":
      "说明Molip处理的个人信息、保存期限及用户权利。",
    "서비스 이용약관 · 몰입": "服务条款 · Molip",
    "몰입 무료 서비스의 이용 조건과 운영 원칙을 안내합니다.":
      "说明免费Molip服务的使用条件与运营原则。",
    "공개 전 확인 필요": "发布前需确认",
    "몰입 홈으로 이동": "前往Molip首页",
    "몰입": "Molip",
    "법적 문서": "法律文件",
    "개인정보 처리방침": "隐私政策",
    "이용약관": "服务条款",
    "언어": "语言",
    "문서 언어 선택": "选择文件语言",
    "운영 정보를 채운 뒤 최종 공개해야 합니다.":
      "补充运营者信息后方可正式发布。",
    "이 검토본에는 운영자의 법적 명칭과 주소, 개인정보·고객지원 이메일, Supabase·OpenAI Sites·Google의 실제 계약 법인과 처리 리전, 로그·백업 보존 설정, 최종 시행일 확인이 남아 있습니다. 확인되지 않은 값은 임의로 기재하지 않았습니다.":
      "本审核稿仍需确认：运营者法定名称与地址、隐私与客服邮箱、Supabase、OpenAI Sites 和 Google 的实际签约主体及处理区域、日志与备份保存设置，以及最终生效日期。未擅自填写未经确认的信息。",
    "해야 할 일은 선명하게. 집중은 조용하게.":
      "任务清晰，专注安静。",
    "검토 기준일": "审核日期",
    "최종 수정일": "最后更新日期",
    "시행일": "生效日期",
    "공식 서비스": "官方网站",
    "운영 국가": "运营国家",
    "대한민국": "韩国",
    "사업장 주소": "经营地址",
    "현재 별도 사업장 없이 개인이 운영하는 무료 서비스로 공개 주소를 두지 않습니다. 모든 문의와 권리 요청은 위 이메일로 접수합니다.":
      "本免费服务由个人运营，目前没有单独的经营场所，因此不公开地址。所有咨询与权利请求均通过上述邮箱受理。",
    "Supabase Free 플랜의 API·데이터베이스 로그는 1일. OpenAI Sites는 접속 로그의 고정 보유 기간을 공개하지 않으며 호스팅 계약과 공급자 정책에 따라 처리":
      "Supabase Free套餐的API与数据库日志保留1天。OpenAI Sites未公开访问日志的固定保存期限；相关日志依据托管合同及服务商政策处理。",
    "운영자가 별도 백업을 만들지 않으며, 현재 Supabase Free 플랜은 자동 백업과 PITR을 제공하지 않음":
      "运营者不另行创建备份；当前Supabase Free套餐不包含自动备份或时间点恢复（PITR）。",
    "서비스 제공을 위해 아래 사업자가 정보를 처리합니다. 이전은 이용자가 로그인하거나 서비스를 이용할 때 암호화된 네트워크를 통해 계속 발생합니다.":
      "为提供服务，以下服务商将处理信息。用户登录或使用服务时，相关传输会通过加密网络持续发生。",
    "이전 국가·지역": "传输国家或地区",
    "보유 기준": "保存依据",
    "일본(도쿄 리전), 싱가포르 및 공급자의 하위처리자 지역":
      "日本（东京区域）、新加坡及服务商的子处理者所在地区",
    "계정 유지 기간 또는 이용자의 삭제 요청 시까지. 계약 종료 시 공급자 계약에 따른 삭제 절차 적용":
      "保存至账户删除或用户提出删除请求。合同终止时，按照服务商合同规定的删除程序处理。",
    "미국 및 OpenAI 하위처리자 지역. ChatGPT Sites는 고정 데이터 레지던시를 제공하지 않음":
      "美国及OpenAI子处理者所在地区。ChatGPT Sites不提供固定的数据驻留区域。",
    "호스팅 계약 기간과 종료 후 데이터 반환·삭제 및 법적 의무 이행에 필요한 기간":
      "托管合同期限内，以及终止后返还或删除数据并履行法律义务所需期间。",
    "미국 및 Google 데이터센터 운영 지역":
      "美国及Google运营数据中心的地区",
    "Google 계정과 개인정보 처리방침의 데이터 유형별 보유 기준에 따름. Molip 계정에서 받은 로그인 정보는 계정 삭제 시 삭제":
      "按照Google账户及其隐私政策针对各类数据规定的保存标准处理。Molip收到的登录信息将在Molip账户删除时删除。",
    "Supabase, OpenAI Sites와 Google의 처리는 서비스 제공에 필수입니다. Google 인증을 거부하면 가입하거나 로그인할 수 없습니다. 설정에서 Molip 계정을 삭제하고 Google 계정 설정에서 Molip 연결을 해제하여 이후 처리를 중단할 수 있습니다.":
      "Supabase、OpenAI Sites与Google的处理是提供服务所必需的。若拒绝Google认证，将无法注册或登录。您可在设置中删除Molip账户，并在Google账户设置中解除Molip连接，以停止后续处理。",
    "보유 기간이 끝난 데이터는 복구하기 어려운 방식으로 삭제합니다. 운영 데이터는 사용자별 접근통제, 인증 토큰 검증, 입력 검증, 전송 암호화와 최소 권한으로 보호합니다. 운영자는 별도 데이터베이스 백업을 만들지 않으며, 법적 보존 또는 보안 조사 자료는 일반 서비스 데이터와 분리합니다.":
      "保存期限结束后，数据将以难以恢复的方式删除。生产数据通过用户级访问控制、认证令牌和输入验证、传输加密及最小权限原则保护。运营者不另行创建数据库备份，依法留存或用于安全调查的资料将与一般服务数据分离。",
    "서비스 운영자는": "服务运营者为",
    "이며 공식 서비스 주소는": "，官方网站为",
    "서비스 이용 전 만 14세 이상임을 확인하고, 적용되는 이용약관에 동의하며 개인정보 처리방침을 확인해야 합니다. 동의한 문서 버전과 시각은 계정에 기록됩니다.":
      "使用服务前，用户须确认已满14周岁，同意适用的服务条款，并确认已阅读隐私政策。所同意文件的版本与时间将记录在账户中。",
    "이용자는 설정에서 언제든 계정을 삭제할 수 있으며, 보안을 위해 최근 로그인이 필요할 수 있습니다. 계정 삭제 시 운영 데이터베이스의 계정과 서비스 데이터는 즉시 삭제됩니다. 운영자는 별도 백업을 만들지 않고 현재 Supabase Free 플랜에는 자동 백업과 PITR이 없습니다. 개별적으로 삭제한 프로젝트·할 일의 내용과 연결된 집중 기록은 즉시 삭제하며, 내용이 없는 최소 삭제 처리 식별자만 삭제일로부터 최대 30일 보관합니다. 법률상 보존 또는 보안 조사가 필요한 정보만 분리 보관할 수 있습니다.":
      "用户可随时在设置中删除账户；为保障安全，可能需要近期重新登录。账户与服务数据将立即从生产数据库中删除。运营者不另行创建备份，当前Supabase Free套餐也不包含自动备份或PITR。单独删除的项目、待办内容及其关联专注记录将立即删除，仅将不含内容的最小删除处理标识符自删除日起保留最长30天。依法保存或安全调查所需的信息可被单独保存。",
    "몰입은 할 일과 집중 기능에 필요한 정보만 처리합니다. 광고, 분석, AI 학습 또는 결제를 위해 이용자 정보를 수집하지 않습니다.":
      "Molip仅处理待办与专注功能所需的信息。我们不会为广告、分析、AI训练或支付而收集用户信息。",
    "1. 개인정보처리자": "1. 个人信息处理者",
    "운영자": "运营者",
    "법적 명칭과 주소": "法定名称与地址",
    "개인정보 문의": "隐私咨询",
    "개인정보 담당 이메일": "隐私联系邮箱",
    "개인정보 문의 이메일": "隐私联系邮箱",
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
    "브라우저의 저장 전 복구본": "浏览器内未保存的恢复副本",
    "마지막 사용자 변경 후 30일 동안만 복구에 사용하며, 저장·직접 폐기 시 또는 만료 후 앱을 다음에 실행할 때 삭제":
      "仅在用户最后一次编辑后的30天内用于恢复；保存、主动丢弃时，或过期后下次运行应用时删除",
    "인프라 접속·오류·보안 기록": "基础设施访问、错误与安全记录",
    "최대 90일": "最长90天",
    "삭제된 데이터의 백업 사본": "已删除数据的备份副本",
    "순환 백업에서 최대 30일": "轮换备份中最长30天",
    "법령상 보존 의무나 분쟁·보안 조사를 위한 보존이 필요한 경우 해당 정보만 다른 데이터와 분리해 필요한 기간 동안 보관한 뒤 삭제합니다. 활성 계정의 할 일은 이용자의 의사 없이 일괄 삭제하지 않습니다.":
      "依法需要保存，或因争议、安全调查需要保存时，仅隔离保存必要信息，并在必要期限结束后删除。我们不会违背用户意愿批量删除活跃账户中的待办。",
    "5. 처리위탁과 국외 이전": "5. 委托处理与跨境传输",
    "서비스 제공을 위해 아래 사업자가 정보를 처리할 수 있습니다. 실제 계약 법인, 프로젝트 리전과 이전 국가를 확인한 뒤 최종 게시본에 반영해야 합니다.":
      "为提供服务，下列服务商可能处理信息。实际签约主体、项目区域与传输国家须经确认后写入最终发布版本。",
    "사업자": "服务商",
    "역할과 처리 정보": "角色与处理信息",
    "확인할 정보": "待确认信息",
    "인증, 데이터베이스와 API 운영: 계정, 서비스 데이터와 기술 정보":
      "身份验证、数据库与API运营：账户、服务数据与技术信息",
    "계약 법인·프로젝트 리전": "签约主体与项目区域",
    "웹 애플리케이션 호스팅과 전송: IP, 브라우저·기기 및 접속 기록":
      "Web应用托管与传输：IP、浏览器、设备及访问记录",
    "계약 법인·처리 리전": "签约主体与处理区域",
    "필수 Google 로그인: Google이 승인 화면에 표시한 계정 정보와 인증 응답":
      "必要的Google登录：Google授权页面显示的账户信息与认证响应",
    "계약·서비스 법인과 처리 지역": "签约/服务主体与处理地区",
    "국외 이전이 발생하면 적용 법률에 따라 이전받는 자, 국가, 항목, 목적, 시기·방법, 보유 기간, 법적 근거와 거부 방법을 알립니다. 필수 처리의 이전을 거부하면 계정 또는 해당 기능을 제공하지 못할 수 있습니다.":
      "发生跨境传输时，我们会依适用法律告知接收方、国家、信息项目、目的、时间与方式、保存期限、法律依据及拒绝方式。拒绝必要处理所需的传输，可能导致无法提供账户或相关功能。",
    "6. 제공, 광고와 AI": "6. 提供、广告与AI",
    "GPT 기반 로드맵 설계는 현재 소개 화면의 미리보기이며 작동하는 서비스 기능이 아닙니다. 몰입은 개인정보나 할 일·로드맵·집중 내용을 GPT 또는 다른 AI 모델로 전송하거나 입력·학습에 사용하지 않고, 맞춤 광고나 이용 행태 분석을 위해서도 사용하지 않습니다. 법률상 의무가 있거나 이용자가 별도로 요청·동의한 경우를 제외하고 다른 제3자에게 제공하지 않습니다.":
      "基于GPT的路线图设计目前只是介绍页面中的预览，并非可实际使用的服务功能。Molip不会把个人信息或待办、路线图、专注内容传输给GPT或其他AI模型，也不会将其用于模型输入、训练、定向广告或行为分析。除法律要求或用户另行请求、同意外，我们不会向其他第三方提供。",
    "7. 브라우저 저장 정보와 이용자 기기": "7. 浏览器存储与用户设备",
    "브라우저에는 로그인 유지를 위한 인증 세션, 선택 언어와 저장 전 할 일 복구본이 저장될 수 있습니다. 사이트 데이터를 삭제하면 로그아웃되거나 저장 전 변경을 복구하지 못할 수 있습니다. 현재 광고·분석 쿠키는 사용하지 않습니다.":
      "浏览器可能保存用于保持登录的认证会话、所选语言及未保存待办的恢复副本。清除网站数据可能会退出登录或无法恢复未保存的更改。目前不使用广告或分析Cookie。",
    "8. 이용자의 권리": "8. 用户权利",
    "이용자는 설정과 할 일 화면에서 정보의 열람·정정·삭제, 언어·시간대 변경, 로그아웃을 할 수 있습니다. 설정의 계정 삭제 기능을 통해 탈퇴와 동의 철회를 요청할 수 있고, 그 밖의 열람·처리정지·이의 제기 요청은 개인정보 이메일로 접수할 수 있습니다. 현지 법률이 더 넓은 권리를 보장하면 그 권리가 우선합니다.":
      "用户可在设置与待办页面查看、更正、删除信息，修改语言与时区并退出登录。可通过设置中的删除账户功能注销并撤回同意，其他查阅、限制处理或异议请求可发送至隐私邮箱。当地法律提供更广泛权利的，以当地权利为准。",
    "9. 파기와 안전성 확보": "9. 删除与安全措施",
    "보유 기간이 끝난 데이터는 복구하기 어려운 방식으로 삭제합니다. 운영 데이터는 사용자별 접근통제, 인증 토큰 검증, 입력 검증, 전송 암호화와 최소 권한으로 보호하며, 백업 사본은 순환 만료 때 삭제합니다. 법적 보존 또는 보안 조사 자료는 일반 서비스 데이터와 분리합니다.":
      "保存期结束后，数据将以难以恢复的方式删除。生产数据通过用户级访问控制、认证令牌与输入验证、传输加密及最小权限保护，备份副本在轮换到期时删除。依法留存或安全调查资料与一般服务数据隔离。",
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
    "서비스 운영자의 법적 명칭과 주소": "服务运营者的法定名称与地址",
    "입니다. 이 약관은 몰입 웹 서비스와 그 안에서 제공하는 기능에 적용됩니다.":
      "。本条款适用于Molip Web服务及其提供的功能。",
    "2. 제공하는 서비스": "2. 服务内容",
    "Google 계정을 통한 필수 로그인과 인증":
      "通过Google账户进行必要的登录与认证",
    "프로젝트, 할 일, 일정, 반복과 알림 설정의 관리·동기화. 현재 웹 버전은 알림을 발송하지 않습니다.":
      "管理与同步项目、待办、日程、重复及提醒设置。当前 Web 版本不发送提醒。",
    "집중 타이머와 일간·주간·월간 집중 기록":
      "专注计时器与每日、每周、每月专注记录",
    "현재 서비스는 무료이며 결제 기능을 제공하지 않습니다. 소개 화면의 GPT 기반 로드맵 설계는 미리보기이며 현재 서비스 기능이 아닙니다. 이용자가 입력한 계정·프로젝트·할 일·로드맵·집중 데이터는 GPT 또는 다른 AI 모델로 전송되지 않고 AI 입력·학습에 사용되지 않습니다. 유료 기능을 도입하는 경우 가격과 조건에 동의받기 전에는 비용을 청구하지 않습니다.":
      "当前服务免费，不提供支付功能。介绍页面中基于GPT的路线图设计只是预览，并非当前服务功能。用户输入的账户、项目、待办、路线图和专注数据不会传输给GPT或其他AI模型，也不会用于AI输入或训练。如引入付费功能，在用户同意价格与条件前不会收费。",
    "3. 가입과 계정": "3. 注册与账户",
    "이용자는 만 14세 이상이며 거주지 법률상 서비스를 이용할 수 있어야 합니다.":
      "用户须年满14周岁，并依据居住地法律具备使用本服务的资格。",
    "정확한 계정 정보를 사용하고 로그인 수단을 안전하게 관리해야 합니다.":
      "用户应使用准确的账户信息并妥善保管登录方式。",
    "계정의 무단 사용을 발견하면 고객지원 이메일로 알려야 합니다.":
      "发现账户被未经授权使用时，应通过客服邮箱通知我们。",
    "가입을 완료하면 이 약관과 개인정보 처리방침을 확인하고 동의한 것으로 봅니다.":
      "完成注册即表示已查阅并同意本条款与隐私政策。",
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
    "이용자는 설정에서 언제든 계정을 삭제할 수 있으며, 보안을 위해 최근 로그인이 필요할 수 있습니다. 계정 삭제 시 운영 데이터베이스의 계정과 서비스 데이터는 즉시 삭제되고, 백업 사본은 공개 전 확인된 공급자 설정의 순환 기간 후 삭제됩니다. 개별적으로 삭제한 할 일의 내용과 연결된 집중 기록은 즉시 삭제하며, 내용이 없는 최소 삭제 처리 식별자만 삭제일로부터 최대 30일 보관합니다. 법률상 보존 또는 보안 조사가 필요한 정보만 분리 보관할 수 있습니다.":
      "用户可随时在设置中删除账户；为保障安全，可能需要近期重新登录。删除后，账户与服务数据会立即从生产数据库中删除。备份副本将在发布前确认的服务商轮换周期结束后删除。单独删除的待办内容及关联专注记录会立即删除，仅保留不含内容的最小删除处理标识符，自删除日起最长30天。仅依法保存或安全调查所需的信息可被隔离保存。",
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
    "몰입 웹 서비스와 Molip Roadmap 플러그인의 지원 방법을 안내합니다.":
      "说明如何获得Molip Web服务和Molip Roadmap插件的支持。",
    "고객지원": "支持",
    "6-1. Molip Roadmap 플러그인": "6-1. Molip Roadmap插件",
    "Molip Roadmap 조항 시행일": "Molip Roadmap条款生效日期",
    "Molip Roadmap은 ChatGPT 안에서 동작하는 skills-only 플러그인입니다. 이 플러그인은 MCP 서버나 그 밖의 Molip 외부 처리 서버를 운영하지 않습니다.":
      "Molip Roadmap是在ChatGPT内运行的skills-only插件。该插件不运营MCP服务器或其他Molip外部处理服务器。",
    "Molip은 이용자가 ChatGPT에서 플러그인에 제공하는 프롬프트·자료 또는 생성된 로드맵과 할 일 목록을 수신하지 않습니다.":
      "Molip不会接收用户在ChatGPT中向插件提供的提示词、资料或生成的路线图与待办清单。",
    "ChatGPT 안에서 이용자가 명시적으로 제공한 내용은 요청한 로드맵과 할 일 목록을 만드는 목적으로만 사용됩니다.":
      "在ChatGPT内，用户明确提供的内容仅用于生成所请求的路线图和待办清单。",
    "Molip은 플러그인 입력과 출력을 수신하지 않으므로 이를 제3자에게 제공하거나 보관하지 않습니다.":
      "由于Molip不接收插件输入或输出，因此不会向第三方提供或保存这些内容。",
    "ChatGPT의 처리와 보유에는 OpenAI의 적용되는 약관, 개인정보 처리방침, 이용자 설정과 데이터 제어가 적용됩니다. 이용자는 공유할 내용을 선택하고 플러그인 사용을 중단하거나 제거할 수 있습니다.":
      "ChatGPT的处理与保存受OpenAI适用条款、隐私政策、用户设置和数据控制约束。用户可选择分享内容，并可停止使用或移除插件。",
    "플러그인 개인정보 문의는 고객지원 이메일로 접수합니다. 비밀번호, 인증 코드, API 키나 불필요한 민감정보를 보내지 마세요.":
      "插件隐私问题请发送至客服邮箱。请勿发送密码、验证码、API密钥或不必要的敏感信息。",
    "입니다. 이 약관은 몰입 웹 서비스와 공개된 Molip Roadmap 플러그인에 적용됩니다.":
      "。本条款适用于Molip Web服务和已公开的Molip Roadmap插件。",
    "현재 몰입 웹 앱은 무료이며 결제 기능을 제공하지 않습니다. 유료 기능을 도입하는 경우 가격과 조건에 동의받기 전에는 비용을 청구하지 않습니다.":
      "当前Molip Web应用免费且不提供支付功能。如引入付费功能，在用户同意价格和条件前不会收费。",
    "2-1. Molip Roadmap 플러그인": "2-1. Molip Roadmap插件",
    "Molip Roadmap은 ChatGPT에서 이용자의 입력을 바탕으로 계획 초안을 만드는 skills-only 보조 도구입니다. Molip 계정에 할 일을 저장하거나, 알림·캘린더 일정을 만들거나, 외부 계정에 접근하지 않습니다. 생성된 계획은 의료·법률·금융 등 전문 자문이 아니며 이용자가 정확성과 적합성을 검토한 뒤 사용해야 합니다. 플러그인 사용에는 OpenAI의 적용되는 약관과 정책도 함께 적용됩니다.":
      "Molip Roadmap是在ChatGPT中根据用户输入生成计划草案的skills-only辅助工具。它不会把任务保存到Molip账户，不会创建提醒或日历事件，也不会访问外部账户。生成的计划不构成医疗、法律、金融或其他专业建议，用户应在使用前审查其准确性和适用性。插件使用还受OpenAI适用条款和政策约束。",
    "몰입 웹 서비스와 Molip Roadmap 플러그인에 관한 도움, 오류 제보, 개인정보와 약관 문의를 접수합니다.":
      "我们受理Molip Web服务和Molip Roadmap插件的帮助请求、错误报告以及隐私和条款咨询。",
    "1. 연락 방법": "1. 联系方式",
    "2. 지원 범위": "2. 支持范围",
    "몰입 웹 서비스의 가입, 계정, 할 일과 집중 기능":
      "Molip Web服务的注册、账户、待办和专注功能",
    "Molip Roadmap 플러그인의 설치, 사용 방법과 결과 오류":
      "Molip Roadmap插件的安装、使用方法和结果错误",
    "개인정보 권리 요청, 개인정보 처리방침과 이용약관 문의":
      "个人信息权利请求以及隐私政策和使用条款咨询",
    "접근성 문제, 보안 우려와 서비스 오류 제보":
      "无障碍问题、安全疑虑和服务错误报告",
    "3. 안전하게 문의하기": "3. 安全咨询",
    "제품 이름, 사용 환경, 발생 시각, 문제를 재현하는 단계와 민감정보를 제거한 화면 설명을 보내 주세요. 비밀번호, 일회용 인증 코드, API 키, 결제 정보, 신분증 번호 또는 전체 ChatGPT 대화 내용을 보내지 마세요. 문의는 확인 후 가능한 범위에서 답변합니다.":
      "请提供产品名称、使用环境、发生时间、复现步骤，以及已移除敏感信息的页面说明。请勿发送密码、一次性验证码、API密钥、支付信息、身份证件号码或完整ChatGPT对话。我们会审核咨询并在合理可行范围内回复。",
    "본문으로 건너뛰기": "跳到主要内容",
  },
};
