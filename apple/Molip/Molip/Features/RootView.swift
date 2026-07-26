import SwiftUI

struct RootView: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        @Bindable var model = model

        Group {
            #if os(iOS)
            TabView(selection: $model.destination) {
                TodayView()
                    .tabItem { Label(AppDestination.today.title, systemImage: AppDestination.today.systemImage) }
                    .tag(AppDestination.today)

                TimerView()
                    .tabItem { Label(AppDestination.timer.title, systemImage: AppDestination.timer.systemImage) }
                    .tag(AppDestination.timer)

                BlockerView()
                    .tabItem { Label(AppDestination.blocker.title, systemImage: AppDestination.blocker.systemImage) }
                    .tag(AppDestination.blocker)

                ReportView()
                    .tabItem { Label(AppDestination.report.title, systemImage: AppDestination.report.systemImage) }
                    .tag(AppDestination.report)
            }
            #else
            NavigationSplitView {
                List(selection: macSelection) {
                    Section {
                        ForEach(AppDestination.allCases) { destination in
                            Label(destination.title, systemImage: destination.systemImage)
                                .tag(Optional(destination))
                        }
                    }

                    Section("이번 주 연속 몰입") {
                        LabeledContent("연속 기록") {
                            Text("\(model.currentStreak)일")
                                .font(.title2.weight(.semibold))
                        }
                    }
                }
                .navigationTitle("몰입")
                .navigationSplitViewColumnWidth(min: 190, ideal: 220, max: 260)
            } detail: {
                destinationView(model.destination)
            }
            #endif
        }
        .overlay(alignment: .bottom) {
            if let toast = model.toast {
                Text(toast)
                    .font(.callout.weight(.semibold))
                    .foregroundStyle(.white)
                    .padding(.horizontal, 18)
                    .padding(.vertical, 12)
                    .background(Color.focusInk, in: .rect(cornerRadius: 12))
                    .shadow(radius: 18, y: 8)
                    .padding(.bottom, 24)
                    .transition(.move(edge: .bottom).combined(with: .opacity))
                    .accessibilityAddTraits(.isStaticText)
            }
        }
        .animation(.snappy, value: model.toast)
    }

    #if os(macOS)
    private var macSelection: Binding<AppDestination?> {
        Binding(
            get: { model.destination },
            set: { value in
                if let value { model.destination = value }
            }
        )
    }

    @ViewBuilder
    private func destinationView(_ destination: AppDestination) -> some View {
        switch destination {
        case .today: TodayView()
        case .timer: TimerView()
        case .blocker: BlockerView()
        case .report: ReportView()
        }
    }
    #endif
}
