# Molip for iPhone and Mac

Molip is the native SwiftUI implementation of the existing focus-cockpit design. One shared model powers the iOS and macOS applications, while navigation and distraction blocking use platform-native behavior.

## What works

- Korean natural-language task and duration parsing.
- Persistent local tasks and focus-session state.
- Durable session history with today/weekly reports and streaks.
- Wall-clock-based timer that remains accurate after backgrounding.
- iPhone/iPad tab navigation and Mac sidebar navigation.
- iOS Family Controls selection, Managed Settings shields, and a Device Activity monitor extension that releases shields after the focus deadline.
- macOS user-selected application launch monitoring with normal termination requests.
- Responsive Dynamic Type layouts, high-contrast actions, semantic system surfaces, SF Symbols, and complete iOS/macOS app icons.

## Open in Xcode

Open `Molip.xcodeproj`, then choose either the **Molip iOS** or **Molip macOS** scheme.

The iOS target contains the Family Controls entitlement. Running on a physical device requires a development team with the Family Controls capability. App Store distribution requires Apple approval for the Family Controls distribution entitlement.

Automatic shield release uses an embedded Device Activity monitor. Device Activity callbacks are system-scheduled rather than hard real-time and can be delivered when the device is next used after the deadline; reopening Molip also reconciles elapsed time and clears expired protection immediately.

The macOS target deliberately uses normal `NSRunningApplication.terminate()` requests only. It does not force-quit apps, edit `/etc/hosts`, use private Screen Time APIs, or install a privileged network filter.

The current macOS target is intended for signed direct distribution and keeps App Sandbox disabled because a sandboxed app cannot reliably request normal termination of arbitrary, explicitly selected third-party apps. This is a deliberate product tradeoff for the blocker, not a build workaround. The app observes only launch events, matches exact user-selected bundle identifiers, excludes itself, and never escalates to force termination. A future Mac App Store build must use a separate sandbox-compatible architecture and may need to omit this best-effort blocker.

## Deferred integrations

GPT planning, account sync, PostgreSQL, and a production backend remain behind the existing local service boundaries and are not required for the first native build.
