import SwiftUI

struct ReportView: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        NavigationStack {
            List {
                Section("오늘") {
                    LabeledContent("완료한 할 일", value: "\(model.completedCount) / \(model.tasks.count)")
                    LabeledContent("기록한 세션", value: "\(todaySessionCount)개")
                    LabeledContent("집중 시간", value: AppModel.clockLabel(model.todayFocusSeconds))
                    LabeledContent("전체 계획", value: AppModel.minutesLabel(model.totalMinutes))

                    VStack(alignment: .leading, spacing: 8) {
                        HStack {
                            Text("진행률")
                            Spacer()
                            Text("\(Int(model.dayProgress * 100))%")
                                .foregroundStyle(.secondary)
                        }
                        ProgressView(value: model.dayProgress)
                            .tint(.actionTint)
                    }
                }

                Section("이번 주") {
                    LabeledContent("연속 몰입", value: "\(model.currentStreak)일")
                    LabeledContent("집중 시간", value: AppModel.clockLabel(model.weekFocusSeconds))
                    LabeledContent("차단 대상", value: "\(model.blocker.selectionCount)개")
                }

                Section {
                    Label("기기 간 리포트 동기화는 서버 연결 단계에서 추가됩니다.", systemImage: "icloud.slash")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                }
            }
            .navigationTitle("리포트")
        }
    }

    private var todaySessionCount: Int {
        model.history.filter {
            Calendar.autoupdatingCurrent.isDate($0.endedAt, inSameDayAs: model.now)
        }.count
    }
}
