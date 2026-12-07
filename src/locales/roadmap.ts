import type { MessageSegment } from "./types";

export const roadmapMessages: MessageSegment = {
  en: {
    "계획 가져오기": "Import plan",
    "완료 기준과 메모": "Success criteria and notes",
    "계획한 일을 모두 마쳤어요": "You’ve finished the planned work",
    "다음 할 일": "Next task",
    "내용 보기": "View details",
    "AI로 새 로드맵 만들기": "Create a new roadmap with AI",
    "만든 계획 가져오기": "Import a plan you made",
    "진행 중인 집중을 마친 뒤 시작할 수 있어요.": "Finish your current focus session to start this task.",

    "+ 기간 추가": "+ Add dates",
    "+ 설명": "+ Description",
    "+ 예상 시간": "+ Estimate",
    "Enter로 계속 추가 · ⌘ Enter로 추가하고 닫기":
      "Enter to keep adding · ⌘ Enter to add and close",
    "Enter로 추가 · ⌘ Enter로 계속 추가":
      "Enter to add · ⌘ Enter to keep adding",
    "“{title}” 단계를 추가했습니다.": "Added the “{title}” stage.",
    "“{title}” 단계를 저장했습니다.": "Saved the “{title}” stage.",
    "“{title}” 단계 편집": "Edit the “{title}” stage",
    "“{title}” 완료": "Complete “{title}”",
    "“{title}” 완료 취소": "Mark “{title}” incomplete",
    "“{title}” 뒤에 단계 추가": "Add a stage after “{title}”",
    "“{title}” 단계에 할 일 추가": "Add a task to the “{title}” stage",
    "“{title}” 할 일을 추가했습니다.": "Added the task “{title}”.",
    "계획의 다음 구간을 이 자리에서 만들어요.":
      "Build the next part of the plan right here.",
    "길": "Path",
    "다음 단계": "Next stage",
    "다음 단계 추가": "Add next stage",
    "단계": "Stage",
    "단계 이름": "Stage name",
    "단계 편집": "Edit stage",
    "단계 편집 기능을 사용하려면 서버 업데이트가 필요합니다.":
      "The server must be updated before stage editing is available.",
    "단계 추가": "Add stage",
    "시작일": "Start date",
    "목표일": "Target date",
    "목표일은 시작일보다 빠를 수 없습니다.":
      "The target date cannot be earlier than the start date.",
    "단계를 저장하지 못했어요. 다시 시도해 주세요.":
      "The stage could not be saved. Please try again.",
    "단계를 추가해 주세요": "Add a stage",
    "로드맵": "Roadmap",
    "로드맵 보기": "Roadmap view",
    "로드맵 보드": "Roadmap board",
    "로드맵을 불러오는 중…": "Loading roadmap…",
    "로드맵을 불러오지 못했습니다.": "The roadmap could not be loaded.",
    "로드맵 기능을 사용하려면 서버 업데이트가 필요합니다. 잠시 후 다시 시도해 주세요.":
      "The server needs an update before Roadmap can be used. Please try again shortly.",
    "로드맵 열기": "Open roadmap",
    "진행 중인 로드맵": "Roadmaps in progress",
    "미분류": "Unassigned",
    "계획일": "Plan date",
    "계획일 없음": "No plan date",
    "일부 로드맵을 불러오지 못했습니다.":
      "Some roadmaps could not be loaded.",
    "보드": "Board",
    "새 단계": "New stage",
    "선택 속성": "Optional properties",
    "예: 베타 준비": "e.g. Beta readiness",
    "예상 시간": "Estimate",
    "예상 소요": "Estimated duration",
    "예정": "Planned",
    "이 단계에 할 일 추가": "Add a task to this stage",
    "이 단계의 할 일을 모두 완료했어요.": "All tasks in this stage are complete.",
    "이 단계에는 아직 할 일이 없습니다.": "There are no tasks in this stage yet.",
    "이름 하나로 시작하고 기간은 나중에 정해도 괜찮아요.":
      "Start with a name. You can set the dates later.",
    "작성 중": "Draft",
    "다른 곳의 변경을 불러왔습니다. 입력 내용을 확인하고 다시 저장해 주세요.":
      "Changes from elsewhere were loaded. Review your input and save again.",
    "저장하지 못했어요. 입력 내용은 그대로 두었어요.":
      "Could not save. Your input is still here.",
    "저장 결과를 확인하지 못했어요. 같은 내용으로 다시 시도해 주세요.":
      "Could not confirm the save. Retry with the same content.",
    "전체 진행률": "Overall progress",
    "오늘의 로드맵": "Today’s roadmap",
    "오늘 목록 {count}개": "{count} in today’s list",
    "오늘 계획": "Planned today",
    "기간 중인 로드맵 단계": "Roadmap stages in progress",
    "기간 중인 단계의 미완료 할 일을 함께 봅니다.":
      "See unfinished tasks from stages that are active today.",
    "완료 {completed}/{total}": "Completed {completed}/{total}",
    "할 일 {count}개 더 보기": "See {count} more tasks",
    "첫 단계 추가": "Add the first stage",
    "첫 로드맵을 시작해 보세요.": "Start your first roadmap.",
    "추가": "Add",
    "추가하는 중…": "Adding…",
    "테이블": "Table",
    "프로젝트 로드맵": "Project roadmap",
    "프로젝트를 만든 뒤 단계를 작은 구간으로 나눌 수 있어요.":
      "Create a project, then divide it into manageable stages.",
    "할 일 이름": "Task name",
    "할 일을 삭제하지 못했습니다.": "The task could not be deleted.",
    "현재 단계": "Current stage",
    "현재 선택한 단계": "Selected stage",

    // /import, and the sentences of plan.ts, goal.ts and the intake rules
    // that it shows (src/plan-import/messages.ts).
    "할 수 있어요": "Doable",
    "빠듯해요": "Tight",
    "기간 안에 어려워요": "Hard to finish in time",
    "한 번에 {minutes}분": "{minutes} min at a time",
    "한 번에 1시간": "1 hour at a time",
    "GPU 사용 가능 여부를 확인하고 있습니다": "Checking whether the GPU can be used",
    "이 기기에서 브라우저 AI를 사용할 수 있습니다": "The browser AI can run on this device",
    "GPU 상태를 확인하지 못했습니다 양식 가져오기를 사용해 주세요":
      "The GPU status could not be checked. Please import using the supported format instead",
    "확장 프로그램에서 전달한 초안입니다 내용을 확인한 뒤 저장해 주세요":
      "This draft came from the browser extension. Review it before saving",
    "전달된 계획의 형식이 올바르지 않습니다": "The plan that was sent is not in a valid format",
    "먼저 목표를 적어 주세요": "Write your goal first",
    "서버 AI는 한 번에 {count}자까지 계획해요 글을 줄여 주세요":
      "The server AI plans up to {count} characters at a time. Please shorten your text",
    "서버 AI가 계획을 만들고 있습니다": "The server AI is creating your plan",
    "AI가 나눈 할 일에 날짜를 배치했어요 오늘 {count}회 더 만들 수 있어요":
      "Dates are set for the tasks the AI split out. You can create {count} more today",
    "서버 AI가 계획을 만들지 못했습니다": "The server AI could not create a plan",
    "서버 AI로 만들려면 먼저 동의해 주세요": "To create with the server AI, agree first",
    "동의를 저장하고 있습니다": "Saving your consent",
    "동의를 저장하지 못했습니다": "Your consent could not be saved",
    "아직 할 일이 구체적이지 않은 목표입니다 목표로 계획을 만들어 볼게요 기간과 쓸 수 있는 시간을 알려 주세요":
      "This goal has no concrete tasks yet, so let’s make a plan from the goal. Tell us the period and the time you have",
    "AI 초안을 만들었습니다 입력한 조건과 비교해 주세요":
      "The AI draft is ready. Compare it with the conditions you entered",
    "계획을 정리했습니다": "The plan is organized",
    "계획을 정리하지 못했습니다": "The plan could not be organized",
    "선택한 목표 유형에 맞춘 기본 초안입니다 AI가 생성한 결과가 아닙니다":
      "This is a basic draft for the goal type you chose. It was not generated by AI",
    "기본 초안을 만들었습니다 나에게 맞게 수정해 주세요":
      "The basic draft is ready. Adjust it to fit you",
    "정리를 취소했습니다 입력한 글은 그대로 있습니다":
      "Organizing was canceled. Your text is still here",
    "저장하지 못했습니다 같은 내용으로 다시 시도해 주세요":
      "Could not save. Please try again with the same content",
    "아래 목표와 조건으로 2~3단계, 전체 6개 이하의 작은 행동을 제안해 줘 모르는 개인 사정은 지어내지 마":
      "Suggest small actions for the goal and conditions below: 2–3 stages with no more than 6 actions in total. Do not make up personal circumstances you do not know",
    "복사 권한이 없습니다 프롬프트를 드래그해서 직접 복사해 주세요":
      "No permission to copy. Select the prompt and copy it yourself",
    "목표": "Goal",
    "붙여넣기": "Paste",
    "확인": "Review",
    "로그인하면 서버 AI를 쓸 수 있어요": "Log in to use the server AI",
    "사용 가능 여부를 확인하고 있어요": "Checking availability",
    "오늘 사용량을 모두 썼어요 내일 다시 쓸 수 있어요":
      "You’ve used today’s limit. You can use it again tomorrow",
    "오늘 {count}회 남음": "{count} left today",
    "이 기기 AI 초안": "On-device AI draft",
    "이 기기 AI로 정리": "Organized by on-device AI",
    "기본 초안": "Basic draft",
    "가져온 계획": "Imported plan",
    "아직 모름": "Not sure yet",
    "{label} 직접 입력": "{label} (your own answer)",
    "언제까지": "By when",
    "예: 12월 20일까지, 10주 동안": "e.g. by December 20, for 10 weeks",
    "목표 구체화": "Goal details",
    "완료했을 때 어떤 모습이면 좋을까요": "What should it look like when you’re done?",
    "원하는 결과 예시": "Example results",
    "한 번에 쓸 수 있는 시간": "Time per session",
    "이 기기에서만 만들기": "Create on this device only",
    "자유로운 글도 정리해요": "Free-form text works too",
    "목표를 밖으로 보내지 않아요 이 기기의 브라우저 AI가 목표 유형별 예시 행동 가운데 맞는 것을 골라요":
      "Your goal never leaves this device. The browser AI here picks fitting actions from the examples for each goal type",
    "표나 자유로운 문장은 이 기기의 브라우저 AI로 양식에 맞춰 정리해요 글은 밖으로 보내지 않아요":
      "The browser AI on this device organizes tables and free-form text into the format. Your text never leaves this device",
    "모델을 내려받아 이 기기에서 AI 사용": "Download the model and use AI on this device",
    "처음 한 번 약 0.9 GB를 내려받아요 · Qwen 2.5 1.5B · GPU 메모리 약 1.6 GB":
      "About 0.9 GB is downloaded once, the first time · Qwen 2.5 1.5B · About 1.6 GB of GPU memory",
    "내려받은 모델은 이 브라우저의 캐시 저장공간에 보관돼요 ‘모델 삭제’를 누르면 지워져요":
      "The downloaded model is kept in this browser’s cache storage. Select ‘Delete model’ to remove it",
    "이 기기에서 만들기": "Create on this device",
    "브라우저 AI로 정리": "Organize with browser AI",
    "이 도구의 AI 모델 캐시를 삭제했어요": "Deleted this tool’s AI model cache",
    "모델 캐시를 삭제하지 못했어요": "The model cache could not be deleted",
    "모델 삭제": "Delete model",
    "AI 입력은 최대 {count}자 · 기기에 따라 준비 시간이 길 수 있어요":
      "AI input up to {count} characters · Setup can take a while on some devices",
    "AI 초안 생성 중": "Generating AI draft",
    "AI 모델 준비 진행률": "AI model setup progress",
    "{seconds}초 경과 · 초안 생성 중 응답이 45초 이상 멈추면 종료해요":
      "{seconds}s elapsed · Drafting stops if the reply stalls for 45 seconds or more",
    "목표 입력": "Goal input",
    "이루고 싶은 것": "What you want to achieve",
    "예: 8주 동안 영어 회화를 늘리고 싶어":
      "e.g. I want to improve my spoken English over 8 weeks",
    "예: 갓생살기, 이사 준비하기, 포트폴리오 만들기":
      "e.g. build better daily habits, prepare for a move, make a portfolio",
    "{count}/{max}자": "{count}/{max} characters",
    "쓸 수 있는 시간": "Time you have",
    "예: 평일 저녁 40분, 토요일 오전 2시간":
      "e.g. 40 min on weekday evenings, 2 hours on Saturday mornings",
    "이미 만든 계획 붙여넣기 · 다른 방법": "Paste a plan you already made · Other ways",
    "AI 없이 목표 유형에 맞는 예시 행동으로 채워요 날짜는 정하지 않아요":
      "Fills in example actions for the goal type without AI. No dates are set",
    "기본 초안 만들기": "Create basic draft",
    "계획 사전 확인": "Before planning",
    "쓸 수 있는 시간과 기간을 알려 주면 날짜를 더 정확히 계산해요":
      "Tell us the time you have and the period to get more accurate dates",
    "쓸 수 있는 시간을 알려 주면 날짜를 더 정확히 계산해요":
      "Tell us the time you have to get more accurate dates",
    "기간을 알려 주면 날짜를 더 정확히 계산해요": "Tell us the period to get more accurate dates",
    "위에서 고르거나 직접 적어 주세요 답변에는 하루 사용량이 들지 않아요 답하지 않으면 AI가 값을 가정할 수 있어요":
      "Choose above or write your own. Answering does not use your daily limit. If you skip it, the AI may assume a value",
    "이대로 만들기": "Create as is",
    "답변 반영해 만들기": "Create with my answers",
    "적은 목표를 미국 Anthropic의 Claude로 보내 초안을 만드는 데 동의해요. 원문은 저장하지 않아요.":
      "I agree to send the goal I write to Anthropic’s Claude in the United States to create a draft. The original text is not stored.",
    "자세히": "Details",
    "버튼을 누를 때만 그 목표를 보내요 몰입은 목표 원문을 저장하지 않고, 만든 초안은 같은 요청을 다시 받을 수 있도록 24시간만 보관해요 동의하지 않아도 아래 다른 방법은 그대로 쓸 수 있어요 건강, 재무 같은 민감한 정보는 적지 않는 것을 권해요":
      "The goal is sent only when you press the button. Molip does not store the original goal and keeps the created draft for only 24 hours so the same request can be answered again. Without agreeing, you can still use the other ways below. We recommend not writing sensitive information such as health or finances",
    "만드는 중 · {seconds}초": "Creating · {seconds}s",
    "계획 만들기": "Create plan",
    "다른 방법으로 시작하기": "Start another way",
    "이미 만든 계획 붙여넣기": "Paste a plan you already made",
    "AI 답변, 메모, 체크리스트를 그대로 가져와요 JSON 파일도 열 수 있어요":
      "Bring in AI answers, notes or checklists as they are. You can also open a JSON file",
    "목표를 밖으로 보내지 않아요. 처음 한 번 약 0.9GB를 내려받아요":
      "Your goal never leaves this device. About 0.9GB is downloaded the first time",
    "AI 없이 기본 초안으로 시작": "Start with a basic draft, no AI",
    "목표 유형에 맞는 예시 행동으로 빈 틀을 채워요":
      "Fills an empty outline with example actions for the goal type",
    "AI가 만든 결과가 아니에요 목표 유형별 예시 행동으로 채우고, 날짜는 정하지 않아요":
      "This is not made by AI. It fills in example actions for each goal type and sets no dates",
    "AI를 통해 계획을 만들고 있나요": "Making your plan with an AI?",
    "적어 둔 목표와 조건이 프롬프트에 함께 들어가요":
      "The goal and conditions you wrote are included in the prompt",
    "복사했어요": "Copied",
    "프롬프트 복사": "Copy prompt",
    "클릭해서 복사": "Click to copy",
    "계획 붙여넣기": "Paste a plan",
    "마크다운, 자유로운 문장, Molip JSON 모두 괜찮아요":
      "Markdown, free-form text and Molip JSON all work",
    "예제로 시작": "Start from an example",
    "원본 계획": "Original plan",
    "# 나의 계획\n## 첫 번째 단계\n- 해야 할 일\n\n또는 AI의 답변을 그대로 붙여넣으세요":
      "# My plan\n## First stage\n- Something to do\n\nOr paste an AI’s answer as it is",
    "{count}자": "{count} characters",
    "JSON 파일 열기": "Open JSON file",
    "48 KB 이내 파일을 선택해 주세요": "Choose a file of 48 KB or less",
    "양식으로 정리": "Organize into the format",
    "어떤 양식을 지원하나요": "Which formats are supported?",
    "# 프로젝트, ## 단계, - 할 일 형태와 Molip JSON을 바로 읽어요 표나 자유로운 문장은 아래 브라우저 AI로 정리해 주세요":
      "Outlines with # project, ## stage and - task lines, and Molip JSON, are read directly. Organize tables or free-form text with the browser AI below",
    "가져올 계획": "Plan to import",
    "계획 요약": "Plan summary",
    "이름 없는 계획": "Untitled plan",
    "기간": "Period",
    "{date}까지": "Until {date}",
    "정하지 않음": "Not set",
    "예상 마무리": "Expected finish",
    "계산하지 않음": "Not calculated",
    "주 {minutes}분": "{minutes} min a week",
    "알 수 없음": "Unknown",
    "할 일 합계": "Total tasks",
    "{count}개 · {minutes}분": "{count} tasks · {minutes} min",
    "쓸 수 있는 시간을 알 수 없어 날짜를 정하지 않았어요":
      "Dates were not set because the time you have is unknown",
    "쓸 수 있는 시간을 몰라 목표 범위만 보고 판단했어요":
      "Without the time you have, this was judged from the goal’s scope only",
    "단계와 할 일을 바로 고칠 수 있고, 날짜는 자동으로 확정하지 않아요":
      "You can edit stages and tasks right away. Dates are not fixed automatically",
    "쓸 수 있는 시간을 알 수 없어 가정으로 계산했어요":
      "The time you have is unknown, so an assumed value was used",
    "기간을 알 수 없어 기간 없이 계산했어요":
      "The period is unknown, so it was calculated without one",
    "조건 바꿔서 다시 만들기": "Change conditions and create again",
    "붙여넣은 글 고치기": "Edit the pasted text",
    "입력한 목표와 답은 그대로 남아요 다시 만들면 하루 사용량 1회를 사용해요":
      "Your goal and answers stay as they are. Creating again uses 1 of today’s uses",
    "AI가 가정한 것": "What the AI assumed",
    "확인할 질문": "Questions to check",
    "운영 규칙": "Ground rules",
    "안전 안내": "Safety notes",
    "단계와 할 일": "Stages and tasks",
    "AI가 나눈 할 일에 몰입이 날짜를 배치했어요 저장 전에 모두 바꿀 수 있어요":
      "Molip set dates for the tasks the AI split out. You can change everything before saving",
    "저장 전에 이름, 메모, 일정을 모두 고칠 수 있어요":
      "You can edit names, notes and schedules before saving",
    "{stages}단계 · {tasks}개 할 일": "{stages} stages · {tasks} tasks",
    "단계 {stage} 이름": "Stage {stage} name",
    "단계 {stage} 할 일 {task}": "Stage {stage}, task {task}",
    "할 일 {task} 제거": "Remove task {task}",
    "메모 · 일정": "Notes · Schedule",
    "메모 있음": "Has notes",
    "예정일": "Planned date",
    "소요 시간(분) · 미정은 0": "Duration (min) · 0 if undecided",
    "2 · 기본": "2 · Default",
    "새 할 일": "New task",
    "단계 설명과 기간": "Stage description and dates",
    "설명": "Description",
    "종료일": "End date",
    "JSON 내려받기": "Download JSON",
    "저장 결과를 확인할 때까지 초안을 유지해요 같은 내용으로 다시 시도해 주세요 수정본이 필요하면 JSON을 내려받을 수 있어요":
      "The draft is kept until the save result is confirmed. Try again with the same content. If you need an edited copy, you can download the JSON",
    "저장 연결 다시 확인": "Check the save connection again",
    "Molip 확인 화면을 열었어요 그곳에서 저장을 완료해 주세요":
      "The Molip review screen is open. Finish saving there",
    "새 로드맵을 저장했어요": "Saved the new roadmap",
    "다른 계획 가져오기": "Import another plan",
    "저장할 계정": "Saving to",
    "미리보기는 로그인 없이 쓸 수 있어요 저장하려면 Molip에 로그인해 주세요":
      "You can preview without logging in. To save, log in to Molip",
    "로그인 / 계정 확인": "Log in / Check account",
    "Molip 확인 화면에서 저장을 마쳐요 그 전까지 Molip에는 아무것도 추가되지 않아요":
      "You finish saving on the Molip review screen. Nothing is added to Molip before then",
    "저장하기 전까지 Molip에는 아무것도 추가되지 않아요":
      "Nothing is added to Molip until you save",
    "내용을 확인했고 새 로드맵으로 가져옵니다":
      "I’ve reviewed it and will import it as a new roadmap",
    "다시 만들기": "Create again",
    "Molip에서 저장하기": "Save in Molip",
    "새 로드맵으로 저장": "Save as new roadmap",
    "진행 단계": "Progress",
    "진행 단계 3단계 중 {step}단계": "Progress: step {step} of 3",
    "내 로드맵으로": "Go to my roadmaps",
    "목표를 적으면 계획이 됩니다": "Write a goal, get a plan",
    "단계와 할 일은 AI가 나누고, 날짜와 가능 여부는 몰입이 계산해요. 저장 전에 모두 고칠 수 있어요.":
      "AI splits the stages and tasks, and Molip works out the dates and whether it fits. You can edit everything before saving.",
    "목표와 조건을 고르면 예시 행동으로 시작용 초안을 만들어요. 날짜는 정하지 않고, 저장 전에 모두 고칠 수 있어요.":
      "Choose a goal and conditions to get a starter draft of example actions. No dates are set, and you can edit everything before saving.",
    "목표로 계획 만들기": "Make a plan from a goal",
    "이미 만든 계획 가져오기": "Import a plan you already made",
    "AI가 만든 글, 메모, 체크리스트": "Text from an AI, notes, checklists",
    "어디서 만든 계획이든 Molip의 할 일로 가져와요":
      "Wherever you made the plan, bring it into Molip as tasks",
    "서버 AI로 만들 때만 적은 목표를 Anthropic의 Claude로 보내요 원문은 서버에 저장하지 않아요":
      "Your goal is sent to Anthropic’s Claude only when you create with the server AI. The original text is not stored on the server",
    "정리와 초안은 이 기기에서 처리해요": "Organizing and drafting happen on this device",
    "저장을 선택하면 정리한 계획만 Molip으로 전달돼요":
      "Only the organized plan is sent to Molip when you choose to save",
    "Molip 메인 화면에서 약관 동의를 완료해 주세요":
      "Please finish agreeing to the terms on the Molip main screen",
    "확장 프로그램의 계획을 읽지 못했습니다 JSON 파일로 가져와 주세요":
      "The plan from the extension could not be read. Please import it as a JSON file",
    "전달 시간이 만료되었습니다 확장 프로그램에서 다시 보내거나 JSON 파일을 열어 주세요":
      "The handoff expired. Send it again from the extension or open a JSON file",
    "현재 연결된 서버는 저장 기능 업데이트 전이거나 연결을 확인하지 못했습니다 계획 정리·수정·JSON 내려받기를 먼저 검증할 수 있습니다":
      "The connected server has not been updated for saving yet, or the connection could not be checked. You can still try organizing, editing and downloading JSON first",
    "먼저 Molip에 로그인하고 약관 동의를 완료해 주세요":
      "Log in to Molip and finish agreeing to the terms first",
    "서버의 가져오기 기능을 먼저 업데이트해 주세요":
      "The server’s import feature needs an update first",
    "이 브라우저에서는 GPU를 사용할 수 없습니다. 양식 가져오기와 계획 요청문 복사는 가능합니다.":
      "This browser cannot use the GPU. You can still import using the format and copy the plan prompt.",
    "이 기기는 AI 모델의 GPU 조건을 충족하지 않습니다. 양식 가져오기나 계획 요청문을 사용해 주세요.":
      "This device does not meet the AI model’s GPU requirements. Please import using the format or use the plan prompt.",
    "AI 실행을 취소했습니다.": "The AI run was canceled.",
    "이미 AI가 실행 중입니다. 완료되거나 취소한 뒤 다시 시도해 주세요.":
      "The AI is already running. Try again after it finishes or you cancel it.",
    "AI 모델을 준비합니다. 첫 사용 시 약 0.9 GB를 내려받습니다.":
      "Preparing the AI model. About 0.9 GB is downloaded the first time.",
    "AI 실행 파일을 불러오지 못했습니다. 연결을 확인해 주세요.":
      "The AI runtime files could not be loaded. Check your connection.",
    "브라우저의 AI 실행이 중단됐습니다. 다른 AI 탭을 닫고 다시 시도해 주세요.":
      "The browser stopped running the AI. Close other AI tabs and try again.",
    "AI 모델 준비 {percent}% · 다운로드와 기기 준비 중입니다.":
      "AI model setup {percent}% · Downloading and preparing the device.",
    "모델 준비 시간이 초과됐습니다. 인터넷 연결과 기기의 여유 메모리를 확인한 뒤 다시 시도해 주세요.":
      "Model setup timed out. Check your internet connection and the device’s free memory, then try again.",
    "모델 준비 완료 · 첫 응답을 기다리고 있습니다.": "Model ready · Waiting for the first reply.",
    "AI가 응답을 시작하지 못했습니다. 다시 시도해 주세요.":
      "The AI could not start replying. Please try again.",
    "AI가 초안을 작성하고 있습니다 · {count}자 작성":
      "The AI is writing a draft · {count} characters so far",
    "AI 생성 시간이 초과됐습니다. 목표를 작게 나누거나 계획 요청문을 사용해 주세요.":
      "AI generation timed out. Split the goal into smaller parts or use the plan prompt.",
    "AI 실행에 실패했습니다. 다시 시도하거나 계획 요청문을 이용해 주세요.":
      "The AI run failed. Try again or use the plan prompt.",
    "AI는 한 번에 {count}자까지 정리합니다. 글을 나누거나 JSON 양식으로 가져와 주세요.":
      "The AI organizes up to {count} characters at a time. Split the text or import it in the JSON format.",
    "AI가 정리한 초안입니다. 원문과 비교해 누락되거나 바뀐 할 일이 없는지 확인해 주세요.":
      "This draft was organized by AI. Compare it with the original to check that no task is missing or changed.",
    "날짜와 소요 시간은 실제 일정을 확인해 직접 입력해 주세요.":
      "Check your actual schedule and enter dates and durations yourself.",
    "AI가 준비 행동을 고르고 있습니다 · 1/3": "The AI is choosing actions to prepare · 1/3",
    "AI가 실행 행동을 고르고 있습니다 · 2/3":
      "The AI is choosing actions to carry out · 2/3",
    "AI가 점검 행동을 고르고 있습니다 · 3/3": "The AI is choosing actions to review · 3/3",
    "AI가 확인한 조건을 참고해 준비된 행동 후보에서 고른 시작용 초안입니다. 자유롭게 수정해 주세요.":
      "This starter draft was picked by AI from prepared action candidates, based on the conditions it checked. Edit it freely.",
    "AI 응답이 멈췄습니다. 다시 시도하거나 계획 요청문을 다른 AI에서 사용해 주세요.":
      "The AI reply stalled. Try again or use the plan prompt with another AI.",
    "AI 초안이 너무 길어졌습니다. 더 작은 목표로 다시 시도해 주세요.":
      "The AI draft got too long. Try again with a smaller goal.",
    "AI가 초안을 끝까지 만들지 못했습니다. 내용을 줄여 다시 시도해 주세요.":
      "The AI could not finish the draft. Shorten the content and try again.",
    "이제부터 내가 요청하는 계획은 Molip에 붙여넣을 수 있도록 아래 JSON 형식으로 작성해 줘. JSON 코드 블록 하나만 출력하고, 원문에 없는 날짜와 소요 시간은 만들지 마. 날짜는 YYYY-MM-DD 또는 null, 소요 시간 미정은 0. 단계 12개, 단계당 할 일 25개, 전체 할 일 100개 이내로 작성해 줘.\n{\"project\":{\"name\":\"계획 제목\"},\"stages\":[{\"title\":\"단계 제목\",\"tasks\":[{\"title\":\"할 일\",\"notes\":\"상세 내용\",\"estimate_minutes\":0,\"scheduled_date\":null}]}]}":
      "From now on, write the plans I ask for in the JSON format below so I can paste them into Molip. Output only one JSON code block, and do not invent dates or durations that are not in the original. Dates are YYYY-MM-DD or null; use 0 for an unknown duration. Keep it within 12 stages, 25 tasks per stage and 100 tasks in total.\n{\"project\":{\"name\":\"Plan title\"},\"stages\":[{\"title\":\"Stage title\",\"tasks\":[{\"title\":\"Task\",\"notes\":\"Details\",\"estimate_minutes\":0,\"scheduled_date\":null}]}]}",
    "언제, 얼마나 시간을 쓸 수 있나요": "When, and how much time, can you spend?",
    "얼마나 오래, 또는 언제까지 할까요": "For how long, or until when?",
    "평일 하루 30분": "30 min on weekdays",
    "매일 15분": "15 min every day",
    "평일 하루 1시간": "1 hour on weekdays",
    "주말 하루 2시간": "2 hours a day on weekends",
    "주 3회 1시간": "1 hour, 3 times a week",
    "2주 동안": "For 2 weeks",
    "4주 동안": "For 4 weeks",
    "8주 동안": "For 8 weeks",
    "3개월 동안": "For 3 months",
    "미정": "Undecided",
    "완료했는지 확인할 수 있는 결과를 적어 주세요.":
      "Write a result you can check off when it’s done.",
    "단계 설명": "Stage description",
    "{label}: 1~{max}자 이내로 입력해 주세요.": "{label}: enter 1 to {max} characters.",
    "숫자는 0~{max} 사이의 정수여야 합니다.":
      "Numbers must be whole numbers from 0 to {max}.",
    "원문의 숫자 또는 날짜({numbers})가 초안에 보이지 않습니다. 수량·기한을 원문과 비교해 보완해 주세요.":
      "Numbers or dates from the original ({numbers}) are not in the draft. Compare quantities and deadlines with the original and fill them in.",
    "AI가 계획 앞뒤에 덧붙인 설명 {count}줄은 할 일로 가져오지 않았습니다.":
      "{count} lines of explanation the AI added around the plan were not imported as tasks.",
    "직접 입력한 조건: {outcome} / 기간: {period} / 한 번에 쓸 시간: {minutes}":
      "Your conditions: {outcome} / Period: {period} / Time per session: {minutes}",
    "목표는 {max}자 이내로 적어 주세요": "Keep the goal within {max} characters",
    "올바른 계획 객체가 필요합니다.": "A valid plan object is required.",
    "허용되지 않은 항목이 있습니다. 계획 양식을 확인해 주세요.":
      "The plan has fields that are not allowed. Check the plan format.",
    "날짜는 YYYY-MM-DD 형식으로 입력해 주세요.": "Enter dates as YYYY-MM-DD.",
    "존재하지 않는 날짜입니다.": "That date does not exist.",
    "먼저 계획을 붙여넣어 주세요.": "Paste a plan first.",
    "계획이 너무 깁니다. 48 KB 이내로 나누어 주세요.":
      "The plan is too long. Split it into parts of 48 KB or less.",
    "프로젝트 색상을 확인해 주세요.": "Check the project color.",
    "단계는 1~12개까지 가져올 수 있습니다.": "You can import 1 to 12 stages.",
    "단계의 시작일이 종료일보다 늦습니다.": "A stage’s start date is after its end date.",
    "각 단계에는 할 일이 1~25개 필요합니다.": "Each stage needs 1 to 25 tasks.",
    "할 일의 날짜가 단계 기간을 벗어납니다.": "A task’s date falls outside its stage’s dates.",
    "한 번에 할 일 100개까지 가져올 수 있습니다.": "You can import up to 100 tasks at a time.",
    "정리한 계획이 너무 큽니다. 나누어 가져와 주세요.":
      "The organized plan is too large. Import it in parts.",
    "JSON 형식을 읽을 수 없습니다. 괄호와 쉼표를 확인해 주세요.":
      "The JSON could not be read. Check the brackets and commas.",
    "프로젝트 제목은 맨 위에 한 번만 입력해 주세요.":
      "Put the project title once, at the very top.",
    "이 글은 양식으로 바로 읽기 어렵습니다. 브라우저 AI로 정리하거나 ‘# 프로젝트 / ## 단계 / - 할 일’ 양식을 사용해 주세요.":
      "This text can’t be read as the format directly. Organize it with the browser AI or use the ‘# project / ## stage / - task’ format.",
    "AI가 계획 대신 안내 문구를 섞어 출력했습니다. 다시 시도하거나 양식으로 가져와 주세요.":
      "The AI mixed its instructions into the plan. Try again or import using the format.",
    "날짜와 소요 시간은 제목에 적혀 있어도 자동 배정하지 않았습니다. 미리보기에서 확인해 주세요.":
      "Dates and durations were not assigned automatically, even when written in titles. Check them in the preview.",
    "들여쓴 내용은 바로 위 할 일의 메모에 보존했습니다.":
      "Indented lines were kept as notes on the task above them.",
    "AI의 하위 제목을 각각의 단계로 정리했습니다. 단계 순서를 확인해 주세요.":
      "The AI’s subheadings were turned into separate stages. Check the stage order.",
    "목표는 120자 이내로 적어 주세요. 긴 계획은 ‘계획 가져오기’를 이용해 주세요.":
      "Keep the goal within 120 characters. For a longer plan, use ‘Paste a plan you already made’.",
    "원하는 결과를 8~400자로 구체적으로 적어 주세요.":
      "Describe the result you want in 8 to 400 characters.",
    "기간을 선택하거나 80자 이내로 적어 주세요. 아직 모르면 ‘미정’을 선택하세요.":
      "Choose a period or write one in 80 characters or less. If you don’t know yet, choose ‘Not sure yet’.",
    "한 번에 쓸 수 있는 시간을 선택해 주세요.": "Choose the time you can spend per session.",
    "AI가 행동 선택을 완료하지 못했습니다. ‘기본 초안 만들기’로 바로 시작할 수 있습니다.":
      "The AI could not finish choosing actions. You can start right away with ‘Create basic draft’.",
    "AI의 행동 선택을 확인하지 못했습니다. ‘기본 초안 만들기’를 이용해 주세요.":
      "The AI’s choice of actions could not be confirmed. Use ‘Create basic draft’.",
    "AI의 행동 선택을 확인하지 못했습니다. 기본 초안으로 바로 시작할 수 있습니다.":
      "The AI’s choice of actions could not be confirmed. You can start right away with a basic draft.",
    "AI의 행동 선택을 확인하지 못했습니다. 기본 초안을 이용해 주세요.":
      "The AI’s choice of actions could not be confirmed. Use a basic draft.",
    "시작용 초안입니다. 실제 일정·준비물·개인 사정에 맞게 수정해 주세요. 날짜와 소요 시간은 자동 확정하지 않았습니다.":
      "This is a starter draft. Adjust it to your real schedule, supplies and circumstances. Dates and durations were not fixed automatically.",
  },
  ja: {
    "계획 가져오기": "計画を取り込む",
    "완료 기준과 메모": "完了条件とメモ",
    "계획한 일을 모두 마쳤어요": "計画したタスクがすべて完了しました",
    "다음 할 일": "次のタスク",
    "내용 보기": "詳細を見る",
    "AI로 새 로드맵 만들기": "AIで新しいロードマップを作成",
    "만든 계획 가져오기": "作成した計画を取り込む",
    "진행 중인 집중을 마친 뒤 시작할 수 있어요.": "進行中の集中を終了すると開始できます。",

    "+ 기간 추가": "+ 期間を追加",
    "+ 설명": "+ 説明",
    "+ 예상 시간": "+ 見積時間",
    "Enter로 계속 추가 · ⌘ Enter로 추가하고 닫기":
      "Enterで続けて追加 · ⌘ Enterで追加して閉じる",
    "Enter로 추가 · ⌘ Enter로 계속 추가":
      "Enterで追加 · ⌘ Enterで続けて追加",
    "“{title}” 단계를 추가했습니다.": "ステージ「{title}」を追加しました。",
    "“{title}” 단계를 저장했습니다.": "ステージ「{title}」を保存しました。",
    "“{title}” 단계 편집": "ステージ「{title}」を編集",
    "“{title}” 완료": "「{title}」を完了にする",
    "“{title}” 완료 취소": "「{title}」を未完了に戻す",
    "“{title}” 뒤에 단계 추가": "「{title}」の後にステージを追加",
    "“{title}” 단계에 할 일 추가": "ステージ「{title}」にタスクを追加",
    "“{title}” 할 일을 추가했습니다.": "タスク「{title}」を追加しました。",
    "계획의 다음 구간을 이 자리에서 만들어요.":
      "計画の次の区間をここで作成します。",
    "길": "パス",
    "다음 단계": "次のステージ",
    "다음 단계 추가": "次のステージを追加",
    "단계": "ステージ",
    "단계 이름": "ステージ名",
    "단계 편집": "ステージを編集",
    "단계 편집 기능을 사용하려면 서버 업데이트가 필요합니다.":
      "ステージ編集を使用するにはサーバーの更新が必要です。",
    "단계 추가": "ステージを追加",
    "시작일": "開始日",
    "목표일": "目標日",
    "목표일은 시작일보다 빠를 수 없습니다.":
      "目標日は開始日より前に設定できません。",
    "단계를 저장하지 못했어요. 다시 시도해 주세요.":
      "ステージを保存できませんでした。もう一度お試しください。",
    "단계를 추가해 주세요": "ステージを追加してください",
    "로드맵": "ロードマップ",
    "로드맵 보기": "ロードマップ表示",
    "로드맵 보드": "ロードマップボード",
    "로드맵을 불러오는 중…": "ロードマップを読み込み中…",
    "로드맵을 불러오지 못했습니다.": "ロードマップを読み込めませんでした。",
    "로드맵 기능을 사용하려면 서버 업데이트가 필요합니다. 잠시 후 다시 시도해 주세요.":
      "ロードマップを使うにはサーバーの更新が必要です。しばらくしてからもう一度お試しください。",
    "로드맵 열기": "ロードマップを開く",
    "진행 중인 로드맵": "進行中のロードマップ",
    "미분류": "未分類",
    "계획일": "予定日",
    "계획일 없음": "予定日なし",
    "일부 로드맵을 불러오지 못했습니다.":
      "一部のロードマップを読み込めませんでした。",
    "보드": "ボード",
    "새 단계": "新しいステージ",
    "선택 속성": "任意の項目",
    "예: 베타 준비": "例：ベータ準備",
    "예상 시간": "見積時間",
    "예상 소요": "予想所要時間",
    "예정": "予定",
    "이 단계에 할 일 추가": "このステージにタスクを追加",
    "이 단계의 할 일을 모두 완료했어요.": "このステージのタスクはすべて完了しました。",
    "이 단계에는 아직 할 일이 없습니다.": "このステージにはまだタスクがありません。",
    "이름 하나로 시작하고 기간은 나중에 정해도 괜찮아요.":
      "まず名前だけで始め、期間は後から設定できます。",
    "작성 중": "下書き",
    "다른 곳의 변경을 불러왔습니다. 입력 내용을 확인하고 다시 저장해 주세요.":
      "別の場所での変更を読み込みました。入力内容を確認して、もう一度保存してください。",
    "저장하지 못했어요. 입력 내용은 그대로 두었어요.":
      "保存できませんでした。入力内容はそのまま残っています。",
    "저장 결과를 확인하지 못했어요. 같은 내용으로 다시 시도해 주세요.":
      "保存結果を確認できませんでした。同じ内容でもう一度お試しください。",
    "전체 진행률": "全体の進捗",
    "오늘의 로드맵": "今日のロードマップ",
    "오늘 목록 {count}개": "今日のリストに{count}件",
    "오늘 계획": "今日の予定",
    "기간 중인 로드맵 단계": "進行中のロードマップステージ",
    "기간 중인 단계의 미완료 할 일을 함께 봅니다.":
      "今日進行中のステージにある未完了タスクを確認します。",
    "완료 {completed}/{total}": "完了 {completed}/{total}",
    "할 일 {count}개 더 보기": "さらに{count}件のタスクを見る",
    "첫 단계 추가": "最初のステージを追加",
    "첫 로드맵을 시작해 보세요.": "最初のロードマップを始めましょう。",
    "추가": "追加",
    "추가하는 중…": "追加中…",
    "테이블": "テーブル",
    "프로젝트 로드맵": "プロジェクトロードマップ",
    "프로젝트를 만든 뒤 단계를 작은 구간으로 나눌 수 있어요.":
      "プロジェクトを作成し、進行を小さなステージに分けられます。",
    "할 일 이름": "タスク名",
    "할 일을 삭제하지 못했습니다.": "タスクを削除できませんでした。",
    "현재 단계": "現在のステージ",
    "현재 선택한 단계": "選択中のステージ",

    // /import, and the sentences of plan.ts, goal.ts and the intake rules
    // that it shows (src/plan-import/messages.ts).
    "할 수 있어요": "達成できそうです",
    "빠듯해요": "ぎりぎりです",
    "기간 안에 어려워요": "期間内は難しそうです",
    "한 번에 {minutes}분": "1回{minutes}分",
    "한 번에 1시간": "1回1時間",
    "GPU 사용 가능 여부를 확인하고 있습니다": "GPUを使えるか確認しています",
    "이 기기에서 브라우저 AI를 사용할 수 있습니다": "この端末でブラウザAIを使えます",
    "GPU 상태를 확인하지 못했습니다 양식 가져오기를 사용해 주세요":
      "GPUの状態を確認できませんでした。形式に沿った取り込みを使ってください",
    "확장 프로그램에서 전달한 초안입니다 내용을 확인한 뒤 저장해 주세요": "拡張機能から届いた下書きです。内容を確認してから保存してください",
    "전달된 계획의 형식이 올바르지 않습니다": "届いた計画の形式が正しくありません",
    "먼저 목표를 적어 주세요": "まず目標を入力してください",
    "서버 AI는 한 번에 {count}자까지 계획해요 글을 줄여 주세요":
      "サーバーAIが一度に計画できるのは{count}文字までです。文章を短くしてください",
    "서버 AI가 계획을 만들고 있습니다": "サーバーAIが計画を作成しています",
    "AI가 나눈 할 일에 날짜를 배치했어요 오늘 {count}회 더 만들 수 있어요":
      "AIが分けたタスクに日付を割り当てました。今日はあと{count}回作成できます",
    "서버 AI가 계획을 만들지 못했습니다": "サーバーAIが計画を作成できませんでした",
    "서버 AI로 만들려면 먼저 동의해 주세요": "サーバーAIで作成するには、先に同意してください",
    "동의를 저장하고 있습니다": "同意を保存しています",
    "동의를 저장하지 못했습니다": "同意を保存できませんでした",
    "아직 할 일이 구체적이지 않은 목표입니다 목표로 계획을 만들어 볼게요 기간과 쓸 수 있는 시간을 알려 주세요":
      "まだ具体的なタスクになっていない目標です。目標から計画を作りましょう。期間と使える時間を教えてください",
    "AI 초안을 만들었습니다 입력한 조건과 비교해 주세요": "AIの下書きを作成しました。入力した条件と見比べてください",
    "계획을 정리했습니다": "計画を整理しました",
    "계획을 정리하지 못했습니다": "計画を整理できませんでした",
    "선택한 목표 유형에 맞춘 기본 초안입니다 AI가 생성한 결과가 아닙니다":
      "選んだ目標の種類に合わせた基本の下書きです。AIが生成したものではありません",
    "기본 초안을 만들었습니다 나에게 맞게 수정해 주세요": "基本の下書きを作成しました。自分に合わせて修正してください",
    "정리를 취소했습니다 입력한 글은 그대로 있습니다": "整理をキャンセルしました。入力した文章はそのまま残っています",
    "저장하지 못했습니다 같은 내용으로 다시 시도해 주세요": "保存できませんでした。同じ内容でもう一度お試しください",
    "아래 목표와 조건으로 2~3단계, 전체 6개 이하의 작은 행동을 제안해 줘 모르는 개인 사정은 지어내지 마":
      "以下の目標と条件で、2〜3ステージ、合計6個以下の小さな行動を提案して。分からない個人の事情は作らないで",
    "복사 권한이 없습니다 프롬프트를 드래그해서 직접 복사해 주세요": "コピーの権限がありません。プロンプトを選択して自分でコピーしてください",
    "목표": "目標",
    "붙여넣기": "貼り付け",
    "확인": "確認",
    "로그인하면 서버 AI를 쓸 수 있어요": "ログインするとサーバーAIを使えます",
    "사용 가능 여부를 확인하고 있어요": "利用できるか確認しています",
    "오늘 사용량을 모두 썼어요 내일 다시 쓸 수 있어요": "今日の利用回数をすべて使いました。明日また使えます",
    "오늘 {count}회 남음": "今日はあと{count}回",
    "이 기기 AI 초안": "この端末のAIによる下書き",
    "이 기기 AI로 정리": "この端末のAIで整理",
    "기본 초안": "基本の下書き",
    "가져온 계획": "取り込んだ計画",
    "아직 모름": "まだ分からない",
    "{label} 직접 입력": "{label}（直接入力）",
    "언제까지": "いつまで",
    "예: 12월 20일까지, 10주 동안": "例：12月20日まで、10週間",
    "목표 구체화": "目標の具体化",
    "완료했을 때 어떤 모습이면 좋을까요": "完了したとき、どうなっていたいですか",
    "원하는 결과 예시": "望む結果の例",
    "한 번에 쓸 수 있는 시간": "1回に使える時間",
    "이 기기에서만 만들기": "この端末だけで作成",
    "자유로운 글도 정리해요": "自由な文章も整理します",
    "목표를 밖으로 보내지 않아요 이 기기의 브라우저 AI가 목표 유형별 예시 행동 가운데 맞는 것을 골라요":
      "目標を外部に送りません。この端末のブラウザAIが、目標の種類ごとの例から合う行動を選びます",
    "표나 자유로운 문장은 이 기기의 브라우저 AI로 양식에 맞춰 정리해요 글은 밖으로 보내지 않아요":
      "表や自由な文章は、この端末のブラウザAIで形式に合わせて整理します。文章は外部に送りません",
    "모델을 내려받아 이 기기에서 AI 사용": "モデルをダウンロードしてこの端末でAIを使う",
    "처음 한 번 약 0.9 GB를 내려받아요 · Qwen 2.5 1.5B · GPU 메모리 약 1.6 GB":
      "初回のみ約0.9 GBをダウンロード · Qwen 2.5 1.5B · GPUメモリ約1.6 GB",
    "내려받은 모델은 이 브라우저의 캐시 저장공간에 보관돼요 ‘모델 삭제’를 누르면 지워져요":
      "ダウンロードしたモデルはこのブラウザのキャッシュストレージに保存されます。「モデルを削除」を押すと削除されます",
    "이 기기에서 만들기": "この端末で作成",
    "브라우저 AI로 정리": "ブラウザAIで整理",
    "이 도구의 AI 모델 캐시를 삭제했어요": "このツールのAIモデルのキャッシュを削除しました",
    "모델 캐시를 삭제하지 못했어요": "モデルのキャッシュを削除できませんでした",
    "모델 삭제": "モデルを削除",
    "AI 입력은 최대 {count}자 · 기기에 따라 준비 시간이 길 수 있어요":
      "AIへの入力は最大{count}文字 · 端末によっては準備に時間がかかります",
    "AI 초안 생성 중": "AIの下書きを生成中",
    "AI 모델 준비 진행률": "AIモデルの準備状況",
    "{seconds}초 경과 · 초안 생성 중 응답이 45초 이상 멈추면 종료해요":
      "{seconds}秒経過 · 下書きの生成中に応答が45秒以上止まると終了します",
    "목표 입력": "目標の入力",
    "이루고 싶은 것": "達成したいこと",
    "예: 8주 동안 영어 회화를 늘리고 싶어": "例：8週間で英会話を上達させたい",
    "예: 갓생살기, 이사 준비하기, 포트폴리오 만들기": "例：生活習慣を整える、引っ越しの準備、ポートフォリオ作り",
    "{count}/{max}자": "{count}/{max}文字",
    "쓸 수 있는 시간": "使える時間",
    "예: 평일 저녁 40분, 토요일 오전 2시간": "例：平日の夜40分、土曜の午前2時間",
    "이미 만든 계획 붙여넣기 · 다른 방법": "作成済みの計画を貼り付ける · ほかの方法",
    "AI 없이 목표 유형에 맞는 예시 행동으로 채워요 날짜는 정하지 않아요":
      "AIを使わず、目標の種類に合う例の行動で埋めます。日付は決めません",
    "기본 초안 만들기": "基本の下書きを作成",
    "계획 사전 확인": "計画前の確認",
    "쓸 수 있는 시간과 기간을 알려 주면 날짜를 더 정확히 계산해요": "使える時間と期間を教えてもらえると、日付をより正確に計算できます",
    "쓸 수 있는 시간을 알려 주면 날짜를 더 정확히 계산해요": "使える時間を教えてもらえると、日付をより正確に計算できます",
    "기간을 알려 주면 날짜를 더 정확히 계산해요": "期間を教えてもらえると、日付をより正確に計算できます",
    "위에서 고르거나 직접 적어 주세요 답변에는 하루 사용량이 들지 않아요 답하지 않으면 AI가 값을 가정할 수 있어요":
      "上で選ぶか、直接入力してください。回答しても1日の利用回数は減りません。答えない場合はAIが値を仮定することがあります",
    "이대로 만들기": "このまま作成",
    "답변 반영해 만들기": "回答を反映して作成",
    "적은 목표를 미국 Anthropic의 Claude로 보내 초안을 만드는 데 동의해요. 원문은 저장하지 않아요.":
      "入力した目標を米国AnthropicのClaudeに送信して下書きを作成することに同意します。原文は保存しません。",
    "자세히": "詳細",
    "버튼을 누를 때만 그 목표를 보내요 몰입은 목표 원문을 저장하지 않고, 만든 초안은 같은 요청을 다시 받을 수 있도록 24시간만 보관해요 동의하지 않아도 아래 다른 방법은 그대로 쓸 수 있어요 건강, 재무 같은 민감한 정보는 적지 않는 것을 권해요":
      "ボタンを押したときだけ、その目標を送信します。Molipは目標の原文を保存せず、作成した下書きは同じリクエストに再度応えられるよう24時間だけ保管します。同意しなくても、下のほかの方法はそのまま使えます。健康や家計などの機微な情報は書かないことをおすすめします",
    "만드는 중 · {seconds}초": "作成中 · {seconds}秒",
    "계획 만들기": "計画を作成",
    "다른 방법으로 시작하기": "ほかの方法で始める",
    "이미 만든 계획 붙여넣기": "作成済みの計画を貼り付ける",
    "AI 답변, 메모, 체크리스트를 그대로 가져와요 JSON 파일도 열 수 있어요":
      "AIの回答、メモ、チェックリストをそのまま取り込みます。JSONファイルも開けます",
    "목표를 밖으로 보내지 않아요. 처음 한 번 약 0.9GB를 내려받아요":
      "目標を外部に送りません。初回のみ約0.9GBをダウンロードします",
    "AI 없이 기본 초안으로 시작": "AIなしで基本の下書きから始める",
    "목표 유형에 맞는 예시 행동으로 빈 틀을 채워요": "目標の種類に合う例の行動で枠を埋めます",
    "AI가 만든 결과가 아니에요 목표 유형별 예시 행동으로 채우고, 날짜는 정하지 않아요":
      "AIが作ったものではありません。目標の種類ごとの例の行動で埋め、日付は決めません",
    "AI를 통해 계획을 만들고 있나요": "AIで計画を作っていますか",
    "적어 둔 목표와 조건이 프롬프트에 함께 들어가요": "入力した目標と条件もプロンプトに含まれます",
    "복사했어요": "コピーしました",
    "프롬프트 복사": "プロンプトをコピー",
    "클릭해서 복사": "クリックしてコピー",
    "계획 붙여넣기": "計画を貼り付け",
    "마크다운, 자유로운 문장, Molip JSON 모두 괜찮아요": "Markdown、自由な文章、Molip JSONのどれでも大丈夫です",
    "예제로 시작": "例から始める",
    "원본 계획": "元の計画",
    "# 나의 계획\n## 첫 번째 단계\n- 해야 할 일\n\n또는 AI의 답변을 그대로 붙여넣으세요":
      "# 私の計画\n## 最初のステージ\n- やること\n\nまたはAIの回答をそのまま貼り付けてください",
    "{count}자": "{count}文字",
    "JSON 파일 열기": "JSONファイルを開く",
    "48 KB 이내 파일을 선택해 주세요": "48 KB以内のファイルを選んでください",
    "양식으로 정리": "形式に整理",
    "어떤 양식을 지원하나요": "対応している形式",
    "# 프로젝트, ## 단계, - 할 일 형태와 Molip JSON을 바로 읽어요 표나 자유로운 문장은 아래 브라우저 AI로 정리해 주세요":
      "# プロジェクト、## ステージ、- タスクの形とMolip JSONはそのまま読み込めます。表や自由な文章は下のブラウザAIで整理してください",
    "가져올 계획": "取り込む計画",
    "계획 요약": "計画の概要",
    "이름 없는 계획": "名前のない計画",
    "기간": "期間",
    "{date}까지": "{date}まで",
    "정하지 않음": "未設定",
    "예상 마무리": "完了見込み",
    "계산하지 않음": "計算なし",
    "주 {minutes}분": "週{minutes}分",
    "알 수 없음": "不明",
    "할 일 합계": "タスクの合計",
    "{count}개 · {minutes}분": "{count}件 · {minutes}分",
    "쓸 수 있는 시간을 알 수 없어 날짜를 정하지 않았어요": "使える時間が分からないため、日付は決めていません",
    "쓸 수 있는 시간을 몰라 목표 범위만 보고 판단했어요": "使える時間が分からないため、目標の範囲だけで判断しました",
    "단계와 할 일을 바로 고칠 수 있고, 날짜는 자동으로 확정하지 않아요": "ステージとタスクはすぐに修正でき、日付は自動では確定しません",
    "쓸 수 있는 시간을 알 수 없어 가정으로 계산했어요": "使える時間が分からないため、仮定で計算しました",
    "기간을 알 수 없어 기간 없이 계산했어요": "期間が分からないため、期間なしで計算しました",
    "조건 바꿔서 다시 만들기": "条件を変えて作り直す",
    "붙여넣은 글 고치기": "貼り付けた文章を直す",
    "입력한 목표와 답은 그대로 남아요 다시 만들면 하루 사용량 1회를 사용해요":
      "入力した目標と回答はそのまま残ります。作り直すと1日の利用回数を1回使います",
    "AI가 가정한 것": "AIが仮定したこと",
    "확인할 질문": "確認したい質問",
    "운영 규칙": "運用ルール",
    "안전 안내": "安全のための案内",
    "단계와 할 일": "ステージとタスク",
    "AI가 나눈 할 일에 몰입이 날짜를 배치했어요 저장 전에 모두 바꿀 수 있어요":
      "AIが分けたタスクにMolipが日付を割り当てました。保存前にすべて変更できます",
    "저장 전에 이름, 메모, 일정을 모두 고칠 수 있어요": "保存前に名前、メモ、日程をすべて修正できます",
    "{stages}단계 · {tasks}개 할 일": "{stages}ステージ · タスク{tasks}件",
    "단계 {stage} 이름": "ステージ{stage}の名前",
    "단계 {stage} 할 일 {task}": "ステージ{stage}のタスク{task}",
    "할 일 {task} 제거": "タスク{task}を削除",
    "메모 · 일정": "メモ · 日程",
    "메모 있음": "メモあり",
    "예정일": "予定日",
    "소요 시간(분) · 미정은 0": "所要時間（分）· 未定は0",
    "2 · 기본": "2 · 標準",
    "새 할 일": "新しいタスク",
    "단계 설명과 기간": "ステージの説明と期間",
    "설명": "説明",
    "종료일": "終了日",
    "JSON 내려받기": "JSONをダウンロード",
    "저장 결과를 확인할 때까지 초안을 유지해요 같은 내용으로 다시 시도해 주세요 수정본이 필요하면 JSON을 내려받을 수 있어요":
      "保存結果を確認できるまで下書きを残します。同じ内容でもう一度お試しください。修正版が必要ならJSONをダウンロードできます",
    "저장 연결 다시 확인": "保存の接続をもう一度確認",
    "Molip 확인 화면을 열었어요 그곳에서 저장을 완료해 주세요": "Molipの確認画面を開きました。そちらで保存を完了してください",
    "새 로드맵을 저장했어요": "新しいロードマップを保存しました",
    "다른 계획 가져오기": "別の計画を取り込む",
    "저장할 계정": "保存先のアカウント",
    "미리보기는 로그인 없이 쓸 수 있어요 저장하려면 Molip에 로그인해 주세요":
      "プレビューはログインなしで使えます。保存するにはMolipにログインしてください",
    "로그인 / 계정 확인": "ログイン / アカウント確認",
    "Molip 확인 화면에서 저장을 마쳐요 그 전까지 Molip에는 아무것도 추가되지 않아요":
      "Molipの確認画面で保存を完了します。それまでMolipには何も追加されません",
    "저장하기 전까지 Molip에는 아무것도 추가되지 않아요": "保存するまでMolipには何も追加されません",
    "내용을 확인했고 새 로드맵으로 가져옵니다": "内容を確認したので、新しいロードマップとして取り込みます",
    "다시 만들기": "作り直す",
    "Molip에서 저장하기": "Molipで保存",
    "새 로드맵으로 저장": "新しいロードマップとして保存",
    "진행 단계": "進行状況",
    "진행 단계 3단계 중 {step}단계": "進行状況：3ステップ中{step}ステップ目",
    "내 로드맵으로": "マイロードマップへ",
    "목표를 적으면 계획이 됩니다": "目標を書けば計画になります",
    "단계와 할 일은 AI가 나누고, 날짜와 가능 여부는 몰입이 계산해요. 저장 전에 모두 고칠 수 있어요.":
      "ステージとタスクはAIが分け、日付と実現できるかはMolipが計算します。保存前にすべて修正できます。",
    "목표와 조건을 고르면 예시 행동으로 시작용 초안을 만들어요. 날짜는 정하지 않고, 저장 전에 모두 고칠 수 있어요.":
      "目標と条件を選ぶと、例の行動でスタート用の下書きを作ります。日付は決めず、保存前にすべて修正できます。",
    "목표로 계획 만들기": "目標から計画を作る",
    "이미 만든 계획 가져오기": "作成済みの計画を取り込む",
    "AI가 만든 글, 메모, 체크리스트": "AIが作った文章、メモ、チェックリスト",
    "어디서 만든 계획이든 Molip의 할 일로 가져와요": "どこで作った計画でもMolipのタスクとして取り込めます",
    "서버 AI로 만들 때만 적은 목표를 Anthropic의 Claude로 보내요 원문은 서버에 저장하지 않아요":
      "サーバーAIで作成するときだけ、入力した目標をAnthropicのClaudeに送信します。原文はサーバーに保存しません",
    "정리와 초안은 이 기기에서 처리해요": "整理と下書きはこの端末で処理します",
    "저장을 선택하면 정리한 계획만 Molip으로 전달돼요": "保存を選ぶと、整理した計画だけがMolipに送られます",
    "Molip 메인 화면에서 약관 동의를 완료해 주세요": "Molipのメイン画面で規約への同意を完了してください",
    "확장 프로그램의 계획을 읽지 못했습니다 JSON 파일로 가져와 주세요":
      "拡張機能の計画を読み込めませんでした。JSONファイルで取り込んでください",
    "전달 시간이 만료되었습니다 확장 프로그램에서 다시 보내거나 JSON 파일을 열어 주세요":
      "受け渡しの時間が切れました。拡張機能からもう一度送るか、JSONファイルを開いてください",
    "현재 연결된 서버는 저장 기능 업데이트 전이거나 연결을 확인하지 못했습니다 계획 정리·수정·JSON 내려받기를 먼저 검증할 수 있습니다":
      "接続中のサーバーは保存機能の更新前か、接続を確認できませんでした。計画の整理・修正・JSONのダウンロードは先に試せます",
    "먼저 Molip에 로그인하고 약관 동의를 완료해 주세요": "先にMolipにログインし、規約への同意を完了してください",
    "서버의 가져오기 기능을 먼저 업데이트해 주세요": "先にサーバーの取り込み機能を更新してください",
    "이 브라우저에서는 GPU를 사용할 수 없습니다. 양식 가져오기와 계획 요청문 복사는 가능합니다.":
      "このブラウザではGPUを使えません。形式に沿った取り込みと計画用プロンプトのコピーは使えます。",
    "이 기기는 AI 모델의 GPU 조건을 충족하지 않습니다. 양식 가져오기나 계획 요청문을 사용해 주세요.":
      "この端末はAIモデルのGPU要件を満たしていません。形式に沿った取り込みか計画用プロンプトを使ってください。",
    "AI 실행을 취소했습니다.": "AIの実行をキャンセルしました。",
    "이미 AI가 실행 중입니다. 완료되거나 취소한 뒤 다시 시도해 주세요.":
      "AIはすでに実行中です。完了するかキャンセルしてから、もう一度お試しください。",
    "AI 모델을 준비합니다. 첫 사용 시 약 0.9 GB를 내려받습니다.":
      "AIモデルを準備しています。初回は約0.9 GBをダウンロードします。",
    "AI 실행 파일을 불러오지 못했습니다. 연결을 확인해 주세요.": "AIの実行ファイルを読み込めませんでした。接続を確認してください。",
    "브라우저의 AI 실행이 중단됐습니다. 다른 AI 탭을 닫고 다시 시도해 주세요.":
      "ブラウザでのAIの実行が中断されました。ほかのAIタブを閉じて、もう一度お試しください。",
    "AI 모델 준비 {percent}% · 다운로드와 기기 준비 중입니다.":
      "AIモデルの準備 {percent}% · ダウンロードと端末の準備をしています。",
    "모델 준비 시간이 초과됐습니다. 인터넷 연결과 기기의 여유 메모리를 확인한 뒤 다시 시도해 주세요.":
      "モデルの準備がタイムアウトしました。インターネット接続と端末の空きメモリを確認してから、もう一度お試しください。",
    "모델 준비 완료 · 첫 응답을 기다리고 있습니다.": "モデルの準備完了 · 最初の応答を待っています。",
    "AI가 응답을 시작하지 못했습니다. 다시 시도해 주세요.": "AIが応答を開始できませんでした。もう一度お試しください。",
    "AI가 초안을 작성하고 있습니다 · {count}자 작성": "AIが下書きを作成しています · {count}文字",
    "AI 생성 시간이 초과됐습니다. 목표를 작게 나누거나 계획 요청문을 사용해 주세요.":
      "AIの生成がタイムアウトしました。目標を小さく分けるか、計画用プロンプトを使ってください。",
    "AI 실행에 실패했습니다. 다시 시도하거나 계획 요청문을 이용해 주세요.":
      "AIの実行に失敗しました。もう一度試すか、計画用プロンプトを使ってください。",
    "AI는 한 번에 {count}자까지 정리합니다. 글을 나누거나 JSON 양식으로 가져와 주세요.":
      "AIが一度に整理できるのは{count}文字までです。文章を分けるか、JSON形式で取り込んでください。",
    "AI가 정리한 초안입니다. 원문과 비교해 누락되거나 바뀐 할 일이 없는지 확인해 주세요.":
      "AIが整理した下書きです。原文と見比べて、抜けたり変わったりしたタスクがないか確認してください。",
    "날짜와 소요 시간은 실제 일정을 확인해 직접 입력해 주세요.": "日付と所要時間は実際の予定を確認して、自分で入力してください。",
    "AI가 준비 행동을 고르고 있습니다 · 1/3": "AIが準備の行動を選んでいます · 1/3",
    "AI가 실행 행동을 고르고 있습니다 · 2/3": "AIが実行の行動を選んでいます · 2/3",
    "AI가 점검 행동을 고르고 있습니다 · 3/3": "AIが振り返りの行動を選んでいます · 3/3",
    "AI가 확인한 조건을 참고해 준비된 행동 후보에서 고른 시작용 초안입니다. 자유롭게 수정해 주세요.":
      "AIが確認した条件をもとに、用意された行動の候補から選んだスタート用の下書きです。自由に修正してください。",
    "AI 응답이 멈췄습니다. 다시 시도하거나 계획 요청문을 다른 AI에서 사용해 주세요.":
      "AIの応答が止まりました。もう一度試すか、計画用プロンプトを別のAIで使ってください。",
    "AI 초안이 너무 길어졌습니다. 더 작은 목표로 다시 시도해 주세요.":
      "AIの下書きが長くなりすぎました。もっと小さな目標でもう一度お試しください。",
    "AI가 초안을 끝까지 만들지 못했습니다. 내용을 줄여 다시 시도해 주세요.":
      "AIが下書きを最後まで作成できませんでした。内容を減らしてもう一度お試しください。",
    "이제부터 내가 요청하는 계획은 Molip에 붙여넣을 수 있도록 아래 JSON 형식으로 작성해 줘. JSON 코드 블록 하나만 출력하고, 원문에 없는 날짜와 소요 시간은 만들지 마. 날짜는 YYYY-MM-DD 또는 null, 소요 시간 미정은 0. 단계 12개, 단계당 할 일 25개, 전체 할 일 100개 이내로 작성해 줘.\n{\"project\":{\"name\":\"계획 제목\"},\"stages\":[{\"title\":\"단계 제목\",\"tasks\":[{\"title\":\"할 일\",\"notes\":\"상세 내용\",\"estimate_minutes\":0,\"scheduled_date\":null}]}]}":
      "これから私が頼む計画は、Molipに貼り付けられるよう下のJSON形式で書いて。JSONのコードブロックを1つだけ出力し、原文にない日付や所要時間は作らないで。日付はYYYY-MM-DDまたはnull、所要時間が未定なら0。ステージは12個、ステージごとのタスクは25個、タスクは全体で100個以内にして。\n{\"project\":{\"name\":\"計画のタイトル\"},\"stages\":[{\"title\":\"ステージのタイトル\",\"tasks\":[{\"title\":\"タスク\",\"notes\":\"詳細\",\"estimate_minutes\":0,\"scheduled_date\":null}]}]}",
    "언제, 얼마나 시간을 쓸 수 있나요": "いつ、どれくらい時間を使えますか",
    "얼마나 오래, 또는 언제까지 할까요": "どのくらいの期間、またはいつまで続けますか",
    "평일 하루 30분": "平日1日30分",
    "매일 15분": "毎日15分",
    "평일 하루 1시간": "平日1日1時間",
    "주말 하루 2시간": "週末1日2時間",
    "주 3회 1시간": "週3回1時間",
    "2주 동안": "2週間",
    "4주 동안": "4週間",
    "8주 동안": "8週間",
    "3개월 동안": "3か月間",
    "미정": "未定",
    "완료했는지 확인할 수 있는 결과를 적어 주세요.": "完了したか確かめられる結果を書いてください。",
    "단계 설명": "ステージの説明",
    "{label}: 1~{max}자 이내로 입력해 주세요.": "{label}：1〜{max}文字で入力してください。",
    "숫자는 0~{max} 사이의 정수여야 합니다.": "数値は0〜{max}の整数にしてください。",
    "원문의 숫자 또는 날짜({numbers})가 초안에 보이지 않습니다. 수량·기한을 원문과 비교해 보완해 주세요.":
      "原文の数字または日付（{numbers}）が下書きに見当たりません。数量や期限を原文と見比べて補ってください。",
    "AI가 계획 앞뒤에 덧붙인 설명 {count}줄은 할 일로 가져오지 않았습니다.":
      "AIが計画の前後に付け加えた説明{count}行は、タスクとして取り込んでいません。",
    "직접 입력한 조건: {outcome} / 기간: {period} / 한 번에 쓸 시간: {minutes}":
      "入力した条件：{outcome} / 期間：{period} / 1回に使う時間：{minutes}",
    "목표는 {max}자 이내로 적어 주세요": "目標は{max}文字以内で入力してください",
    "올바른 계획 객체가 필요합니다.": "正しい計画オブジェクトが必要です。",
    "허용되지 않은 항목이 있습니다. 계획 양식을 확인해 주세요.": "許可されていない項目があります。計画の形式を確認してください。",
    "날짜는 YYYY-MM-DD 형식으로 입력해 주세요.": "日付はYYYY-MM-DD形式で入力してください。",
    "존재하지 않는 날짜입니다.": "存在しない日付です。",
    "먼저 계획을 붙여넣어 주세요.": "まず計画を貼り付けてください。",
    "계획이 너무 깁니다. 48 KB 이내로 나누어 주세요.": "計画が長すぎます。48 KB以内に分けてください。",
    "프로젝트 색상을 확인해 주세요.": "プロジェクトの色を確認してください。",
    "단계는 1~12개까지 가져올 수 있습니다.": "ステージは1〜12個まで取り込めます。",
    "단계의 시작일이 종료일보다 늦습니다.": "ステージの開始日が終了日より後になっています。",
    "각 단계에는 할 일이 1~25개 필요합니다.": "各ステージにはタスクが1〜25件必要です。",
    "할 일의 날짜가 단계 기간을 벗어납니다.": "タスクの日付がステージの期間外です。",
    "한 번에 할 일 100개까지 가져올 수 있습니다.": "一度に取り込めるタスクは100件までです。",
    "정리한 계획이 너무 큽니다. 나누어 가져와 주세요.": "整理した計画が大きすぎます。分けて取り込んでください。",
    "JSON 형식을 읽을 수 없습니다. 괄호와 쉼표를 확인해 주세요.": "JSONを読み取れません。括弧とカンマを確認してください。",
    "프로젝트 제목은 맨 위에 한 번만 입력해 주세요.": "プロジェクトのタイトルは先頭に1回だけ入力してください。",
    "이 글은 양식으로 바로 읽기 어렵습니다. 브라우저 AI로 정리하거나 ‘# 프로젝트 / ## 단계 / - 할 일’ 양식을 사용해 주세요.":
      "この文章はそのままでは形式として読み取れません。ブラウザAIで整理するか、「# プロジェクト / ## ステージ / - タスク」の形式を使ってください。",
    "AI가 계획 대신 안내 문구를 섞어 출력했습니다. 다시 시도하거나 양식으로 가져와 주세요.":
      "AIが計画の代わりに指示文を混ぜて出力しました。もう一度試すか、形式に沿って取り込んでください。",
    "날짜와 소요 시간은 제목에 적혀 있어도 자동 배정하지 않았습니다. 미리보기에서 확인해 주세요.":
      "日付と所要時間は、タイトルに書かれていても自動では割り当てていません。プレビューで確認してください。",
    "들여쓴 내용은 바로 위 할 일의 메모에 보존했습니다.": "字下げした内容は、すぐ上のタスクのメモに残しました。",
    "AI의 하위 제목을 각각의 단계로 정리했습니다. 단계 순서를 확인해 주세요.":
      "AIの小見出しをそれぞれステージとして整理しました。ステージの順序を確認してください。",
    "목표는 120자 이내로 적어 주세요. 긴 계획은 ‘계획 가져오기’를 이용해 주세요.":
      "目標は120文字以内で入力してください。長い計画は「作成済みの計画を貼り付ける」を使ってください。",
    "원하는 결과를 8~400자로 구체적으로 적어 주세요.": "望む結果を8〜400文字で具体的に書いてください。",
    "기간을 선택하거나 80자 이내로 적어 주세요. 아직 모르면 ‘미정’을 선택하세요.":
      "期間を選ぶか、80文字以内で入力してください。まだ分からない場合は「まだ分からない」を選んでください。",
    "한 번에 쓸 수 있는 시간을 선택해 주세요.": "1回に使える時間を選んでください。",
    "AI가 행동 선택을 완료하지 못했습니다. ‘기본 초안 만들기’로 바로 시작할 수 있습니다.":
      "AIが行動の選択を完了できませんでした。「基本の下書きを作成」ですぐに始められます。",
    "AI의 행동 선택을 확인하지 못했습니다. ‘기본 초안 만들기’를 이용해 주세요.":
      "AIの行動選択を確認できませんでした。「基本の下書きを作成」を使ってください。",
    "AI의 행동 선택을 확인하지 못했습니다. 기본 초안으로 바로 시작할 수 있습니다.":
      "AIの行動選択を確認できませんでした。基本の下書きですぐに始められます。",
    "AI의 행동 선택을 확인하지 못했습니다. 기본 초안을 이용해 주세요.":
      "AIの行動選択を確認できませんでした。基本の下書きを使ってください。",
    "시작용 초안입니다. 실제 일정·준비물·개인 사정에 맞게 수정해 주세요. 날짜와 소요 시간은 자동 확정하지 않았습니다.":
      "スタート用の下書きです。実際の予定・準備物・個人の事情に合わせて修正してください。日付と所要時間は自動では確定していません。",
  },
  "zh-CN": {
    "계획 가져오기": "导入计划",
    "완료 기준과 메모": "完成标准和备注",
    "계획한 일을 모두 마쳤어요": "计划中的任务已全部完成",
    "다음 할 일": "下一个任务",
    "내용 보기": "查看详情",
    "AI로 새 로드맵 만들기": "用 AI 创建新路线图",
    "만든 계획 가져오기": "导入已有计划",
    "진행 중인 집중을 마친 뒤 시작할 수 있어요.": "结束当前专注后即可开始。",

    "+ 기간 추가": "+ 添加日期",
    "+ 설명": "+ 说明",
    "+ 예상 시간": "+ 预计时间",
    "Enter로 계속 추가 · ⌘ Enter로 추가하고 닫기":
      "按 Enter 继续添加 · 按 ⌘ Enter 添加并关闭",
    "Enter로 추가 · ⌘ Enter로 계속 추가":
      "按 Enter 添加 · 按 ⌘ Enter 继续添加",
    "“{title}” 단계를 추가했습니다.": "已添加“{title}”阶段。",
    "“{title}” 단계를 저장했습니다.": "已保存“{title}”阶段。",
    "“{title}” 단계 편집": "编辑“{title}”阶段",
    "“{title}” 완료": "将“{title}”标记为完成",
    "“{title}” 완료 취소": "将“{title}”标记为未完成",
    "“{title}” 뒤에 단계 추가": "在“{title}”之后添加阶段",
    "“{title}” 단계에 할 일 추가": "向“{title}”阶段添加任务",
    "“{title}” 할 일을 추가했습니다.": "已添加任务“{title}”。",
    "계획의 다음 구간을 이 자리에서 만들어요.": "在这里创建计划的下一阶段。",
    "길": "路径",
    "다음 단계": "下一阶段",
    "다음 단계 추가": "添加下一阶段",
    "단계": "阶段",
    "단계 이름": "阶段名称",
    "단계 편집": "编辑阶段",
    "단계 편집 기능을 사용하려면 서버 업데이트가 필요합니다.":
      "需要更新服务器后才能编辑阶段。",
    "단계 추가": "添加阶段",
    "시작일": "开始日期",
    "목표일": "目标日期",
    "목표일은 시작일보다 빠를 수 없습니다.":
      "目标日期不能早于开始日期。",
    "단계를 저장하지 못했어요. 다시 시도해 주세요.":
      "无法保存阶段，请重试。",
    "단계를 추가해 주세요": "请添加阶段",
    "로드맵": "路线图",
    "로드맵 보기": "路线图视图",
    "로드맵 보드": "路线图看板",
    "로드맵을 불러오는 중…": "正在加载路线图…",
    "로드맵을 불러오지 못했습니다.": "无法加载路线图。",
    "로드맵 기능을 사용하려면 서버 업데이트가 필요합니다. 잠시 후 다시 시도해 주세요.":
      "要使用路线图，需要先更新服务器。请稍后重试。",
    "로드맵 열기": "打开路线图",
    "진행 중인 로드맵": "进行中的路线图",
    "미분류": "未分类",
    "계획일": "计划日期",
    "계획일 없음": "无计划日期",
    "일부 로드맵을 불러오지 못했습니다.":
      "部分路线图无法加载。",
    "보드": "看板",
    "새 단계": "新阶段",
    "선택 속성": "可选属性",
    "예: 베타 준비": "例如：Beta 准备",
    "예상 시간": "预计时间",
    "예상 소요": "预计用时",
    "예정": "计划中",
    "이 단계에 할 일 추가": "向此阶段添加任务",
    "이 단계의 할 일을 모두 완료했어요.": "此阶段的所有任务均已完成。",
    "이 단계에는 아직 할 일이 없습니다.": "此阶段还没有任务。",
    "이름 하나로 시작하고 기간은 나중에 정해도 괜찮아요.":
      "先填写名称即可，日期可以稍后设置。",
    "작성 중": "草稿",
    "다른 곳의 변경을 불러왔습니다. 입력 내용을 확인하고 다시 저장해 주세요.":
      "已加载其他位置的更改。请检查输入内容后再次保存。",
    "저장하지 못했어요. 입력 내용은 그대로 두었어요.":
      "无法保存，输入内容已为你保留。",
    "저장 결과를 확인하지 못했어요. 같은 내용으로 다시 시도해 주세요.":
      "无法确认保存结果，请使用相同内容重试。",
    "전체 진행률": "整体进度",
    "오늘의 로드맵": "今日路线图",
    "오늘 목록 {count}개": "今日列表中有 {count} 项",
    "오늘 계획": "今天计划",
    "기간 중인 로드맵 단계": "进行中的路线图阶段",
    "기간 중인 단계의 미완료 할 일을 함께 봅니다.":
      "查看今天仍在进行的阶段中的未完成任务。",
    "완료 {completed}/{total}": "已完成 {completed}/{total}",
    "할 일 {count}개 더 보기": "再查看 {count} 个任务",
    "첫 단계 추가": "添加第一个阶段",
    "첫 로드맵을 시작해 보세요.": "开始创建你的第一个路线图。",
    "추가": "添加",
    "추가하는 중…": "正在添加…",
    "테이블": "表格",
    "프로젝트 로드맵": "项目路线图",
    "프로젝트를 만든 뒤 단계를 작은 구간으로 나눌 수 있어요.":
      "创建项目后，可以把进程拆分为易于推进的阶段。",
    "할 일 이름": "任务名称",
    "할 일을 삭제하지 못했습니다.": "无法删除任务。",
    "현재 단계": "当前阶段",
    "현재 선택한 단계": "当前所选阶段",

    // /import, and the sentences of plan.ts, goal.ts and the intake rules
    // that it shows (src/plan-import/messages.ts).
    "할 수 있어요": "可以完成",
    "빠듯해요": "时间较紧",
    "기간 안에 어려워요": "期限内难以完成",
    "한 번에 {minutes}분": "每次{minutes}分钟",
    "한 번에 1시간": "每次1小时",
    "GPU 사용 가능 여부를 확인하고 있습니다": "正在检查能否使用GPU",
    "이 기기에서 브라우저 AI를 사용할 수 있습니다": "此设备可以使用浏览器AI",
    "GPU 상태를 확인하지 못했습니다 양식 가져오기를 사용해 주세요": "无法检查GPU状态。请改用按格式导入",
    "확장 프로그램에서 전달한 초안입니다 내용을 확인한 뒤 저장해 주세요": "这是扩展程序发送的草稿。请检查内容后再保存",
    "전달된 계획의 형식이 올바르지 않습니다": "收到的计划格式不正确",
    "먼저 목표를 적어 주세요": "请先填写目标",
    "서버 AI는 한 번에 {count}자까지 계획해요 글을 줄여 주세요": "服务器AI一次最多处理{count}个字符。请缩短内容",
    "서버 AI가 계획을 만들고 있습니다": "服务器AI正在制定计划",
    "AI가 나눈 할 일에 날짜를 배치했어요 오늘 {count}회 더 만들 수 있어요":
      "已为AI拆分的任务安排日期。今天还可以生成{count}次",
    "서버 AI가 계획을 만들지 못했습니다": "服务器AI未能制定计划",
    "서버 AI로 만들려면 먼저 동의해 주세요": "要使用服务器AI生成，请先同意",
    "동의를 저장하고 있습니다": "正在保存你的同意",
    "동의를 저장하지 못했습니다": "无法保存你的同意",
    "아직 할 일이 구체적이지 않은 목표입니다 목표로 계획을 만들어 볼게요 기간과 쓸 수 있는 시간을 알려 주세요":
      "这个目标还没有具体任务。我们从目标开始制定计划。请告诉我们期限和可用时间",
    "AI 초안을 만들었습니다 입력한 조건과 비교해 주세요": "AI草稿已生成。请与你输入的条件进行对照",
    "계획을 정리했습니다": "计划已整理好",
    "계획을 정리하지 못했습니다": "无法整理计划",
    "선택한 목표 유형에 맞춘 기본 초안입니다 AI가 생성한 결과가 아닙니다": "这是按所选目标类型生成的基础草稿，并非AI生成的结果",
    "기본 초안을 만들었습니다 나에게 맞게 수정해 주세요": "基础草稿已生成。请按自己的情况修改",
    "정리를 취소했습니다 입력한 글은 그대로 있습니다": "已取消整理。你输入的内容仍然保留",
    "저장하지 못했습니다 같은 내용으로 다시 시도해 주세요": "无法保存。请用相同内容重试",
    "아래 목표와 조건으로 2~3단계, 전체 6개 이하의 작은 행동을 제안해 줘 모르는 개인 사정은 지어내지 마":
      "请根据下面的目标和条件，提出2～3个阶段、总共不超过6个的小行动。不要编造你不了解的个人情况",
    "복사 권한이 없습니다 프롬프트를 드래그해서 직접 복사해 주세요": "没有复制权限。请选中提示词后手动复制",
    "목표": "目标",
    "붙여넣기": "粘贴",
    "확인": "确认",
    "로그인하면 서버 AI를 쓸 수 있어요": "登录后即可使用服务器AI",
    "사용 가능 여부를 확인하고 있어요": "正在确认是否可用",
    "오늘 사용량을 모두 썼어요 내일 다시 쓸 수 있어요": "今天的次数已用完。明天可以再次使用",
    "오늘 {count}회 남음": "今天还剩{count}次",
    "이 기기 AI 초안": "本机AI草稿",
    "이 기기 AI로 정리": "由本机AI整理",
    "기본 초안": "基础草稿",
    "가져온 계획": "导入的计划",
    "아직 모름": "还不确定",
    "{label} 직접 입력": "{label}（自行填写）",
    "언제까지": "到什么时候",
    "예: 12월 20일까지, 10주 동안": "例如：12月20日前、为期10周",
    "목표 구체화": "细化目标",
    "완료했을 때 어떤 모습이면 좋을까요": "完成时希望是什么样子",
    "원하는 결과 예시": "期望结果示例",
    "한 번에 쓸 수 있는 시간": "每次可用时间",
    "이 기기에서만 만들기": "仅在本设备上生成",
    "자유로운 글도 정리해요": "自由格式的文字也能整理",
    "목표를 밖으로 보내지 않아요 이 기기의 브라우저 AI가 목표 유형별 예시 행동 가운데 맞는 것을 골라요":
      "目标不会发送到外部。本设备的浏览器AI会从各类目标的示例行动中挑选合适的",
    "표나 자유로운 문장은 이 기기의 브라우저 AI로 양식에 맞춰 정리해요 글은 밖으로 보내지 않아요":
      "表格或自由格式的文字会由本设备的浏览器AI按格式整理。内容不会发送到外部",
    "모델을 내려받아 이 기기에서 AI 사용": "下载模型，在本设备上使用AI",
    "처음 한 번 약 0.9 GB를 내려받아요 · Qwen 2.5 1.5B · GPU 메모리 약 1.6 GB":
      "仅首次下载约0.9 GB · Qwen 2.5 1.5B · 约1.6 GB显存",
    "내려받은 모델은 이 브라우저의 캐시 저장공간에 보관돼요 ‘모델 삭제’를 누르면 지워져요":
      "下载的模型保存在此浏览器的缓存存储中。点击“删除模型”即可删除",
    "이 기기에서 만들기": "在本设备上生成",
    "브라우저 AI로 정리": "用浏览器AI整理",
    "이 도구의 AI 모델 캐시를 삭제했어요": "已删除此工具的AI模型缓存",
    "모델 캐시를 삭제하지 못했어요": "无法删除模型缓存",
    "모델 삭제": "删除模型",
    "AI 입력은 최대 {count}자 · 기기에 따라 준비 시간이 길 수 있어요":
      "AI输入最多{count}个字符 · 视设备而定，准备时间可能较长",
    "AI 초안 생성 중": "正在生成AI草稿",
    "AI 모델 준비 진행률": "AI模型准备进度",
    "{seconds}초 경과 · 초안 생성 중 응답이 45초 이상 멈추면 종료해요":
      "已用时{seconds}秒 · 生成草稿时如果响应停止超过45秒，将会终止",
    "목표 입력": "输入目标",
    "이루고 싶은 것": "想要实现的事",
    "예: 8주 동안 영어 회화를 늘리고 싶어": "例如：想在8周内提高英语口语",
    "예: 갓생살기, 이사 준비하기, 포트폴리오 만들기": "例如：养成更好的生活习惯、准备搬家、制作作品集",
    "{count}/{max}자": "{count}/{max}字",
    "쓸 수 있는 시간": "可用时间",
    "예: 평일 저녁 40분, 토요일 오전 2시간": "例如：工作日晚上40分钟、周六上午2小时",
    "이미 만든 계획 붙여넣기 · 다른 방법": "粘贴已有计划 · 其他方式",
    "AI 없이 목표 유형에 맞는 예시 행동으로 채워요 날짜는 정하지 않아요": "不使用AI，按目标类型填入示例行动。不设定日期",
    "기본 초안 만들기": "生成基础草稿",
    "계획 사전 확인": "制定计划前的确认",
    "쓸 수 있는 시간과 기간을 알려 주면 날짜를 더 정확히 계산해요": "告诉我们可用时间和期限，日期会计算得更准确",
    "쓸 수 있는 시간을 알려 주면 날짜를 더 정확히 계산해요": "告诉我们可用时间，日期会计算得更准确",
    "기간을 알려 주면 날짜를 더 정확히 계산해요": "告诉我们期限，日期会计算得更准确",
    "위에서 고르거나 직접 적어 주세요 답변에는 하루 사용량이 들지 않아요 답하지 않으면 AI가 값을 가정할 수 있어요":
      "请在上方选择或自行填写。回答不占用每日次数。如不回答，AI可能会自行假设",
    "이대로 만들기": "按现状生成",
    "답변 반영해 만들기": "结合回答生成",
    "적은 목표를 미국 Anthropic의 Claude로 보내 초안을 만드는 데 동의해요. 원문은 저장하지 않아요.":
      "我同意将填写的目标发送到美国Anthropic的Claude以生成草稿。不会保存原文。",
    "자세히": "详情",
    "버튼을 누를 때만 그 목표를 보내요 몰입은 목표 원문을 저장하지 않고, 만든 초안은 같은 요청을 다시 받을 수 있도록 24시간만 보관해요 동의하지 않아도 아래 다른 방법은 그대로 쓸 수 있어요 건강, 재무 같은 민감한 정보는 적지 않는 것을 권해요":
      "只有在你点击按钮时才会发送该目标。Molip不会保存目标原文，生成的草稿仅保留24小时，以便再次响应同一请求。即使不同意，也可以照常使用下面的其他方式。建议不要填写健康、财务等敏感信息",
    "만드는 중 · {seconds}초": "正在生成 · {seconds}秒",
    "계획 만들기": "生成计划",
    "다른 방법으로 시작하기": "用其他方式开始",
    "이미 만든 계획 붙여넣기": "粘贴已有计划",
    "AI 답변, 메모, 체크리스트를 그대로 가져와요 JSON 파일도 열 수 있어요": "直接导入AI回答、笔记或清单。也可以打开JSON文件",
    "목표를 밖으로 보내지 않아요. 처음 한 번 약 0.9GB를 내려받아요": "目标不会发送到外部。仅首次下载约0.9GB",
    "AI 없이 기본 초안으로 시작": "不用AI，从基础草稿开始",
    "목표 유형에 맞는 예시 행동으로 빈 틀을 채워요": "用符合目标类型的示例行动填充空白框架",
    "AI가 만든 결과가 아니에요 목표 유형별 예시 행동으로 채우고, 날짜는 정하지 않아요":
      "这不是AI生成的结果。会按目标类型填入示例行动，不设定日期",
    "AI를 통해 계획을 만들고 있나요": "正在用AI制定计划吗",
    "적어 둔 목표와 조건이 프롬프트에 함께 들어가요": "你填写的目标和条件会一并放入提示词",
    "복사했어요": "已复制",
    "프롬프트 복사": "复制提示词",
    "클릭해서 복사": "点击复制",
    "계획 붙여넣기": "粘贴计划",
    "마크다운, 자유로운 문장, Molip JSON 모두 괜찮아요": "Markdown、自由格式文字和Molip JSON都可以",
    "예제로 시작": "从示例开始",
    "원본 계획": "原始计划",
    "# 나의 계획\n## 첫 번째 단계\n- 해야 할 일\n\n또는 AI의 답변을 그대로 붙여넣으세요":
      "# 我的计划\n## 第一阶段\n- 要做的事\n\n或直接粘贴AI的回答",
    "{count}자": "{count}字",
    "JSON 파일 열기": "打开JSON文件",
    "48 KB 이내 파일을 선택해 주세요": "请选择48 KB以内的文件",
    "양식으로 정리": "按格式整理",
    "어떤 양식을 지원하나요": "支持哪些格式",
    "# 프로젝트, ## 단계, - 할 일 형태와 Molip JSON을 바로 읽어요 표나 자유로운 문장은 아래 브라우저 AI로 정리해 주세요":
      "可直接读取“# 项目、## 阶段、- 任务”格式和Molip JSON。表格或自由格式文字请用下方的浏览器AI整理",
    "가져올 계획": "要导入的计划",
    "계획 요약": "计划摘要",
    "이름 없는 계획": "未命名计划",
    "기간": "期限",
    "{date}까지": "截至{date}",
    "정하지 않음": "未设定",
    "예상 마무리": "预计完成",
    "계산하지 않음": "未计算",
    "주 {minutes}분": "每周{minutes}分钟",
    "알 수 없음": "未知",
    "할 일 합계": "任务合计",
    "{count}개 · {minutes}분": "{count}项 · {minutes}分钟",
    "쓸 수 있는 시간을 알 수 없어 날짜를 정하지 않았어요": "由于不清楚可用时间，未设定日期",
    "쓸 수 있는 시간을 몰라 목표 범위만 보고 판단했어요": "由于不清楚可用时间，仅根据目标范围进行了判断",
    "단계와 할 일을 바로 고칠 수 있고, 날짜는 자동으로 확정하지 않아요": "可以直接修改阶段和任务，日期不会自动确定",
    "쓸 수 있는 시간을 알 수 없어 가정으로 계산했어요": "由于不清楚可用时间，已按假设计算",
    "기간을 알 수 없어 기간 없이 계산했어요": "由于不清楚期限，已按无期限计算",
    "조건 바꿔서 다시 만들기": "修改条件后重新生成",
    "붙여넣은 글 고치기": "修改粘贴的内容",
    "입력한 목표와 답은 그대로 남아요 다시 만들면 하루 사용량 1회를 사용해요": "输入的目标和回答会保留。重新生成会占用1次每日次数",
    "AI가 가정한 것": "AI的假设",
    "확인할 질문": "待确认的问题",
    "운영 규칙": "执行规则",
    "안전 안내": "安全提示",
    "단계와 할 일": "阶段和任务",
    "AI가 나눈 할 일에 몰입이 날짜를 배치했어요 저장 전에 모두 바꿀 수 있어요":
      "Molip已为AI拆分的任务安排日期。保存前可以全部修改",
    "저장 전에 이름, 메모, 일정을 모두 고칠 수 있어요": "保存前可以修改名称、备注和日程",
    "{stages}단계 · {tasks}개 할 일": "{stages}个阶段 · {tasks}项任务",
    "단계 {stage} 이름": "阶段{stage}名称",
    "단계 {stage} 할 일 {task}": "阶段{stage}的任务{task}",
    "할 일 {task} 제거": "移除任务{task}",
    "메모 · 일정": "备注 · 日程",
    "메모 있음": "有备注",
    "예정일": "计划日期",
    "소요 시간(분) · 미정은 0": "所需时间（分钟）· 未定填0",
    "2 · 기본": "2 · 默认",
    "새 할 일": "新任务",
    "단계 설명과 기간": "阶段说明和期间",
    "설명": "说明",
    "종료일": "结束日期",
    "JSON 내려받기": "下载JSON",
    "저장 결과를 확인할 때까지 초안을 유지해요 같은 내용으로 다시 시도해 주세요 수정본이 필요하면 JSON을 내려받을 수 있어요":
      "在确认保存结果之前会保留草稿。请用相同内容重试。如需修改版，可以下载JSON",
    "저장 연결 다시 확인": "重新检查保存连接",
    "Molip 확인 화면을 열었어요 그곳에서 저장을 완료해 주세요": "已打开Molip确认页面。请在那里完成保存",
    "새 로드맵을 저장했어요": "已保存新路线图",
    "다른 계획 가져오기": "导入其他计划",
    "저장할 계정": "保存到的账号",
    "미리보기는 로그인 없이 쓸 수 있어요 저장하려면 Molip에 로그인해 주세요": "无需登录即可预览。要保存，请登录Molip",
    "로그인 / 계정 확인": "登录 / 确认账号",
    "Molip 확인 화면에서 저장을 마쳐요 그 전까지 Molip에는 아무것도 추가되지 않아요":
      "需在Molip确认页面完成保存。在此之前，Molip中不会添加任何内容",
    "저장하기 전까지 Molip에는 아무것도 추가되지 않아요": "保存之前，Molip中不会添加任何内容",
    "내용을 확인했고 새 로드맵으로 가져옵니다": "我已确认内容，并将其导入为新路线图",
    "다시 만들기": "重新生成",
    "Molip에서 저장하기": "在Molip中保存",
    "새 로드맵으로 저장": "保存为新路线图",
    "진행 단계": "进度",
    "진행 단계 3단계 중 {step}단계": "进度：第{step}步，共3步",
    "내 로드맵으로": "前往我的路线图",
    "목표를 적으면 계획이 됩니다": "写下目标，就能变成计划",
    "단계와 할 일은 AI가 나누고, 날짜와 가능 여부는 몰입이 계산해요. 저장 전에 모두 고칠 수 있어요.":
      "阶段和任务由AI拆分，日期和可行性由Molip计算。保存前可以全部修改。",
    "목표와 조건을 고르면 예시 행동으로 시작용 초안을 만들어요. 날짜는 정하지 않고, 저장 전에 모두 고칠 수 있어요.":
      "选择目标和条件后，会用示例行动生成入门草稿。不设定日期，保存前可以全部修改。",
    "목표로 계획 만들기": "从目标制定计划",
    "이미 만든 계획 가져오기": "导入已有计划",
    "AI가 만든 글, 메모, 체크리스트": "AI生成的文字、笔记、清单",
    "어디서 만든 계획이든 Molip의 할 일로 가져와요": "无论在哪里制定的计划，都能导入为Molip的任务",
    "서버 AI로 만들 때만 적은 목표를 Anthropic의 Claude로 보내요 원문은 서버에 저장하지 않아요":
      "仅在使用服务器AI生成时，才会将填写的目标发送到Anthropic的Claude。原文不会保存在服务器上",
    "정리와 초안은 이 기기에서 처리해요": "整理和草稿都在本设备上处理",
    "저장을 선택하면 정리한 계획만 Molip으로 전달돼요": "选择保存后，只有整理好的计划会发送到Molip",
    "Molip 메인 화면에서 약관 동의를 완료해 주세요": "请在Molip主页面完成条款同意",
    "확장 프로그램의 계획을 읽지 못했습니다 JSON 파일로 가져와 주세요": "无法读取扩展程序的计划。请通过JSON文件导入",
    "전달 시간이 만료되었습니다 확장 프로그램에서 다시 보내거나 JSON 파일을 열어 주세요":
      "传递已超时。请从扩展程序重新发送，或打开JSON文件",
    "현재 연결된 서버는 저장 기능 업데이트 전이거나 연결을 확인하지 못했습니다 계획 정리·수정·JSON 내려받기를 먼저 검증할 수 있습니다":
      "当前连接的服务器尚未更新保存功能，或无法确认连接。你可以先试用计划整理、修改和JSON下载",
    "먼저 Molip에 로그인하고 약관 동의를 완료해 주세요": "请先登录Molip并完成条款同意",
    "서버의 가져오기 기능을 먼저 업데이트해 주세요": "请先更新服务器的导入功能",
    "이 브라우저에서는 GPU를 사용할 수 없습니다. 양식 가져오기와 계획 요청문 복사는 가능합니다.":
      "此浏览器无法使用GPU。仍可按格式导入和复制计划提示词。",
    "이 기기는 AI 모델의 GPU 조건을 충족하지 않습니다. 양식 가져오기나 계획 요청문을 사용해 주세요.":
      "此设备不满足AI模型的GPU要求。请按格式导入或使用计划提示词。",
    "AI 실행을 취소했습니다.": "已取消AI运行。",
    "이미 AI가 실행 중입니다. 완료되거나 취소한 뒤 다시 시도해 주세요.": "AI已在运行。请在完成或取消后重试。",
    "AI 모델을 준비합니다. 첫 사용 시 약 0.9 GB를 내려받습니다.": "正在准备AI模型。首次使用时会下载约0.9 GB。",
    "AI 실행 파일을 불러오지 못했습니다. 연결을 확인해 주세요.": "无法加载AI运行文件。请检查网络连接。",
    "브라우저의 AI 실행이 중단됐습니다. 다른 AI 탭을 닫고 다시 시도해 주세요.":
      "浏览器中的AI运行已中断。请关闭其他AI标签页后重试。",
    "AI 모델 준비 {percent}% · 다운로드와 기기 준비 중입니다.": "AI模型准备 {percent}% · 正在下载并准备设备。",
    "모델 준비 시간이 초과됐습니다. 인터넷 연결과 기기의 여유 메모리를 확인한 뒤 다시 시도해 주세요.":
      "模型准备超时。请检查网络连接和设备的可用内存后重试。",
    "모델 준비 완료 · 첫 응답을 기다리고 있습니다.": "模型已就绪 · 正在等待首个响应。",
    "AI가 응답을 시작하지 못했습니다. 다시 시도해 주세요.": "AI未能开始响应。请重试。",
    "AI가 초안을 작성하고 있습니다 · {count}자 작성": "AI正在撰写草稿 · 已写{count}字",
    "AI 생성 시간이 초과됐습니다. 목표를 작게 나누거나 계획 요청문을 사용해 주세요.": "AI生成超时。请把目标拆小，或使用计划提示词。",
    "AI 실행에 실패했습니다. 다시 시도하거나 계획 요청문을 이용해 주세요.": "AI运行失败。请重试或使用计划提示词。",
    "AI는 한 번에 {count}자까지 정리합니다. 글을 나누거나 JSON 양식으로 가져와 주세요.":
      "AI一次最多整理{count}个字符。请拆分内容，或以JSON格式导入。",
    "AI가 정리한 초안입니다. 원문과 비교해 누락되거나 바뀐 할 일이 없는지 확인해 주세요.":
      "这是AI整理的草稿。请与原文对照，确认没有遗漏或被改动的任务。",
    "날짜와 소요 시간은 실제 일정을 확인해 직접 입력해 주세요.": "日期和所需时间请根据实际日程自行填写。",
    "AI가 준비 행동을 고르고 있습니다 · 1/3": "AI正在挑选准备阶段的行动 · 1/3",
    "AI가 실행 행동을 고르고 있습니다 · 2/3": "AI正在挑选执行阶段的行动 · 2/3",
    "AI가 점검 행동을 고르고 있습니다 · 3/3": "AI正在挑选检查阶段的行动 · 3/3",
    "AI가 확인한 조건을 참고해 준비된 행동 후보에서 고른 시작용 초안입니다. 자유롭게 수정해 주세요.":
      "这是AI参考已确认的条件，从预设行动候选中挑选出的入门草稿。请随意修改。",
    "AI 응답이 멈췄습니다. 다시 시도하거나 계획 요청문을 다른 AI에서 사용해 주세요.":
      "AI响应已停止。请重试，或在其他AI中使用计划提示词。",
    "AI 초안이 너무 길어졌습니다. 더 작은 목표로 다시 시도해 주세요.": "AI草稿过长。请用更小的目标重试。",
    "AI가 초안을 끝까지 만들지 못했습니다. 내용을 줄여 다시 시도해 주세요.": "AI未能完成草稿。请精简内容后重试。",
    "이제부터 내가 요청하는 계획은 Molip에 붙여넣을 수 있도록 아래 JSON 형식으로 작성해 줘. JSON 코드 블록 하나만 출력하고, 원문에 없는 날짜와 소요 시간은 만들지 마. 날짜는 YYYY-MM-DD 또는 null, 소요 시간 미정은 0. 단계 12개, 단계당 할 일 25개, 전체 할 일 100개 이내로 작성해 줘.\n{\"project\":{\"name\":\"계획 제목\"},\"stages\":[{\"title\":\"단계 제목\",\"tasks\":[{\"title\":\"할 일\",\"notes\":\"상세 내용\",\"estimate_minutes\":0,\"scheduled_date\":null}]}]}":
      "从现在起，我请你制定的计划都按下面的JSON格式写，方便粘贴到Molip。只输出一个JSON代码块，不要编造原文中没有的日期和所需时间。日期用YYYY-MM-DD或null，所需时间未定填0。阶段不超过12个，每个阶段的任务不超过25个，任务总数不超过100个。\n{\"project\":{\"name\":\"计划标题\"},\"stages\":[{\"title\":\"阶段标题\",\"tasks\":[{\"title\":\"任务\",\"notes\":\"详细内容\",\"estimate_minutes\":0,\"scheduled_date\":null}]}]}",
    "언제, 얼마나 시간을 쓸 수 있나요": "什么时候、能用多少时间",
    "얼마나 오래, 또는 언제까지 할까요": "要持续多久，或到什么时候",
    "평일 하루 30분": "工作日每天30分钟",
    "매일 15분": "每天15分钟",
    "평일 하루 1시간": "工作日每天1小时",
    "주말 하루 2시간": "周末每天2小时",
    "주 3회 1시간": "每周3次，每次1小时",
    "2주 동안": "为期2周",
    "4주 동안": "为期4周",
    "8주 동안": "为期8周",
    "3개월 동안": "为期3个月",
    "미정": "未定",
    "완료했는지 확인할 수 있는 결과를 적어 주세요.": "请写下可以确认是否完成的结果。",
    "단계 설명": "阶段说明",
    "{label}: 1~{max}자 이내로 입력해 주세요.": "{label}：请输入1～{max}个字符。",
    "숫자는 0~{max} 사이의 정수여야 합니다.": "数字必须是0～{max}之间的整数。",
    "원문의 숫자 또는 날짜({numbers})가 초안에 보이지 않습니다. 수량·기한을 원문과 비교해 보완해 주세요.":
      "草稿中没有原文里的数字或日期（{numbers}）。请对照原文补充数量和期限。",
    "AI가 계획 앞뒤에 덧붙인 설명 {count}줄은 할 일로 가져오지 않았습니다.":
      "AI在计划前后附加的{count}行说明未作为任务导入。",
    "직접 입력한 조건: {outcome} / 기간: {period} / 한 번에 쓸 시간: {minutes}":
      "填写的条件：{outcome} / 期限：{period} / 每次时间：{minutes}",
    "목표는 {max}자 이내로 적어 주세요": "目标请控制在{max}个字符以内",
    "올바른 계획 객체가 필요합니다.": "需要有效的计划对象。",
    "허용되지 않은 항목이 있습니다. 계획 양식을 확인해 주세요.": "存在不允许的字段。请检查计划格式。",
    "날짜는 YYYY-MM-DD 형식으로 입력해 주세요.": "日期请按YYYY-MM-DD格式填写。",
    "존재하지 않는 날짜입니다.": "该日期不存在。",
    "먼저 계획을 붙여넣어 주세요.": "请先粘贴计划。",
    "계획이 너무 깁니다. 48 KB 이내로 나누어 주세요.": "计划过长。请拆分为48 KB以内。",
    "프로젝트 색상을 확인해 주세요.": "请检查项目颜色。",
    "단계는 1~12개까지 가져올 수 있습니다.": "可导入1～12个阶段。",
    "단계의 시작일이 종료일보다 늦습니다.": "阶段的开始日期晚于结束日期。",
    "각 단계에는 할 일이 1~25개 필요합니다.": "每个阶段需要1～25项任务。",
    "할 일의 날짜가 단계 기간을 벗어납니다.": "任务的日期超出了阶段期间。",
    "한 번에 할 일 100개까지 가져올 수 있습니다.": "一次最多可导入100项任务。",
    "정리한 계획이 너무 큽니다. 나누어 가져와 주세요.": "整理后的计划过大。请分批导入。",
    "JSON 형식을 읽을 수 없습니다. 괄호와 쉼표를 확인해 주세요.": "无法读取JSON。请检查括号和逗号。",
    "프로젝트 제목은 맨 위에 한 번만 입력해 주세요.": "项目标题只能在最上方填写一次。",
    "이 글은 양식으로 바로 읽기 어렵습니다. 브라우저 AI로 정리하거나 ‘# 프로젝트 / ## 단계 / - 할 일’ 양식을 사용해 주세요.":
      "这段内容无法直接按格式读取。请用浏览器AI整理，或使用“# 项目 / ## 阶段 / - 任务”格式。",
    "AI가 계획 대신 안내 문구를 섞어 출력했습니다. 다시 시도하거나 양식으로 가져와 주세요.":
      "AI在计划中混入了指示文字。请重试或按格式导入。",
    "날짜와 소요 시간은 제목에 적혀 있어도 자동 배정하지 않았습니다. 미리보기에서 확인해 주세요.":
      "即使标题中写有日期和所需时间，也不会自动分配。请在预览中确认。",
    "들여쓴 내용은 바로 위 할 일의 메모에 보존했습니다.": "缩进的内容已保存为上一项任务的备注。",
    "AI의 하위 제목을 각각의 단계로 정리했습니다. 단계 순서를 확인해 주세요.": "已将AI的小标题分别整理为阶段。请检查阶段顺序。",
    "목표는 120자 이내로 적어 주세요. 긴 계획은 ‘계획 가져오기’를 이용해 주세요.":
      "目标请控制在120个字符以内。较长的计划请使用“粘贴已有计划”。",
    "원하는 결과를 8~400자로 구체적으로 적어 주세요.": "请用8～400个字符具体描述期望的结果。",
    "기간을 선택하거나 80자 이내로 적어 주세요. 아직 모르면 ‘미정’을 선택하세요.":
      "请选择期限或在80个字符以内填写。如果还不确定，请选择“还不确定”。",
    "한 번에 쓸 수 있는 시간을 선택해 주세요.": "请选择每次可用时间。",
    "AI가 행동 선택을 완료하지 못했습니다. ‘기본 초안 만들기’로 바로 시작할 수 있습니다.":
      "AI未能完成行动选择。可以用“生成基础草稿”直接开始。",
    "AI의 행동 선택을 확인하지 못했습니다. ‘기본 초안 만들기’를 이용해 주세요.": "无法确认AI的行动选择。请使用“生成基础草稿”。",
    "AI의 행동 선택을 확인하지 못했습니다. 기본 초안으로 바로 시작할 수 있습니다.": "无法确认AI的行动选择。可以直接从基础草稿开始。",
    "AI의 행동 선택을 확인하지 못했습니다. 기본 초안을 이용해 주세요.": "无法确认AI的行动选择。请使用基础草稿。",
    "시작용 초안입니다. 실제 일정·준비물·개인 사정에 맞게 수정해 주세요. 날짜와 소요 시간은 자동 확정하지 않았습니다.":
      "这是入门草稿。请根据实际日程、所需物品和个人情况修改。日期和所需时间未自动确定。",
  },
};
