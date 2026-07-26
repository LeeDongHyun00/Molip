import SwiftUI

extension Color {
    static let actionTint = Color("AccentColor")
    static let molipYellow = Color("MolipYellow")
    static let focusInk = Color("FocusInk")
    static let warmBackground = Color("WarmBackground")
    static let protectionGreen = Color("ProtectionGreen")
}

enum MolipMetric {
    static let cornerRadius: CGFloat = 22
    static let compactCornerRadius: CGFloat = 14
    static let contentSpacing: CGFloat = 20
    static let contentPadding: CGFloat = 24
}

struct MolipCardModifier: ViewModifier {
    func body(content: Content) -> some View {
        content
            .background(Color.secondary.opacity(0.055), in: .rect(cornerRadius: MolipMetric.cornerRadius))
            .overlay {
                RoundedRectangle(cornerRadius: MolipMetric.cornerRadius)
                    .stroke(Color.secondary.opacity(0.12), lineWidth: 1)
            }
    }
}

extension View {
    func molipCard() -> some View {
        modifier(MolipCardModifier())
    }
}
