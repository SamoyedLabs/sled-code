internal import Foundation
internal import SQLite3

/// Carries over what `apps/mobile` kept in SQLite and Documents, once, when this app installs as its
/// update. Its keychain items need no import: both apps read the same ones. The old files stay, so
/// going back to that app loses nothing.
public enum T3ExpoUpgrade {
  /// Runs before JavaScript, whose first reads must already find the imported files.
  public static func run() {
    guard
      let documents = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask).first
    else { return }
    let databases = documents.appendingPathComponent("SQLite", isDirectory: true)
    importPreferences(from: databases.appendingPathComponent("t3code-client.db"))
    importKeyValueStore(
      from: databases.appendingPathComponent("ExpoSQLiteStorage"),
      to: documents.appendingPathComponent("kv-store", isDirectory: true))
    importDrafts(from: documents)
  }

  /// Unsent text, in the shape `src/state/expoDrafts.ts` converts.
  private static func importDrafts(from documents: URL) {
    guard let own = try? HybridT3Platform.cacheURL("composer-drafts.json"),
      let copy = try? HybridT3Platform.cacheURL("expo-drafts.json"),
      !FileManager.default.fileExists(atPath: own.path),
      !FileManager.default.fileExists(atPath: copy.path)
    else { return }
    let drafts = try? String(
      contentsOf: documents.appendingPathComponent("composer-drafts/drafts.json"), encoding: .utf8)
    let outbox = try? FileManager.default.contentsOfDirectory(
      at: documents.appendingPathComponent("thread-outbox"), includingPropertiesForKeys: nil)
    let queued = (outbox ?? []).filter { $0.pathExtension == "json" }
      .compactMap { try? String(contentsOf: $0, encoding: .utf8) }
    guard drafts != nil || !queued.isEmpty else { return }
    var saved: [String: Any] = ["queued": queued]
    saved["drafts"] = drafts
    guard let data = try? JSONSerialization.data(withJSONObject: saved) else { return }
    write(data, to: copy)
  }

  private static func write(_ data: Data, to file: URL) {
    try? FileManager.default.createDirectory(
      at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
    try? data.write(to: file, options: .atomic)
  }

  private static func importPreferences(from database: URL) {
    guard let file = try? HybridT3Platform.cacheURL("preferences.json"), needed(database, file)
    else { return }
    let rows = readRows(database, "SELECT 'preferences', payload FROM client_preferences LIMIT 1")
    guard let payload = rows?.first?.value else { return }
    write(Data(payload.utf8), to: file)
  }

  private static func importKeyValueStore(from database: URL, to directory: URL) {
    guard needed(database, directory),
      let rows = readRows(database, "SELECT key, value FROM storage WHERE value IS NOT NULL")
    else { return }
    // Moved into place whole, so an interrupted import runs again.
    let partial = directory.appendingPathExtension("importing")
    try? FileManager.default.removeItem(at: partial)
    do {
      try FileManager.default.createDirectory(at: partial, withIntermediateDirectories: true)
      for row in rows {
        guard let name = row.key.addingPercentEncoding(withAllowedCharacters: uriComponent) else {
          continue
        }
        try Data(row.value.utf8).write(to: partial.appendingPathComponent(name))
      }
      try FileManager.default.moveItem(at: partial, to: directory)
    } catch {
      try? FileManager.default.removeItem(at: partial)
    }
  }

  /// What JavaScript's `encodeURIComponent` leaves alone; the kv-store names its files with it.
  private static let uriComponent = CharacterSet(
    charactersIn: "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_.!~*'()")

  private static func needed(_ database: URL, _ target: URL) -> Bool {
    FileManager.default.fileExists(atPath: database.path)
      && !FileManager.default.fileExists(atPath: target.path)
  }

  private static func readRows(_ database: URL, _ sql: String) -> [(key: String, value: String)]? {
    var connection: OpaquePointer?
    defer { sqlite3_close(connection) }
    // Read-write, so SQLite can recover a write-ahead log the old app left behind.
    guard sqlite3_open_v2(database.path, &connection, SQLITE_OPEN_READWRITE, nil) == SQLITE_OK
    else { return nil }
    var statement: OpaquePointer?
    defer { sqlite3_finalize(statement) }
    guard sqlite3_prepare_v2(connection, sql, -1, &statement, nil) == SQLITE_OK else { return nil }
    var rows: [(key: String, value: String)] = []
    while true {
      switch sqlite3_step(statement) {
      case SQLITE_ROW:
        guard let key = sqlite3_column_text(statement, 0),
          let value = sqlite3_column_text(statement, 1)
        else { continue }
        rows.append((String(cString: key), String(cString: value)))
      case SQLITE_DONE: return rows
      default: return nil
      }
    }
  }
}
