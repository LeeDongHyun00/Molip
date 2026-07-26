import Foundation

protocol SnapshotPersisting {
    func load() -> AppSnapshot?
    func save(_ snapshot: AppSnapshot)
}

struct UserDefaultsPersistenceStore: SnapshotPersisting {
    private let key = "molip.apple.snapshot.v1"
    private let defaults: UserDefaults

    init(defaults: UserDefaults = .standard) {
        self.defaults = defaults
    }

    func load() -> AppSnapshot? {
        guard let data = defaults.data(forKey: key) else { return nil }
        return try? JSONDecoder().decode(AppSnapshot.self, from: data)
    }

    func save(_ snapshot: AppSnapshot) {
        guard let data = try? JSONEncoder().encode(snapshot) else { return }
        defaults.set(data, forKey: key)
    }
}
