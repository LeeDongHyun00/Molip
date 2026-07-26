import SwiftUI

struct AddTaskView: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    @State private var draft = ""

    private var parsed: ParsedTask? {
        TaskParser.parse(draft)
    }

    var body: some View {
        NavigationStack {
            Form {
                Section("할 일") {
                    TextField("예: 프로젝트 2시간", text: $draft)
                        #if os(iOS)
                        .textInputAutocapitalization(.never)
                        #endif
                        .submitLabel(.done)
                        .onSubmit(save)
                }

                if let parsed {
                    Section("AI 예상") {
                        LabeledContent("제목", value: parsed.title)
                        LabeledContent("예상 시간", value: AppModel.minutesLabel(parsed.plannedMinutes))
                    }
                }
            }
            .navigationTitle("새 할 일")
            #if os(iOS)
            .navigationBarTitleDisplayMode(.inline)
            #endif
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("취소", systemImage: "xmark") {
                        dismiss()
                    }
                }

                ToolbarItem(placement: .confirmationAction) {
                    Button("추가", systemImage: "checkmark", action: save)
                        .buttonStyle(.borderedProminent)
                        .disabled(parsed == nil)
                }
            }
        }
        #if os(macOS)
        .frame(minWidth: 420, minHeight: 260)
        #endif
    }

    private func save() {
        guard parsed != nil else { return }
        model.addTask(from: draft)
        dismiss()
    }
}
