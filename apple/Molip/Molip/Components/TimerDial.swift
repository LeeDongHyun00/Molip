import SwiftUI

struct TimerDial: View {
    var elapsed: TimeInterval
    var progress: Double
    var targetMinutes: Int
    var diameter: CGFloat = 250

    var body: some View {
        let ringWidth = max(10, min(16, diameter / 16))

        ZStack {
            Circle()
                .stroke(Color.white.opacity(0.14), lineWidth: ringWidth)

            Circle()
                .trim(from: 0, to: max(0.012, min(1, progress)))
                .stroke(
                    Color.molipYellow,
                    style: StrokeStyle(lineWidth: ringWidth, lineCap: .round)
                )
                .rotationEffect(.degrees(-90))

            VStack(spacing: 8) {
                Text(AppModel.clockLabel(elapsed))
                    .font(.system(size: max(30, diameter * 0.15), weight: .semibold, design: .rounded))
                    .fontWidth(.condensed)
                    .monospacedDigit()
                    .lineLimit(1)
                    .minimumScaleFactor(0.45)
                    .foregroundStyle(.white)

                Text("\(AppModel.minutesLabel(targetMinutes)) 목표 · \(Int(progress * 100))%")
                    .font(.caption)
                    .foregroundStyle(.white.opacity(0.62))
                    .multilineTextAlignment(.center)
                    .lineLimit(2)
                    .minimumScaleFactor(0.7)
            }
            .padding(max(18, diameter * 0.12))
        }
        .frame(width: diameter, height: diameter)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("집중 타이머")
        .accessibilityValue("\(AppModel.clockLabel(elapsed)) 경과, \(Int(progress * 100))퍼센트 진행")
    }
}
