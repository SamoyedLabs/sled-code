internal import AuthenticationServices
internal import CryptoKit
internal import Foundation
internal import NitroModules
internal import Security
internal import UIKit

final class HybridSledKit: HybridSledKitSpec {
  // MARK: Files

  func documentDirectory() throws -> String { try SledFiles.directory(.documentDirectory) }

  func cacheDirectory() throws -> String { try SledFiles.directory(.cachesDirectory) }

  func fileInfo(path: String) throws -> SledFileInfo { SledFiles.info(path) }

  func listDirectory(path: String) throws -> [String] { try SledFiles.list(path) }

  func createDirectory(path: String) throws { try SledFiles.createDirectory(path) }

  func deleteFile(path: String) throws { try SledFiles.delete(path) }

  func copyFile(from: String, to: String) throws -> any Promise<Void> {
    return .parallel(SledFiles.queue) { try SledFiles.copy(from, to: to) }
  }

  func moveFile(from: String, to: String) throws -> any Promise<Void> {
    return .parallel(SledFiles.queue) { try SledFiles.move(from, to: to) }
  }

  func readFile(path: String) throws -> any Promise<ArrayBuffer> {
    return .parallel(SledFiles.queue) { try ArrayBuffer.copy(data: SledFiles.read(path)) }
  }

  func readFileRange(path: String, offset: Double, length: Double) throws
    -> any Promise<ArrayBuffer>
  {
    return .parallel(SledFiles.queue) {
      try ArrayBuffer.copy(data: SledFiles.read(path, offset: offset, length: length))
    }
  }

  func readTextFileSync(path: String) throws -> String? { try SledFiles.readText(path) }

  func writeFile(path: String, data: ArrayBuffer) throws -> any Promise<Void> {
    let bytes = data.toData(copyIfNeeded: true)
    return .parallel(SledFiles.queue) { try SledFiles.write(bytes, to: path) }
  }

  func writeTextFileSync(path: String, text: String) throws {
    try SledFiles.write(Data(text.utf8), to: path)
  }

  func appendFile(path: String, data: ArrayBuffer) throws -> any Promise<Void> {
    let bytes = data.toData(copyIfNeeded: true)
    return .parallel(SledFiles.queue) { try SledFiles.append(bytes, to: path) }
  }

  // MARK: Transfers

  func uploadFile(
    id: String, method: String, url: String, path: String, headers: [String: String],
    onProgress: any Callback<(Double, Double), Void>
  ) throws -> any Promise<String> {
    let promise = Promise_swift__String.pending()
    SledTransfers.shared.upload(
      id: id, method: method, url: url, path: path, headers: headers,
      onProgress: { onProgress.callAndForget($0, $1) }
    ) { result in
      do {
        let response = try result.get()
        promise.resolve(
          result: try SledFiles.json(["status": response.status, "body": response.body]))
      } catch {
        promise.reject(error: error)
      }
    }
    return promise
  }

  func downloadFile(
    id: String, url: String, path: String, headers: [String: String],
    onProgress: any Callback<(Double, Double), Void>
  ) throws -> any Promise<Void> {
    let promise = Promise_void.pending()
    SledTransfers.shared.download(
      id: id, url: url, path: path, headers: headers,
      onProgress: { onProgress.callAndForget($0, $1) }
    ) { result in
      switch result {
      case .success: promise.resolve()
      case .failure(let error): promise.reject(error: error)
      }
    }
    return promise
  }

  func cancelTransfer(id: String) throws { SledTransfers.shared.cancel(id) }

  // MARK: Encryption

  func sealAes(key: ArrayBuffer, clear: ArrayBuffer, additionalData: ArrayBuffer) throws
    -> ArrayBuffer
  {
    let sealed = try AES.GCM.seal(
      clear.toData(copyIfNeeded: false), using: Self.aesKey(key),
      authenticating: additionalData.toData(copyIfNeeded: false))
    guard let combined = sealed.combined else { throw RuntimeError("Encryption failed") }
    return try ArrayBuffer.copy(data: combined)
  }

