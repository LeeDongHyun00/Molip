import XCTest
@testable import Molip

final class FocusSessionTests: XCTestCase {
    private let firstTaskID = UUID(uuidString: "60D94868-7CB9-47BE-A6E0-A86056FF99C2")!
    private let secondTaskID = UUID(uuidString: "7A333CEF-C3F5-42A6-87E0-A1A51D8B4868")!

    func testElapsedTimeUsesWallClockWhileRunning() {
        let start = Date(timeIntervalSince1970: 1_000)
        var session = FocusSession()
        session.start(taskID: firstTaskID, at: start)

        XCTAssertEqual(session.elapsed(at: start.addingTimeInterval(42)), 42)
    }

    func testPauseAndResumeAccumulatesTime() {
        let start = Date(timeIntervalSince1970: 1_000)
        var session = FocusSession()
        session.start(taskID: firstTaskID, at: start)
        session.pause(at: start.addingTimeInterval(42))
        session.start(taskID: firstTaskID, at: start.addingTimeInterval(100))

        XCTAssertEqual(session.elapsed(at: start.addingTimeInterval(118)), 60)
    }

    func testSwitchingTasksResetsElapsedTime() {
        let start = Date(timeIntervalSince1970: 1_000)
        var session = FocusSession()
        session.start(taskID: firstTaskID, at: start)
        session.pause(at: start.addingTimeInterval(42))
        session.start(taskID: secondTaskID, at: start.addingTimeInterval(100))

        XCTAssertEqual(session.elapsed(at: start.addingTimeInterval(110)), 10)
        XCTAssertEqual(session.taskID, secondTaskID)
    }

    func testFinishCreatesHistoryEntryAndResetsActiveSession() throws {
        let start = Date(timeIntervalSince1970: 1_000)
        var session = FocusSession()
        session.start(taskID: firstTaskID, at: start)

        let entry = try XCTUnwrap(
            session.finish(taskTitle: "프로젝트 집중 작업", at: start.addingTimeInterval(42))
        )

        XCTAssertEqual(entry.taskID, firstTaskID)
        XCTAssertEqual(entry.taskTitle, "프로젝트 집중 작업")
        XCTAssertEqual(entry.durationSeconds, 42)
        XCTAssertEqual(entry.endedAt, start.addingTimeInterval(42))
        XCTAssertNil(session.taskID)
        XCTAssertFalse(session.isRunning)
        XCTAssertEqual(session.accumulatedSeconds, 0)
    }

    func testFinishedWorkCanBePreservedBeforeSwitchingTasks() throws {
        let start = Date(timeIntervalSince1970: 1_000)
        var session = FocusSession()
        session.start(taskID: firstTaskID, at: start)

        let previousEntry = try XCTUnwrap(
            session.finish(taskTitle: "첫 작업", at: start.addingTimeInterval(60))
        )
        session.start(taskID: secondTaskID, at: start.addingTimeInterval(100))

        XCTAssertEqual(previousEntry.durationSeconds, 60)
        XCTAssertEqual(previousEntry.taskID, firstTaskID)
        XCTAssertEqual(session.taskID, secondTaskID)
        XCTAssertEqual(session.elapsed(at: start.addingTimeInterval(110)), 10)
    }

    func testLegacySnapshotDecodesWithEmptyHistory() throws {
        struct LegacySnapshot: Encodable {
            var tasks: [FocusTask]
            var selectedTaskID: UUID?
            var session: FocusSession
        }

        let legacy = LegacySnapshot(
            tasks: FocusTask.defaults,
            selectedTaskID: firstTaskID,
            session: FocusSession(taskID: firstTaskID, accumulatedSeconds: 42, startedAt: nil)
        )

        let decoded = try JSONDecoder().decode(
            AppSnapshot.self,
            from: JSONEncoder().encode(legacy)
        )

        XCTAssertTrue(decoded.history.isEmpty)
    }
}
