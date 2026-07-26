import SwiftUI

struct TimerView: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    var body: some View {
        NavigationStack {
            GeometryReader { geometry in
                ScrollView {
                    VStack(spacing: dynamicTypeSize.isAccessibilitySize ? 18 : 28) {
                        Label(
                            model.session.isRunning ? "집중 중" : "일시정지",
                            systemImage: model.session.isRunning ? "circle.fill" : "pause.circle.fill"
                        )
                        .font(.caption.weight(.bold))
                        .foregroundStyle(Color.molipYellow)

                        Text(model.selectedTask?.title ?? "집중할 일을 골라주세요")
                            .font(.title.weight(.bold))
                            .multilineTextAlignment(.center)
                            .fixedSize(horizontal: false, vertical: true)

                        TimerDial(
                            elapsed: model.elapsedSeconds,
                            progress: model.timerProgress,
                            targetMinutes: model.selectedTask?.plannedMinutes ?? 0,
                            diameter: dialDiameter(for: geometry.size)
                        )

                        controls

                        Text("선택한 방해 요소 \(model.blocker.selectionCount)개 · \(model.blocker.statusText)")
                            .font(.caption)
                            .foregroundStyle(.secondary)
                            .multilineTextAlignment(.center)
                    }
                    .frame(maxWidth: .infinity, minHeight: geometry.size.height)
                    .padding(.horizontal, 20)
                    .padding(.vertical, 18)
                }
                .scrollBounceBehavior(.basedOnSize)
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .background(Color.focusInk)
            .foregroundStyle(.white)
            .navigationTitle("타이머")
            #if os(iOS)
            .navigationBarTitleDisplayMode(.inline)
            #endif
        }
    }

    private var controls: some View {
        ViewThatFits(in: .horizontal) {
            HStack(spacing: 12) {
                timerToggleButton
                endSessionButton
            }

            VStack(spacing: 12) {
                timerToggleButton
                    .frame(maxWidth: .infinity)
                endSessionButton
                    .frame(maxWidth: .infinity)
            }
        }
    }

    private var timerToggleButton: some View {
        Button(model.session.isRunning ? "일시정지" : "계속하기") {
            model.toggleTimer()
        }
        .buttonStyle(.borderedProminent)
        .tint(.molipYellow)
        .foregroundStyle(Color.focusInk)
        .controlSize(.large)
    }

    private var endSessionButton: some View {
        Button("세션 종료") {
            model.endSession()
        }
        .buttonStyle(.bordered)
        .tint(.white)
        .controlSize(.large)
    }

    private func dialDiameter(for size: CGSize) -> CGFloat {
        let widthLimit = max(170, min(320, size.width - 48))
        let heightLimit: CGFloat
        if dynamicTypeSize.isAccessibilitySize || size.height < 520 {
            heightLimit = 190
        } else if size.height < 700 {
            heightLimit = 250
        } else {
            heightLimit = 320
        }
        return min(widthLimit, heightLimit)
    }
}
