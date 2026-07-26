import SwiftUI

@main
struct MolipApp: App {
    @State private var model = AppModel()
    @Environment(\.scenePhase) private var scenePhase

    var body: some Scene {
        WindowGroup {
            RootView()
                .environment(model)
                .tint(.actionTint)
                .task {
                    model.activate()
                }
                .onChange(of: scenePhase) { _, newPhase in
                    if newPhase == .active {
                        model.activate()
                    } else {
                        model.persist()
                    }
                }
        }
        #if os(macOS)
        .defaultSize(width: 1_280, height: 820)
        .commands {
            CommandGroup(replacing: .newItem) { }
        }
        #endif
    }
}
