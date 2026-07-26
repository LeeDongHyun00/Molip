import XCTest
@testable import Molip

final class TaskParserTests: XCTestCase {
    func testParsesKoreanHours() {
        XCTAssertEqual(
            TaskParser.parse("프로젝트 2시간"),
            ParsedTask(title: "프로젝트", plannedMinutes: 120)
        )
    }

    func testParsesKoreanMinutes() {
        XCTAssertEqual(
            TaskParser.parse("구인공고 30분"),
            ParsedTask(title: "구인공고", plannedMinutes: 30)
        )
    }

    func testCombinesHoursAndMinutes() {
        XCTAssertEqual(
            TaskParser.parse("포트폴리오 정리 1시간 15분"),
            ParsedTask(title: "포트폴리오 정리", plannedMinutes: 75)
        )
    }

    func testUsesThirtyMinuteDefault() {
        XCTAssertEqual(
            TaskParser.parse("회고 작성"),
            ParsedTask(title: "회고 작성", plannedMinutes: 30)
        )
    }

    func testRejectsWhitespaceOnlyInput() {
        XCTAssertNil(TaskParser.parse("   \n"))
    }
}
