import Foundation

struct ParsedTask: Equatable {
    var title: String
    var plannedMinutes: Int
}

enum TaskParser {
    static func parse(_ input: String) -> ParsedTask? {
        let trimmed = input.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return nil }

        let hours = firstNumber(matching: #"(\d+(?:\.\d+)?)\s*시간"#, in: trimmed) ?? 0
        let minutes = firstNumber(matching: #"(\d+)\s*분"#, in: trimmed) ?? 0
        let totalMinutes = max(5, Int((hours * 60 + minutes).rounded()) == 0 ? 30 : Int((hours * 60 + minutes).rounded()))

        let title = trimmed
            .replacingOccurrences(of: #"\d+(?:\.\d+)?\s*시간"#, with: "", options: .regularExpression)
            .replacingOccurrences(of: #"\d+\s*분"#, with: "", options: .regularExpression)
            .replacingOccurrences(of: #"[·,]"#, with: " ", options: .regularExpression)
            .replacingOccurrences(of: #"\s+"#, with: " ", options: .regularExpression)
            .trimmingCharacters(in: .whitespacesAndNewlines)

        return ParsedTask(
            title: title.isEmpty ? "새로운 할 일" : title,
            plannedMinutes: totalMinutes
        )
    }

    private static func firstNumber(matching pattern: String, in input: String) -> Double? {
        guard let expression = try? NSRegularExpression(pattern: pattern) else { return nil }
        let range = NSRange(input.startIndex..., in: input)
        guard
            let match = expression.firstMatch(in: input, range: range),
            match.numberOfRanges > 1,
            let numberRange = Range(match.range(at: 1), in: input)
        else {
            return nil
        }
        return Double(input[numberRange])
    }
}
