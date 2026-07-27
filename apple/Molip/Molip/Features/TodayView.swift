import SwiftUI

struct TodayView: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        #if os(iOS)
        phoneContent
        #else
        macContent
        #endif
    }

    #if os(iOS)
    private var phoneContent: some View {
        @Bindable var model = model

        return NavigationStack {
            List {
                Section {
                    PlanSummaryCard()
                        .listRowInsets(EdgeInsets())
                        .listRowBackground(Color.clear)
                }

                Section {
                    ForEach(model.tasks) { task in
                        TaskRow(task: task, showsStartButton: false)
                            .swipeActions(edge: .trailing, allowsFullSwipe: true) {
                                if !task.isCompleted {
                                    Button("시작", systemImage: "play.fill") {
                                        model.start(task: task)
                                    }
                                    .tint(.focusInk)
                                }
                            }
                    }
                } header: {
                    HStack {
                        Text("오늘 할 일")
                        Spacer()
                        Text("\(model.completedCount) / \(model.tasks.count) 완료")
                    }
                }

                Section {
                    CompactTimerCard()
                        .listRowInsets(EdgeInsets())
                        .listRowBackground(Color.clear)
                }

                Section {
                    ProtectionSummary()
                    DayProgressSummary()
                }
            }
            .listStyle(.insetGrouped)
            .navigationTitle("오늘")
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Button("할 일 추가", systemImage: "plus") {
                        model.isAddingTask = true
                    }
                }
            }
            .sheet(isPresented: $model.isAddingTask) {
                AddTaskView()
            }
        }
    }
    #endif

    #if os(macOS)
    private var macContent: some View {
        @Bindable var model = model

        return ScrollView {
            VStack(alignment: .leading, spacing: MolipMetric.contentSpacing) {
                HStack(alignment: .center, spacing: 24) {
                    VStack(alignment: .leading, spacing: 5) {
                        Text(todayHeading)
                            .font(.caption)
                            .foregroundStyle(.secondary)
                        Text("좋은 오후예요, 동현님")
                            .font(.largeTitle.weight(.bold))
                    }

                    Spacer()
                    PlanSummaryCard()
                        .frame(maxWidth: 360)
                }

                ViewThatFits(in: .horizontal) {
                    HStack(alignment: .top, spacing: MolipMetric.contentSpacing) {
                        TaskPlanCard()
                            .frame(minWidth: 430, maxWidth: 560)
                        focusColumn
                    }

                    VStack(spacing: MolipMetric.contentSpacing) {
                        TaskPlanCard()
                        focusColumn
                    }
                }
            }
            .padding(MolipMetric.contentPadding)
        }
        .background(Color.warmBackground)
        .navigationTitle("오늘")
        .toolbar {
            ToolbarItem {
                Button("할 일 추가", systemImage: "plus") {
                    model.isAddingTask = true
                }
            }
        }
        .sheet(isPresented: $model.isAddingTask) {
            AddTaskView()
        }
    }

    private var focusColumn: some View {
        VStack(spacing: MolipMetric.contentSpacing) {
            CompactTimerCard()
            HStack(alignment: .top, spacing: MolipMetric.contentSpacing) {
                ProtectionSummary()
                DayProgressSummary()
            }
        }
        .frame(minWidth: 480, maxWidth: .infinity)
    }

    private var todayHeading: String {
        var style = Date.FormatStyle.dateTime
            .month(.wide)
            .day()
            .weekday(.wide)
        style.calendar = .autoupdatingCurrent
        style.locale = .autoupdatingCurrent
        let date = Date.now.formatted(style)
        return "\(date) · 오늘의 계획"
    }
    #endif
}

private struct PlanSummaryCard: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        HStack(spacing: 12) {
            Image(systemName: "calendar.day.timeline.left")
                .font(.headline)
                .frame(width: 34, height: 34)
                .background(Color.focusInk, in: .rect(cornerRadius: 10))
                .foregroundStyle(Color.molipYellow)

            VStack(alignment: .leading, spacing: 3) {
                Text("오늘의 계획")
                    .font(.caption.weight(.semibold))
                Text(model.planMessage)
                    .font(.headline)
            }
            Spacer(minLength: 0)
        }
        .padding(16)
        .background(Color.molipYellow, in: .rect(cornerRadius: 17))
        .foregroundStyle(Color.focusInk)
        .accessibilityElement(children: .combine)
    }
}

