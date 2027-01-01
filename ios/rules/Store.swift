import Foundation

/// storage.local of the wallet: one file in the private folder of the app. It is never in a backup (iCloud or computer) and cannot be read
/// while the iPhone is locked. The recovery phrase and the keys are in it only inside the box that the wallet sealed with the password
/// (core/vault.js). Each write replaces the whole file or nothing. Used on one queue.
final class Store {
    let folder: URL, file: URL
    private var data: [String: String]?

    init(folder: URL) { self.folder = folder; file = folder.appendingPathComponent("wallet.json") }

    static func keepOutOfBackups(_ url: URL) throws {
        var u = url, v = URLResourceValues()
        v.isExcludedFromBackup = true
        try u.setResourceValues(v)
    }

    /// key -> the value as JSON text. A file that cannot be read is an error, never an empty wallet.
    func load() throws -> [String: String] {
        if let data { return data }
        var all: [String: String] = [:]
        do {
            guard let read = try JSONSerialization.jsonObject(with: Data(contentsOf: file)) as? [String: String] else { throw CocoaError(.fileReadCorruptFile) }
            all = read
        } catch let e as CocoaError where e.code == .fileReadNoSuchFile || e.code == .fileNoSuchFile { /* a new wallet */ }
        data = all
        return all
    }

    func write(_ set: [String: String], _ del: [String]) throws {
        var next = try load()
        for (k, v) in set { next[k] = v }
        for k in del { next[k] = nil }
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        try Store.keepOutOfBackups(folder)
        let bytes = try JSONSerialization.data(withJSONObject: next), new = folder.appendingPathComponent("wallet.json.new")
        try bytes.write(to: new, options: .completeFileProtection)
        try Store.keepOutOfBackups(new)
        let h = try FileHandle(forUpdating: new)
        try h.synchronize()
        guard try h.seekToEnd() == UInt64(bytes.count) else { throw CocoaError(.fileWriteUnknown) }
        try h.close()
        guard rename(new.path, file.path) == 0 else { throw CocoaError(.fileWriteUnknown) }
        data = next
    }
}
