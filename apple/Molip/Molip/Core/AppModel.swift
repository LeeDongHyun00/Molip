import Foundation
import Observation

@Observable
@MainActor
final class AppModel {
    private let persistence: any SnapshotPersisting
    private var ticker: Timer?
    private var toastTask: Task<Void, Never>?

    let blocker: BlockerController
    var tasks: [FocusTask]
    var history: [FocusHistoryEntry]
    var selectedTaskID: UUID?
    var session: FocusSession
    var now = Date()
    var destination: AppDestination = .today
    var isAddingTask = false
    var toast: String?

    init(
        persistence: any SnapshotPersisting = UserDefaultsPersistenceStore(),
        blocker: BlockerController? = nil
    ) {
        self.persistence = persistence
        self.blocker = blocker ?? BlockerController()

        if let snapshot = persistence.load() {
            tasks = snapshot.tasks
            history = snapshot.history
            selectedTaskID = snapshot.selectedTaskID
            session = snapshot.session
        } else {
            tasks = FocusTask.defaults
            history = []
            selectedTaskID = FocusTask.defaults.first?.id
            session = FocusSession(
                taskID: FocusTask.defaults.first?.id,
                accumulatedSeconds: 0,
                startedAt: nil
            )
        }
    }

    var selectedTask: FocusTask? {
        tasks.first(where: { $0.id == selectedTaskID }) ?? tasks.first
    }

    var completedCount: Int {
        tasks.filter(\.isCompleted).count
    }

    var dayProgress: Double {
        guard !tasks.isEmpty else { return 0 }
        return Double(completedCount) / Double(tasks.count)
    }

    var elapsedSeconds: TimeInterval {
        session.elapsed(at: now)
    }

    var timerProgress: Double {
        guard let selectedTask else { return 0 }
        return min(1, elapsedSeconds / Double(selectedTask.plannedMinutes * 60))
    }

    var remainingFocusDuration: TimeInterval {
        guard let selectedTask else { return 0 }
        return max(0, Double(selectedTask.plannedMinutes * 60) - elapsedSeconds)
    }

    var openMinutes: Int {
        tasks.filter { !$0.isCompleted }.reduce(0) { $0 + $1.plannedMinutes }
    }

    var totalMinutes: Int {
        tasks.reduce(0) { $0 + $1.plannedMinutes }
    }

    var todayFocusSeconds: TimeInterval {
        history
            .filter { Calendar.autoupdatingCurrent.isDate($0.endedAt, inSameDayAs: now) }
            .reduce(0) { $0 + $1.durationSeconds }
    }

    var todayTrackedSeconds: TimeInterval {
        todayFocusSeconds + elapsedSeconds
    }

    var weekFocusSeconds: TimeInterval {
        let calendar = Calendar.autoupdatingCurrent
        guard let interval = calendar.dateInterval(of: .weekOfYear, for: now) else { return 0 }
        return history
            .filter { interval.contains($0.endedAt) }
            .reduce(0) { $0 + $1.durationSeconds }
    }

    var currentStreak: Int {
        let calendar = Calendar.autoupdatingCurrent
        let focusDays = Set(history.map { calendar.startOfDay(for: $0.endedAt) })
        guard !focusDays.isEmpty else { return 0 }

        var cursor = calendar.startOfDay(for: now)
        if !focusDays.contains(cursor) {
            guard
                let yesterday = calendar.date(byAdding: .day, value: -1, to: cursor),
                focusDays.contains(yesterday)
            else {
                return 0
            }
            cursor = yesterday
        }

        var count = 0
        while focusDays.contains(cursor) {
            count += 1
            guard let previousDay = calendar.date(byAdding: .day, value: -1, to: cursor) else { break }
            cursor = previousDay
        }
        return count
    }

    var planMessage: String {
        "오늘은 \(Self.minutesLabel(openMinutes))이면 충분해요"
    }

    func activate() {
        now = Date()
        if session.isRunning {
            startTicker()
            blocker.setProtection(
                active: true,
                remainingDuration: remainingFocusDuration
            )
        }
    }