private struct TaskPlanCard: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            HStack(alignment: .firstTextBaseline) {
                VStack(alignment: .leading, spacing: 3) {
                    Text("TODAY")
                        .font(.caption2.weight(.bold))
                        .foregroundStyle(.secondary)
                    Text("오늘 할 일")
                        .font(.title3.weight(.semibold))
                }
                Spacer()
                Text("\(model.completedCount) / \(model.tasks.count) 완료")
                    .font(.caption)
                    .foregroundStyle(.secondary)
            }

            ProgressView(value: model.dayProgress)
                .tint(.actionTint)

            ForEach(model.tasks) { task in
                TaskRow(task: task)
                if task.id != model.tasks.last?.id {
                    Divider()
                }
            }

            Button("자연어로 할 일 추가", systemImage: "plus") {
                model.isAddingTask = true
            }
            .buttonStyle(.bordered)

            HStack(alignment: .top, spacing: 10) {
                Image(systemName: "arrow.right")
                Text("프로젝트 작업 뒤 10분 쉬고 구인공고를 확인하면 집중 흐름을 유지하기 좋아요.")
            }
            .font(.caption)
            .foregroundStyle(.secondary)
            .padding(14)
            .background(Color.secondary.opacity(0.06), in: .rect(cornerRadius: 13))
        }
        .padding(MolipMetric.contentPadding)
        .molipCard()
    }
}

private struct CompactTimerCard: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        ViewThatFits(in: .horizontal) {
            HStack(spacing: 26) {
                timerCopy
                Spacer(minLength: 8)
                TimerDial(
                    elapsed: model.elapsedSeconds,
                    progress: model.timerProgress,
                    targetMinutes: model.selectedTask?.plannedMinutes ?? 0,
                    diameter: 230
                )
            }

            VStack(spacing: 22) {
                TimerDial(
                    elapsed: model.elapsedSeconds,
                    progress: model.timerProgress,
                    targetMinutes: model.selectedTask?.plannedMinutes ?? 0,
                    diameter: 230
                )
                timerCopy
            }
        }
        .padding(26)
        .background(Color.focusInk, in: .rect(cornerRadius: MolipMetric.cornerRadius))
        .foregroundStyle(.white)
    }

    private var timerCopy: some View {
        VStack(alignment: .leading, spacing: 12) {
            Label(
                model.session.isRunning ? "FOCUS LIVE" : "FOCUS PAUSED",
                systemImage: model.session.isRunning ? "circle.fill" : "pause.circle.fill"
            )
            .font(.caption.weight(.bold))
            .foregroundStyle(Color.molipYellow)

            Text(model.selectedTask?.title ?? "집중할 일을 골라주세요")
                .font(.title2.weight(.bold))

            Text(
                model.session.isRunning
                    ? "방해 요소를 잠갔어요. 지금은 이 일 하나면 충분해요."
                    : "준비되면 다시 시작하세요. 흐름은 그대로 저장돼요."
            )
            .font(.callout)
            .foregroundStyle(.secondary)
            .fixedSize(horizontal: false, vertical: true)

            HStack {
                Button(model.session.isRunning ? "일시정지" : "계속하기") {
                    model.toggleTimer()
                }
                .buttonStyle(.borderedProminent)
                .tint(.actionTint)
                .foregroundStyle(Color.focusInk)

                Button("세션 종료") {
                    model.endSession()
                }
                .buttonStyle(.bordered)
                .tint(.white)
            }
        }
        .frame(maxWidth: 330, alignment: .leading)
    }
}

private struct ProtectionSummary: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            HStack {
                Label("방해 차단", systemImage: "shield.lefthalf.filled")
                    .font(.headline)
                Spacer()
                Text(model.blocker.statusText)
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(model.blocker.isProtectionActive ? Color.protectionGreen : Color.secondary)
            }

            Text("선택 항목 \(model.blocker.selectionCount)개")
                .font(.title2.weight(.semibold))

            Text("집중 세션과 함께 자동으로 켜지고, 일시정지하면 바로 해제돼요.")
                .font(.caption)
                .foregroundStyle(.secondary)

            Button("차단 목록 관리") {
                model.destination = .blocker
            }
            .buttonStyle(.bordered)
        }
        .padding(20)
        .frame(maxWidth: .infinity, minHeight: 188, alignment: .topLeading)
        .molipCard()
    }
}

private struct DayProgressSummary: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        VStack(alignment: .leading, spacing: 13) {
            Label("오늘의 진척", systemImage: "chart.bar.xaxis")
                .font(.headline)

            Text("\(model.completedCount) / \(model.tasks.count)")
                .font(.largeTitle.weight(.semibold))

            Text("완료 · 전체 계획 \(AppModel.minutesLabel(model.totalMinutes))")
                .font(.caption)
                .foregroundStyle(.secondary)

            ProgressView(value: model.dayProgress)
                .tint(.molipYellow)

            Text("집중 \(AppModel.clockLabel(model.todayTrackedSeconds))")
                .font(.caption.weight(.semibold))
                .foregroundStyle(.secondary)
        }
        .padding(20)
        .frame(maxWidth: .infinity, minHeight: 188, alignment: .topLeading)
        .molipCard()
    }
}
