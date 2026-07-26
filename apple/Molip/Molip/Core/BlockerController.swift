import Foundation
import Observation

#if os(iOS)
import DeviceActivity
import FamilyControls
import ManagedSettings

@Observable
@MainActor
final class BlockerController {
    var selection: FamilyActivitySelection
    private(set) var authorizationStatus: AuthorizationStatus
    private(set) var authorizationError: String?
    private(set) var isProtectionActive = false

    private let defaults = UserDefaults.standard
    private let selectionKey = "molip.family-activity-selection.v1"
    private let activityCenter = DeviceActivityCenter()
    private let calendar = Calendar.autoupdatingCurrent
    private let store = ManagedSettingsStore(
        named: .molipFocus
    )

    init() {
        authorizationStatus = AuthorizationCenter.shared.authorizationStatus
        if
            let data = defaults.data(forKey: selectionKey),
            let decoded = try? JSONDecoder().decode(FamilyActivitySelection.self, from: data)
        {
            selection = decoded
        } else {
            selection = FamilyActivitySelection()
        }
    }

    var isAuthorized: Bool {
        authorizationStatus == .approved
    }

    var selectionCount: Int {
        selection.applicationTokens.count
            + selection.categoryTokens.count
            + selection.webDomainTokens.count
    }

    var statusText: String {
        if isProtectionActive { return "보호 중" }
        if !isAuthorized { return "권한 필요" }
        return "대기 중"
    }

    func requestAuthorization() async {
        let center = AuthorizationCenter.shared
        if center.authorizationStatus == .approved {
            refreshAuthorizationStatus()
            return
        }

        do {
            try await center.requestAuthorization(for: .individual)
            authorizationError = nil
        } catch {
            authorizationError = error.localizedDescription
        }
        refreshAuthorizationStatus()
    }

    func refreshAuthorizationStatus() {
        authorizationStatus = AuthorizationCenter.shared.authorizationStatus
    }

    func setProtection(active: Bool) {
        setProtection(active: active, remainingDuration: nil)
    }

    func setProtection(active: Bool, remainingDuration: TimeInterval?) {
        guard active, isAuthorized, selectionCount > 0 else {
            deactivateProtection()
            return
        }

        if let remainingDuration {
            guard remainingDuration.isFinite, remainingDuration > 0 else {
                deactivateProtection()
                return
            }

            do {
                try ensureAutomaticRelease(after: remainingDuration)
            } catch {
                authorizationError = "자동 해제를 예약하지 못했어요. \(error.localizedDescription)"
                deactivateProtection()
                return
            }
        } else {
            guard activityCenter.schedule(for: .molipFocus)?.nextInterval != nil else {
                authorizationError = "집중 타이머를 먼저 시작해 주세요."
                deactivateProtection()
                return
            }
        }

        let applications = selection.applicationTokens
        store.shield.applications = applications.isEmpty ? nil : applications

        let categories = selection.categoryTokens
        store.shield.applicationCategories = categories.isEmpty ? nil : .specific(categories)
        store.shield.webDomainCategories = categories.isEmpty ? nil : .specific(categories)

        let webDomains = selection.webDomainTokens
        store.shield.webDomains = webDomains.isEmpty ? nil : webDomains
        authorizationError = nil
        isProtectionActive = true
    }

    func persistSelection() {
        guard let data = try? JSONEncoder().encode(selection) else { return }
        defaults.set(data, forKey: selectionKey)
    }

    private func ensureAutomaticRelease(after remainingDuration: TimeInterval) throws {
        let now = Date()
        let releaseDate = now.addingTimeInterval(remainingDuration)

        if
            let interval = activityCenter.schedule(for: .molipFocus)?.nextInterval,
            interval.end > now,
            abs(interval.end.timeIntervalSince(releaseDate)) < 2
        {
            return
        }

        activityCenter.stopMonitoring([.molipFocus])

        // DeviceActivity requires intervals of at least 15 minutes. For a
        // shorter remaining session, start the one-off interval in the past so
        // its end still matches the focus deadline.
        let monitoredDuration = max(remainingDuration, 15 * 60)
        let intervalStart = releaseDate.addingTimeInterval(-monitoredDuration)
        let schedule = DeviceActivitySchedule(
            intervalStart: dateComponents(for: intervalStart),
            intervalEnd: dateComponents(for: releaseDate),
            repeats: false
        )

        try activityCenter.startMonitoring(.molipFocus, during: schedule)
    }

    private func dateComponents(for date: Date) -> DateComponents {
        var components = calendar.dateComponents(
            [.year, .month, .day, .hour, .minute, .second],
            from: date
        )
        components.calendar = calendar
        components.timeZone = calendar.timeZone
        return components
    }

    private func deactivateProtection() {
        activityCenter.stopMonitoring([.molipFocus])
        clearShields()
        isProtectionActive = false
    }