    func persist() {
        persistence.save(
            AppSnapshot(
                tasks: tasks,
                selectedTaskID: selectedTaskID,
                session: session,
                history: history
            )
        )
        blocker.persistSelection()
    }

    func addTask(from input: String) {
        guard let parsed = TaskParser.parse(input) else { return }
        let task = FocusTask(
            title: parsed.title,
            note: "입력한 시간을 계획에 반영했어요",
            plannedMinutes: parsed.plannedMinutes
        )
        tasks.insert(task, at: 0)
        persist()
        notify("\(task.title), \(Self.minutesLabel(task.plannedMinutes))으로 추가했어요.")
    }

    func toggleCompletion(of task: FocusTask) {
        guard let index = tasks.firstIndex(where: { $0.id == task.id }) else { return }
        tasks[index].isCompleted.toggle()
        if tasks[index].isCompleted, selectedTaskID == task.id {
            pauseTimer()
        }
        persist()
        notify(tasks[index].isCompleted ? "할 일을 완료했어요." : "할 일을 다시 열었어요.")
    }

    func start(task: FocusTask) {
        guard !task.isCompleted else { return }
        let date = Date()
        if session.taskID != task.id, let entry = finishCurrentSession(at: date) {
            history.append(entry)
        }
        selectedTaskID = task.id
        session.start(taskID: task.id, at: date)
        now = date
        startTicker()
        blocker.setProtection(
            active: true,
            remainingDuration: remainingFocusDuration
        )
        persist()
        notify("\(task.title) 집중을 시작했어요.")
    }

    func toggleTimer() {
        if session.isRunning {
            pauseTimer()
        } else if let selectedTask, !selectedTask.isCompleted {
            start(task: selectedTask)
        }
    }

    func pauseTimer() {
        let date = Date()
        session.pause(at: date)
        now = date
        ticker?.invalidate()
        ticker = nil
        blocker.setProtection(active: false)
        persist()
    }

    func endSession() {
        let date = Date()
        let entry = finishCurrentSession(at: date)
        if let entry {
            history.append(entry)
        }
        now = date
        ticker?.invalidate()
        ticker = nil
        blocker.setProtection(active: false)
        persist()
        notify(entry == nil ? "종료할 집중 기록이 없어요." : "집중 세션을 기록했어요.")
    }

    func notify(_ message: String) {
        toastTask?.cancel()
        toast = message
        toastTask = Task { [weak self] in
            try? await Task.sleep(for: .seconds(2.5))
            guard !Task.isCancelled else { return }
            self?.toast = nil
        }
    }

    private func startTicker() {
        ticker?.invalidate()
        let timer = Timer(timeInterval: 1, repeats: true) { [weak self] _ in
            Task { @MainActor in
                self?.tick()
            }
        }
        RunLoop.main.add(timer, forMode: .common)
        ticker = timer
    }

    private func tick() {
        now = Date()
        guard session.isRunning else { return }
        if timerProgress >= 1 {
            endSession()
            notify("목표 시간을 채우고 세션을 기록했어요. 잠깐 쉬어가도 좋아요.")
        }
    }

    private func finishCurrentSession(at date: Date) -> FocusHistoryEntry? {
        let taskTitle = tasks.first(where: { $0.id == session.taskID })?.title ?? "집중 세션"
        return session.finish(taskTitle: taskTitle, at: date)
    }

    static func minutesLabel(_ minutes: Int) -> String {
        let hours = minutes / 60
        let remainder = minutes % 60
        if hours > 0, remainder > 0 { return "\(hours)시간 \(remainder)분" }
        if hours > 0 { return "\(hours)시간" }
        return "\(remainder)분"
    }

    static func clockLabel(_ seconds: TimeInterval) -> String {
        let value = max(0, Int(seconds.rounded(.down)))
        let hours = value / 3_600
        let minutes = (value % 3_600) / 60
        let remainingSeconds = value % 60
        if hours > 0 {
            return String(format: "%02d:%02d:%02d", hours, minutes, remainingSeconds)
        }
        return String(format: "%02d:%02d", minutes, remainingSeconds)
    }
}
