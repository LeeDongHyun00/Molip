import SwiftUI

#if os(iOS)
import FamilyControls
#elseif os(macOS)
import AppKit
#endif

struct BlockerView: View {
    @Environment(AppModel.self) private var model
    #if os(iOS)
    @State private var isPickerPresented = false
    #endif

    var body: some View {
        @Bindable var blocker = model.blocker

        NavigationStack {
            Form {
                Section("보호 상태") {
                    LabeledContent("현재 상태") {
                        Label(
                            blocker.statusText,
                            systemImage: blocker.isProtectionActive ? "checkmark.shield.fill" : "shield"
                        )
                        .foregroundStyle(blocker.isProtectionActive ? Color.protectionGreen : Color.secondary)
                    }

                    LabeledContent("선택 항목", value: "\(blocker.selectionCount)개")
                }

                #if os(iOS)
                Section {
                    if blocker.isAuthorized {
                        Label("Screen Time 권한이 연결됐어요", systemImage: "checkmark.circle.fill")
                            .foregroundStyle(Color.protectionGreen)
                    } else {
                        Button("Screen Time 권한 연결", systemImage: "lock.open") {
                            Task {
                                await blocker.requestAuthorization()
                            }
                        }
                    }

                    Button("차단할 앱·카테고리·웹사이트 선택", systemImage: "slider.horizontal.3") {
                        isPickerPresented = true
                    }
                    .disabled(!blocker.isAuthorized)
                } header: {
                    Text("Screen Time")
                } footer: {
                    Text("Apple Family Controls가 선택 대상을 익명 토큰으로 관리하며, 집중 중에만 시스템 차단을 적용합니다.")
                }
                #else
                Section {
                    if blocker.selectedApps.isEmpty {
                        ContentUnavailableView(
                            "선택한 앱이 없어요",
                            systemImage: "app.dashed",
                            description: Text("집중 중 열지 않을 앱을 직접 선택하세요.")
                        )
                    } else {
                        ForEach(blocker.selectedApps) { app in
                            HStack {
                                Image(nsImage: NSWorkspace.shared.icon(forFile: app.applicationURL.path))
                                    .resizable()
                                    .frame(width: 28, height: 28)
                                VStack(alignment: .leading) {
                                    Text(app.displayName)
                                    Text(app.bundleIdentifier)
                                        .font(.caption)
                                        .foregroundStyle(.secondary)
                                }
                                Spacer()
                                Button("삭제", systemImage: "trash", role: .destructive) {
                                    blocker.removeApplication(app)
                                    blocker.setProtection(active: model.session.isRunning)
                                }
                                .labelStyle(.iconOnly)
                                .buttonStyle(.borderless)
                            }
                        }
                    }

                    Button("Mac 앱 선택", systemImage: "plus") {
                        blocker.chooseApplications()
                        blocker.setProtection(active: model.session.isRunning)
                    }
                } header: {
                    Text("차단할 Mac 앱")
                } footer: {
                    Text("직접 선택한 번들 ID만 감시합니다. 집중 중 실행되면 정상 종료를 요청하며 강제 종료는 사용하지 않습니다.")
                }
                #endif

                if let error = blocker.authorizationError {
                    Section("확인 필요") {
                        Label(error, systemImage: "exclamationmark.triangle.fill")
                            .foregroundStyle(.orange)
                    }
                }

                Section("작동 방식") {
                    Label("집중 시작과 동시에 보호 시작", systemImage: "play.fill")
                    Label("일시정지 또는 종료 시 즉시 해제", systemImage: "pause.fill")
                    Label("선택 정보는 이 기기에만 저장", systemImage: "internaldrive")
                }
            }
            .navigationTitle("방해 차단")
            #if os(iOS)
            .familyActivityPicker(
                isPresented: $isPickerPresented,
                selection: $blocker.selection
            )
            .task {
                blocker.refreshAuthorizationStatus()
            }
            .onChange(of: isPickerPresented) { _, isPresented in
                guard !isPresented else { return }
                blocker.persistSelection()
                blocker.setProtection(active: model.session.isRunning)
            }
            #endif
        }
    }
}