  func openAes(key: ArrayBuffer, sealed: ArrayBuffer, additionalData: ArrayBuffer) throws
    -> ArrayBuffer
  {
    let key = try Self.aesKey(key)
    do {
      let box = try AES.GCM.SealedBox(combined: sealed.toData(copyIfNeeded: false))
      let clear = try AES.GCM.open(
        box, using: key, authenticating: additionalData.toData(copyIfNeeded: false))
      return try ArrayBuffer.copy(data: clear)
    } catch {
      throw RuntimeError("The encrypted data could not be opened")
    }
  }

  private static func aesKey(_ key: ArrayBuffer) throws -> SymmetricKey {
    guard key.size == 32 else { throw RuntimeError("An AES-256 key has 32 bytes") }
    return SymmetricKey(data: key.toData(copyIfNeeded: false))
  }

  // MARK: Keychain

  func getKeychainItem(service: String, key: String) throws -> String? {
    var query = Self.keychainQuery(service, key)
    query[kSecReturnData as String] = true
    query[kSecMatchLimit as String] = kSecMatchLimitOne
    var result: AnyObject?
    let status = SecItemCopyMatching(query as CFDictionary, &result)
    if status == errSecItemNotFound { return nil }
    guard status == errSecSuccess, let data = result as? Data,
      let value = String(data: data, encoding: .utf8)
    else { throw RuntimeError("Keychain read failed with status \(status)") }
    return value
  }

  func setKeychainItem(service: String, key: String, value: String, accessible: String) throws {
    let access: CFString
    switch accessible {
    case "whenUnlocked": access = kSecAttrAccessibleWhenUnlockedThisDeviceOnly
    case "afterFirstUnlock": access = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
    default: throw RuntimeError("Unknown keychain access \(accessible)")
    }
    let query = Self.keychainQuery(service, key)
    let attributes: [String: Any] = [
      kSecValueData as String: Data(value.utf8), kSecAttrAccessible as String: access,
    ]
    var status = SecItemUpdate(query as CFDictionary, attributes as CFDictionary)
    if status == errSecItemNotFound {
      status = SecItemAdd(query.merging(attributes) { $1 } as CFDictionary, nil)
    }
    guard status == errSecSuccess else {
      throw RuntimeError("Keychain write failed with status \(status)")
    }
  }

  func removeKeychainItem(service: String, key: String) throws {
    let status = SecItemDelete(Self.keychainQuery(service, key) as CFDictionary)
    guard status == errSecSuccess || status == errSecItemNotFound else {
      throw RuntimeError("Keychain delete failed with status \(status)")
    }
  }

  /// Items exactly as `expo-secure-store` files them, so what `apps/mobile` saved stays readable.
  private static func keychainQuery(_ service: String, _ key: String) -> [String: Any] {
    [
      kSecClass as String: kSecClassGenericPassword,
      kSecAttrService as String: "\(service):no-auth",
      kSecAttrGeneric as String: Data(key.utf8),
      kSecAttrAccount as String: Data(key.utf8),
    ]
  }

  // MARK: Device

  func haptic(style: String) throws {
    let impacts: [String: UIImpactFeedbackGenerator.FeedbackStyle] = [
      "light": .light, "medium": .medium, "heavy": .heavy, "soft": .soft, "rigid": .rigid,
    ]
    let notifications: [String: UINotificationFeedbackGenerator.FeedbackType] = [
      "success": .success, "warning": .warning, "error": .error,
    ]
    DispatchQueue.main.async {
      if let impact = impacts[style] {
        UIImpactFeedbackGenerator(style: impact).impactOccurred()
      } else if let notification = notifications[style] {
        UINotificationFeedbackGenerator().notificationOccurred(notification)
      } else if style == "selection" {
        UISelectionFeedbackGenerator().selectionChanged()
      }
    }
  }

  func resizeImage(from: String, to: String, maxEdge: Double, quality: Double) throws
    -> any Promise<String>
  {
    return .parallel(.global(qos: .userInitiated)) {
      try SledFiles.resizeImage(from, to: to, maxEdge: maxEdge, quality: quality)
    }
  }