    private func clearShields() {
        store.shield.applications = nil
        store.shield.applicationCategories = nil
        store.shield.webDomains = nil
        store.shield.webDomainCategories = nil
    }
}

#elseif os(macOS)
import AppKit
import UniformTypeIdentifiers

struct BlockedMacApp: Identifiable, Codable, Hashable {
    var bundleIdentifier: String
    var displayName: String
    var applicationURL: URL

    var id: String { bundleIdentifier }
}

@Observable
@MainActor
final class BlockerController {
    private(set) var selectedApps: [BlockedMacApp]
    private(set) var isProtectionActive = false
    private(set) var authorizationError: String?

    private let workspace = NSWorkspace.shared
    private let defaults = UserDefaults.standard
    private let selectionKey = "molip.blocked-mac-apps.v1"
    private var launchObserver: NSObjectProtocol?

    init() {
        if
            let data = defaults.data(forKey: selectionKey),
            let decoded = try? JSONDecoder().decode([BlockedMacApp].self, from: data)
        {
            selectedApps = decoded
        } else {
            selectedApps = []
        }
    }

    var isAuthorized: Bool { true }
    var selectionCount: Int { selectedApps.count }
    var statusText: String { isProtectionActive ? "보호 중" : "대기 중" }

    func chooseApplications() {
        let panel = NSOpenPanel()
        panel.title = "집중 중 차단할 앱 선택"
        panel.prompt = "차단 목록에 추가"
        panel.message = "직접 선택한 앱만 집중 세션 동안 종료 요청을 보냅니다."
        panel.allowedContentTypes = [.applicationBundle]
        panel.allowsMultipleSelection = true
        panel.canChooseDirectories = false
        panel.resolvesAliases = true

        guard panel.runModal() == .OK else { return }
        for url in panel.urls {
            addApplication(at: url)
        }
        persistSelection()
    }

    func removeApplication(_ app: BlockedMacApp) {
        selectedApps.removeAll { $0.bundleIdentifier == app.bundleIdentifier }
        persistSelection()
    }

    func setProtection(active: Bool) {
        isProtectionActive = active && !selectedApps.isEmpty
        if isProtectionActive {
            startObservingLaunches()
            terminateAlreadyRunningSelections()
        } else {
            stopObservingLaunches()
        }
    }

    func setProtection(active: Bool, remainingDuration _: TimeInterval?) {
        setProtection(active: active)
    }

    func persistSelection() {
        guard let data = try? JSONEncoder().encode(selectedApps) else { return }
        defaults.set(data, forKey: selectionKey)
    }

    private func addApplication(at url: URL) {
        guard
            let bundle = Bundle(url: url),
            let identifier = bundle.bundleIdentifier,
            identifier != Bundle.main.bundleIdentifier
        else {
            authorizationError = "선택한 앱의 식별자를 확인할 수 없어요."
            return
        }

        let name = bundle.object(forInfoDictionaryKey: "CFBundleDisplayName") as? String
            ?? bundle.object(forInfoDictionaryKey: "CFBundleName") as? String
            ?? url.deletingPathExtension().lastPathComponent
        let app = BlockedMacApp(
            bundleIdentifier: identifier,
            displayName: name,
            applicationURL: url
        )

        selectedApps.removeAll { $0.bundleIdentifier == identifier }
        selectedApps.append(app)
        selectedApps.sort { $0.displayName.localizedCaseInsensitiveCompare($1.displayName) == .orderedAscending }
        authorizationError = nil
    }

    private func startObservingLaunches() {
        guard launchObserver == nil else { return }
        launchObserver = workspace.notificationCenter.addObserver(
            forName: NSWorkspace.didLaunchApplicationNotification,
            object: nil,
            queue: .main
        ) { [weak self] notification in
            MainActor.assumeIsolated {
                self?.handleLaunch(notification)
            }
        }
    }

    private func stopObservingLaunches() {
        guard let launchObserver else { return }
        workspace.notificationCenter.removeObserver(launchObserver)
        self.launchObserver = nil
    }

    private func handleLaunch(_ notification: Notification) {
        guard
            let application = notification.userInfo?[NSWorkspace.applicationUserInfoKey]
                as? NSRunningApplication
        else {
            return
        }
        requestTerminationIfSelected(application)
    }

    private func terminateAlreadyRunningSelections() {
        for application in workspace.runningApplications {
            requestTerminationIfSelected(application)
        }
    }

    private func requestTerminationIfSelected(_ application: NSRunningApplication) {
        guard
            let bundleIdentifier = application.bundleIdentifier,
            bundleIdentifier != Bundle.main.bundleIdentifier,
            selectedApps.contains(where: { $0.bundleIdentifier == bundleIdentifier })
        else {
            return
        }
        let requestWasSent = application.terminate()
        if !requestWasSent {
            authorizationError =
                "\(application.localizedName ?? bundleIdentifier) 앱에 정상 종료 요청을 보내지 못했어요."
        }
    }
}
#endif
