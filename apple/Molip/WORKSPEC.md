# Molip Apple implementation WorkSpec

## Goal

Deliver a buildable SwiftUI application that preserves the current Molip focus-cockpit experience on iPhone, iPad, and Mac. The observable product must support persistent tasks, a real elapsed-time focus session, local planning, and platform-appropriate distraction blocking.

## Non-goals

- Replacing the existing web reference implementation.
- Shipping or notarizing an App Store build in this change.
- Connecting GPT, PostgreSQL, or a production sync backend.
- Implementing a privileged macOS website content filter.

## Allowed scope

- New files under `apple/Molip`.
- Read-only inspection of the existing web UI and installed Apple SDKs.
- Local simulator and unsigned macOS builds and deterministic unit tests.

## Forbidden shortcuts

- No private Screen Time APIs, undocumented entitlements, or shell-based host-file edits.
- No force-terminating applications during tests or build verification.
- No embedded credentials, API keys, account data, or production endpoints.
- No disabling signing, sandbox, or tests in project defaults merely to hide a failure. Unsigned build flags are allowed only in local verification commands.

## Security invariants

- Blocking starts only after an explicit user action and affects only explicitly selected targets.
- iOS uses Apple Family Controls and Managed Settings public APIs.
- macOS never targets Molip itself and stores only bundle identifiers, names, and user-selected app URLs.
- The macOS blocker is a signed direct-distribution feature: App Sandbox remains off by design so a normal quit request can reach explicitly selected third-party apps. It uses no privileged helper, signal, AppleScript, or force termination.
- All product data remains device-local in this version.

## Maintainability invariants

- Shared domain model and timer behavior across iOS and macOS.
- Platform-specific blocking behind one `BlockerController` API.
- SwiftUI system navigation, controls, semantic colors, Dynamic Type, and SF Symbols.
- No external package dependency for the first native build.

## Approval triggers

Distribution signing, Family Controls capability approval, notarization, privileged helpers, production backend changes, and destructive filesystem or Git operations require separate approval.

## Verification

- Parse the Xcode project and list schemes.
- Build the iOS Simulator target without signing.
- Build the macOS target without signing.
- Run deterministic macOS-hosted unit tests for the parser and timer.
- Source-level behavioral review for explicit blocker activation and platform guards.

## Budget and retries

Use the installed Xcode toolchain and system frameworks only. Fix the smallest compile or test root cause, with at most two retries per distinct failure before reassessing the approach.

## Rollback

The native implementation is isolated under `apple/Molip`; the existing web application remains the visual reference and working fallback.

## Done criteria

Both application targets build, all unit tests pass, no test launches or terminates another app, and remaining signing or entitlement requirements are reported explicitly.