  func readQrCodes(path: String) throws -> any Promise<[String]> {
    return .parallel(.global(qos: .userInitiated)) { try SledFiles.readQrCodes(path) }
  }

  func shareFiles(paths: [String]) throws -> any Promise<Bool> {
    return .async { @MainActor in
      guard !paths.isEmpty, let presenter = topViewController() else { return false }
      return await withCheckedContinuation { continuation in
        let share = UIActivityViewController(
          activityItems: paths.map { URL(fileURLWithPath: $0) }, applicationActivities: nil)
        // iPad and the iPhone Duo's wide layout present it as a popover.
        share.popoverPresentationController?.sourceView = presenter.view
        share.popoverPresentationController?.sourceRect = CGRect(
          x: presenter.view.bounds.midX, y: presenter.view.bounds.midY, width: 0, height: 0)
        share.popoverPresentationController?.permittedArrowDirections = []
        share.completionWithItemsHandler = { [weak share] _, completed, _, _ in
          // The sheet can stay open after an activity is cancelled, and then reports again.
          share?.completionWithItemsHandler = nil
          continuation.resume(returning: completed)
        }
        presenter.present(share, animated: true)
      }
    }
  }

  func openAuthSession(url: String, callbackScheme: String) throws -> any Promise<String?> {
    return .async { @MainActor in
      guard let target = URL(string: url) else { throw RuntimeError("Invalid sign-in URL") }
      return try await AuthSession.shared.open(target, callbackScheme: callbackScheme)
    }
  }

  // MARK: App lock

  func configureAppLock(enabled: Bool, watchPhoneLock: Bool) throws {
    AppLockMonitor.shared.configure(enabled: enabled, watchPhoneLock: watchPhoneLock)
  }

  func takeAppLockAway() throws -> SledAwayState { AppLockMonitor.shared.takeAway() }

  func derivePin(pin: String, saltHex: String, iterations: Double) throws -> any Promise<String> {
    return .parallel(.global(qos: .userInitiated)) {
      try AppLock.derivePin(pin, saltHex: saltHex, iterations: iterations)
    }
  }

  func deviceUnlockKind() throws -> String? { AppLock.deviceUnlockKind() }

  func authenticate(reason: String) throws -> any Promise<Bool> {
    return .async { await AppLock.authenticate(reason: reason) }
  }
}

@MainActor
private func topViewController() -> UIViewController? {
  var top = keyWindow()?.rootViewController
  while let presented = top?.presentedViewController { top = presented }
  return top
}

@MainActor
private func keyWindow() -> UIWindow? {
  UIApplication.shared.connectedScenes.compactMap { ($0 as? UIWindowScene)?.keyWindow }.first
}

/// The running web sign-in. ASWebAuthenticationSession stops when nothing holds it.
@MainActor
private final class AuthSession: NSObject, ASWebAuthenticationPresentationContextProviding {
  static let shared = AuthSession()
  private var current: ASWebAuthenticationSession?

  func open(_ url: URL, callbackScheme: String) async throws -> String? {
    current?.cancel()
    return try await withCheckedThrowingContinuation { continuation in
      // A session that fails to start may or may not call its handler.
      var isFinished = false
      func finish(_ result: Result<String?, any Error>) {
        guard !isFinished else { return }
        isFinished = true
        continuation.resume(with: result)
      }
      var session: ASWebAuthenticationSession?
      let started = ASWebAuthenticationSession(url: url, callbackURLScheme: callbackScheme) {
        callback, error in
        DispatchQueue.main.async {
          if self.current === session { self.current = nil }
          session = nil
          if let callback { return finish(.success(callback.absoluteString)) }
          if (error as? ASWebAuthenticationSessionError)?.code == .canceledLogin {
            return finish(.success(nil))
          }
          finish(.failure(RuntimeError(error?.localizedDescription ?? "The sign-in failed")))
        }
      }
      session = started
      started.presentationContextProvider = self
      current = started
      if !started.start() { finish(.failure(RuntimeError("The sign-in page could not open"))) }
    }
  }

  func presentationAnchor(for session: ASWebAuthenticationSession) -> ASPresentationAnchor {
    keyWindow() ?? ASPresentationAnchor()
  }
}
