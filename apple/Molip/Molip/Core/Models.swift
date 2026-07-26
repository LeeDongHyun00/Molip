import Foundation

enum AppDestination: String, CaseIterable, Codable, Identifiable {
    case today
    case timer
    case blocker
    case report

    var id: Self { self }

    var title: String {
        switch self {
        case .today: "오늘"
        case .timer: "타이머"
        case .blocker: "차단"
        case .report: "리포트"
        }
    }

    var systemImage: String {
        switch self {
        case .today: "checklist"
        case .timer: "timer"
        case .blocker: "shield.lefthalf.filled"
        case .report: "chart.bar.xaxis"
        }
    }
}

struct FocusTask: Identifiable, Codable, Hashable {
    var id: UUID
    var title: String
    var note: String
    var plannedMinutes: Int
    var isCompleted: Bool

    init(
        id: UUID = UUID(),
        title: String,
        note: String,
        plannedMinutes: Int,
        isCompleted: Bool = false
    ) {
        self.id = id
        self.title = title
        self.note = note
        self.plannedMinutes = max(5, plannedMinutes)
        self.isCompleted = isCompleted
    }
}

extension FocusTask {
    static let defaults: [FocusTask] = [
        FocusTask(
            id: UUID(uuidString: "A55D0A2C-E8F5-4CB5-8D49-2A0F015CB28F")!,
            title: "프로젝트 집중 작업",
            note: "가장 중요한 일 · 지금 집중 중",
            plannedMinutes: 120
        ),
        FocusTask(
            id: UUID(uuidString: "88FC340A-F027-485D-B362-1DE2D5406380")!,
            title: "구인공고 확인",
            note: "빠른 작업 · 5개만 보기",
            plannedMinutes: 30
        ),
        FocusTask(
            id: UUID(uuidString: "72FA764F-971A-4EC2-8E8A-F049585FA600")!,
            title: "포트폴리오 정리",
            note: "디자인 케이스 업데이트",
            plannedMinutes: 60
        ),
        FocusTask(
            id: UUID(uuidString: "66541B4B-FBB1-4D6F-B018-8AE444154EA9")!,
            title: "메일함 비우기",
            note: "완료 · 실제 12분",
            plannedMinutes: 12,
            isCompleted: true
        )
    ]
}

struct FocusSession: Codable, Equatable {
    var taskID: UUID?
    var accumulatedSeconds: TimeInterval = 0
    var startedAt: Date?

    var isRunning: Bool { startedAt != nil }

    func elapsed(at date: Date) -> TimeInterval {
        guard let startedAt else { return max(0, accumulatedSeconds) }
        return max(0, accumulatedSeconds + date.timeIntervalSince(startedAt))
    }

    mutating func start(taskID: UUID, at date: Date) {
        if self.taskID != taskID {
            self.taskID = taskID
            accumulatedSeconds = 0
            startedAt = nil
        }
        guard startedAt == nil else { return }
        startedAt = date
    }

    mutating func pause(at date: Date) {
        guard startedAt != nil else { return }
        accumulatedSeconds = elapsed(at: date)
        startedAt = nil
    }

    mutating func reset(taskID: UUID? = nil) {
        self.taskID = taskID
        accumulatedSeconds = 0
        startedAt = nil
    }

    mutating func finish(taskTitle: String, at date: Date) -> FocusHistoryEntry? {
        pause(at: date)
        let duration = max(0, accumulatedSeconds)
        let finishedTaskID = taskID
        reset()

        guard let finishedTaskID, duration >= 1 else { return nil }
        return FocusHistoryEntry(
            taskID: finishedTaskID,
            taskTitle: taskTitle,
            durationSeconds: duration,
            endedAt: date
        )
    }
}

struct FocusHistoryEntry: Identifiable, Codable, Hashable {
    var id: UUID
    var taskID: UUID
    var taskTitle: String
    var durationSeconds: TimeInterval
    var endedAt: Date

    init(
        id: UUID = UUID(),
        taskID: UUID,
        taskTitle: String,
        durationSeconds: TimeInterval,
        endedAt: Date
    ) {
        self.id = id
        self.taskID = taskID
        self.taskTitle = taskTitle
        self.durationSeconds = max(0, durationSeconds)
        self.endedAt = endedAt
    }
}

struct AppSnapshot: Codable {
    var tasks: [FocusTask]
    var selectedTaskID: UUID?
    var session: FocusSession
    var history: [FocusHistoryEntry]

    init(
        tasks: [FocusTask],
        selectedTaskID: UUID?,
        session: FocusSession,
        history: [FocusHistoryEntry] = []
    ) {
        self.tasks = tasks
        self.selectedTaskID = selectedTaskID
        self.session = session
        self.history = history
    }

    private enum CodingKeys: String, CodingKey {
        case tasks
        case selectedTaskID
        case session
        case history
    }

    init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        tasks = try container.decode([FocusTask].self, forKey: .tasks)
        selectedTaskID = try container.decodeIfPresent(UUID.self, forKey: .selectedTaskID)
        session = try container.decode(FocusSession.self, forKey: .session)
        history = try container.decodeIfPresent([FocusHistoryEntry].self, forKey: .history) ?? []
    }
}
