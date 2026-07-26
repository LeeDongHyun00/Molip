import SwiftUI

struct TaskRow: View {
    @Environment(AppModel.self) private var model
    let task: FocusTask
    var showsStartButton = true

    private var isSelected: Bool {
        model.selectedTaskID == task.id && !task.isCompleted
    }

    var body: some View {
        HStack(spacing: 12) {
            Button {
                model.toggleCompletion(of: task)
            } label: {
                Image(systemName: task.isCompleted ? "checkmark.square.fill" : "square")
                    .font(.title3)
                    .foregroundStyle(task.isCompleted ? Color.focusInk : Color.secondary)
            }
            .buttonStyle(.plain)
            .accessibilityLabel(task.isCompleted ? "\(task.title) 완료 취소" : "\(task.title) 완료")

            VStack(alignment: .leading, spacing: 4) {
                Text(task.title)
                    .font(.body.weight(.semibold))
                    .strikethrough(task.isCompleted)
                    .lineLimit(1)

                Text(task.note)
                    .font(.caption)
                    .foregroundStyle(.secondary)
                    .lineLimit(1)
            }

            Spacer(minLength: 8)

            Text(task.isCompleted ? "완료" : AppModel.minutesLabel(task.plannedMinutes))
                .font(.caption.weight(.semibold))
                .foregroundStyle(.secondary)

            if showsStartButton, !task.isCompleted, !isSelected {
                Button("시작") {
                    model.start(task: task)
                }
                .buttonStyle(.bordered)
                .controlSize(.small)
            }
        }
        .padding(.vertical, 6)
        .contentShape(.rect)
        .accessibilityElement(children: .contain)
    }
}
