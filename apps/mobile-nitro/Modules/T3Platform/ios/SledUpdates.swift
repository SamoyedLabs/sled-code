internal import CryptoKit
public import Foundation
internal import UIKit

/// JavaScript updates between native builds. Release builds carry the hash of everything compiled
/// into them (`SledUpdateRuntime`); `scripts/sled/nitro-mobile-release.py` publishes newer bytecode
/// under the same hash. A downloaded update runs from the next launch on. One that keeps ending the
/// app is dropped for good, and the bytecode in the app runs instead.
@MainActor
public enum SledUpdates {
  private struct Manifest: Codable {
    let runtime: String
    let createdAt: Int
    let bundle: String
    let sha256: String
  }

  private struct State: Codable {
    var current: Manifest?
    /// Starts since the update last ran for `settleSeconds` or was left by the user.
    var unsettledLaunches = 0
    var rejected: [String] = []
  }

  private static let settleSeconds = 10.0
  private static let maximumUnsettledLaunches = 2
  private static let checkIntervalSeconds = 600.0
  nonisolated private static let maximumBundleBytes = 128 * 1024 * 1024

  private static var lastCheck: Date?
  private static var observers: [any NSObjectProtocol] = []

  private static func info(_ key: String) -> String? {
    (Bundle.main.object(forInfoDictionaryKey: key) as? String).flatMap { $0.isEmpty ? nil : $0 }
  }
  private static let runtime = info("SledUpdateRuntime")
  private static let feed = info("SledUpdateURL").flatMap(URL.init(string:))
  private static let embeddedCreatedAt = info("SledUpdateCreatedAt").flatMap(Int.init) ?? 0

  nonisolated private static let directory = FileManager.default
    .urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
    .appendingPathComponent("sled-updates", isDirectory: true)

  nonisolated private static func bundleFile(_ sha256: String) -> URL {
    directory.appendingPathComponent("\(sha256).hbc")
  }

  private static func load() -> State {
    guard let data = try? Data(contentsOf: directory.appendingPathComponent("state.json")),
      let state = try? JSONDecoder().decode(State.self, from: data)
    else { return State() }
    return state
  }

  private static func save(_ state: State) throws {
    try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
    try JSONEncoder().encode(state)
      .write(to: directory.appendingPathComponent("state.json"), options: .atomic)
  }

  /// The update to start with, or nil for the app's own bytecode.
  public static func bundleForLaunch() -> URL? {
    guard let runtime else { return nil }
    var state = load()
    guard let current = state.current else { return nil }
    let file = bundleFile(current.sha256)
    // A native build installed since replaces updates made for or before it.
    guard current.runtime == runtime, current.createdAt > embeddedCreatedAt,
      FileManager.default.fileExists(atPath: file.path)
    else {
      state.current = nil
      try? save(state)
      try? FileManager.default.removeItem(at: file)
      return nil
    }
    guard state.unsettledLaunches < maximumUnsettledLaunches else {
      reject()
      return nil
    }
    state.unsettledLaunches += 1
    // Without the count on disk, an update that crashes at start would be tried forever.
    do { try save(state) } catch { return nil }
    return file
  }

  public static func reject() {
    var state = load()
    guard let current = state.current else { return }
    state.rejected = Array((state.rejected + [current.sha256]).suffix(20))
    state.current = nil
    state.unsettledLaunches = 0
    try? save(state)
    try? FileManager.default.removeItem(at: bundleFile(current.sha256))
  }

  /// For a failure the app shows on screen instead of crashing.
  static func dropFailedUpdate() -> Bool {
    let state = load()
    guard state.current != nil, state.unsettledLaunches > 0 else { return false }
    reject()
    return true
  }

  private static func settle() {
    var state = load()
    guard state.unsettledLaunches > 0 else { return }
    state.unsettledLaunches = 0
    try? save(state)
  }

  /// Settles the running update and looks for newer ones while the app is in use.
  public static func start() {
    guard runtime != nil, feed != nil, observers.isEmpty else { return }
    let center = NotificationCenter.default
    observers = [
      center.addObserver(
        forName: UIApplication.didEnterBackgroundNotification, object: nil, queue: .main
      ) { _ in MainActor.assumeIsolated { settle() } },
      center.addObserver(
        forName: UIApplication.willEnterForegroundNotification, object: nil, queue: .main
      ) { _ in MainActor.assumeIsolated { check() } },
    ]
    DispatchQueue.main.asyncAfter(deadline: .now() + settleSeconds) {
      MainActor.assumeIsolated {
        settle()
        check()
      }
    }
  }

  private static func check() {
    if let lastCheck, Date().timeIntervalSince(lastCheck) < checkIntervalSeconds { return }
    lastCheck = Date()
    Task { try? await download() }
  }

  private static func download() async throws {
    guard let runtime, let feed else { return }
    let session = URLSession(configuration: .ephemeral)
    defer { session.finishTasksAndInvalidate() }
    let (data, response) = try await session.data(from: feed.appendingPathComponent("update.json"))
    guard (response as? HTTPURLResponse)?.statusCode == 200 else { return }
    let manifest = try JSONDecoder().decode(Manifest.self, from: data)
    let known = load()
    guard manifest.runtime == runtime, manifest.createdAt > embeddedCreatedAt,
      manifest.createdAt > known.current?.createdAt ?? 0,
      !known.rejected.contains(manifest.sha256),
      manifest.sha256.count == 64, manifest.sha256.allSatisfy(\.isHexDigit)
    else { return }
    let (packed, bundleResponse) = try await session.download(
      from: feed.appendingPathComponent(manifest.bundle))
    defer { try? FileManager.default.removeItem(at: packed) }
    guard (bundleResponse as? HTTPURLResponse)?.statusCode == 200 else { return }
    try await install(packed, sha256: manifest.sha256)
    var state = load()
    let previous = state.current?.sha256
    state.current = manifest
    state.unsettledLaunches = 0
    try save(state)
    // The running bytecode stays mapped after its file is gone.
    if let previous, previous != manifest.sha256 {
      try? FileManager.default.removeItem(at: bundleFile(previous))
    }
  }

  /// Unpacks and checks off the main thread, then moves the file into place whole.
  @concurrent
  nonisolated private static func install(_ packed: URL, sha256: String) async throws {
    let size = try packed.resourceValues(forKeys: [.fileSizeKey]).fileSize ?? .max
    guard size <= maximumBundleBytes else { throw CocoaError(.fileReadTooLarge) }
    let bytecode = try (Data(contentsOf: packed) as NSData).decompressed(using: .zlib) as Data
    let digest = SHA256.hash(data: bytecode).map { String(format: "%02x", $0) }.joined()
    guard digest == sha256 else { throw CocoaError(.fileReadCorruptFile) }
    try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
    try bytecode.write(to: bundleFile(sha256), options: .atomic)
  }
}
