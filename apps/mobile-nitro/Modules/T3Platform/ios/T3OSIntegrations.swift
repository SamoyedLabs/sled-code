#if canImport(ActivityKit)
public import ActivityKit
#endif
internal import Foundation
internal import NitroModules
internal import UIKit
#if canImport(WidgetKit)
internal import WidgetKit
#endif

/// Wire-compatible with T3 Connect's relay APNs Live Activity pushes (`content-state: { name, props }`).
#if canImport(ActivityKit)
@available(iOS 16.2, *)
public struct LiveActivityAttributes: ActivityAttributes {
  public var url: String?

  public struct ContentState: Codable, Hashable, Sendable {
    public var name: String
    public var props: String?

    public init(name: String, props: String?) {
      self.name = name
      self.props = props
    }
  }

  public init(url: String? = nil) {
    self.url = url
  }
}
#endif

/// Shared App Group container (`group.com.samoyedlabs.sled`) for WidgetKit snapshots and Share Extension handoffs.
enum T3AppGroupStore {
  static let suiteName = "group.com.samoyedlabs.sled"
  static let incomingShareKey = "t3.incomingShare.payloads"

  private static let widgetQueue = DispatchQueue(
    label: "com.samoyedlabs.sled.widget-snapshots",
    qos: .utility
  )
  private static let lock = NSLock()
  private static var lastPublishedJsonByKind: [String: String] = [:]

  private static func defaults() -> UserDefaults? {
    UserDefaults(suiteName: suiteName)
  }

  private static func widgetKey(for kind: String) -> String {
    "t3.widget.\(kind)"
  }

  private static func widgetExpiryKey(for kind: String) -> String {
    "t3.widget.\(kind).expiries"
  }

  static func hasInstalledWidget(kind: String) async -> Bool {
    #if canImport(WidgetKit)
    return await withCheckedContinuation { continuation in
      WidgetCenter.shared.getCurrentConfigurations { result in
        switch result {
        case .success(let widgets):
          continuation.resume(returning: widgets.contains { $0.kind == kind })
        case .failure:
          continuation.resume(returning: true)
        }
      }
    }
    #else
    return true
    #endif
  }

  /// One key per widget, written by the widget extension's toggle and counter intents, so a write
  /// never rewrites another widget's taps. See `readHomeWidgetEdits` in the spec.
  static let homeWidgetEditsPrefix = "t3.widget.HomeWidget.edits."

  static func readHomeWidgetEdits() -> String {
    guard let defaults = UserDefaults(suiteName: suiteName) else { return "{}" }
    var edits: [String: Any] = [:]
    for (name, value) in defaults.dictionaryRepresentation()
    where name.hasPrefix(homeWidgetEditsPrefix) {
      guard let raw = value as? String,
        let edit = try? JSONSerialization.jsonObject(with: Data(raw.utf8))
      else { continue }
      edits[String(name.dropFirst(homeWidgetEditsPrefix.count))] = edit
    }
    guard let data = try? JSONSerialization.data(withJSONObject: edits) else { return "{}" }
    return String(decoding: data, as: UTF8.self)
  }

  static func removeHomeWidgetEdits(_ keys: [String], revs: [Double]) {
    guard let defaults = UserDefaults(suiteName: suiteName) else { return }
    for (key, rev) in zip(keys, revs) {
      let name = homeWidgetEditsPrefix + key
      guard let raw = defaults.string(forKey: name),
        let edit = (try? JSONSerialization.jsonObject(with: Data(raw.utf8))) as? [String: Any],
        (edit["rev"] as? NSNumber)?.doubleValue == rev
      else { continue }
      defaults.removeObject(forKey: name)
    }
  }

  static func setWidgetSnapshot(kind: String, json: String, expiryTimestampsMs: [Double]) {
    let shouldPublish: Bool = lock.withLock {
      if lastPublishedJsonByKind[kind] == json { return false }
      lastPublishedJsonByKind[kind] = json
      return true
    }
    guard shouldPublish else { return }

    widgetQueue.async {
      guard let defaults = defaults() else { return }
      defaults.set(json, forKey: widgetKey(for: kind))
      defaults.set(expiryTimestampsMs, forKey: widgetExpiryKey(for: kind))
      #if canImport(WidgetKit)
      WidgetCenter.shared.reloadTimelines(ofKind: kind)
      #endif
    }
  }

  static func writeFile(path: String, contents: String) throws {
    guard
      let container = FileManager.default.containerURL(
        forSecurityApplicationGroupIdentifier: suiteName)
    else { return }
    let url = container.appendingPathComponent(path)
    try FileManager.default.createDirectory(
      at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
    try Data(contents.utf8).write(to: url, options: .atomic)
  }

  static func getIncomingSharePayloads() -> [IncomingSharePayload] {
    guard let defaults = defaults(),
      let raw = defaults.string(forKey: incomingShareKey),
      let data = raw.data(using: .utf8),
      let array = try? JSONSerialization.jsonObject(with: data) as? [[String: Any]]
    else { return [] }

    return array.compactMap { item in
      guard let shareType = item["shareType"] as? String,
        let value = item["value"] as? String
      else { return nil }
      let mimeType = item["mimeType"] as? String ?? ""
      let originalName = item["originalName"] as? String ?? ""
      let sizeBytes: Double
      if let num = item["sizeBytes"] as? NSNumber {
        sizeBytes = num.doubleValue
      } else {
        sizeBytes = -1
      }
      return IncomingSharePayload(
        shareType: shareType,
        value: value,
        mimeType: mimeType,
        originalName: originalName,
        sizeBytes: sizeBytes
      )
    }
  }

  static func clearIncomingSharePayloads() {
    defaults()?.removeObject(forKey: incomingShareKey)
  }

  static func removeFileAtUri(_ uri: String) async {
    guard let url = URL(string: uri), url.isFileURL else { return }
    let standardized = url.standardizedFileURL.resolvingSymlinksInPath()
    let allowedRoots: [URL] = [
      try? FileManager.default.url(
        for: .cachesDirectory, in: .userDomainMask, appropriateFor: nil, create: false
      ),
      FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: suiteName)?
        .appendingPathComponent("incoming-share", isDirectory: true),
    ].compactMap { $0?.standardizedFileURL.resolvingSymlinksInPath() }

    let isOwned = allowedRoots.contains { root in
      let prefix = root.path.hasSuffix("/") ? root.path : root.path + "/"
      return standardized.path.hasPrefix(prefix) && standardized.path.count > prefix.count
    }
    guard isOwned else { return }
    try? FileManager.default.removeItem(at: standardized)
  }
}

/// Manages iOS ActivityKit Live Activities for `AgentActivity`.
public final class T3LiveActivityManager: @unchecked Sendable {
  public static let shared = T3LiveActivityManager()
  private static let activityName = "AgentActivity"

  private let lock = NSLock()
  private var pushTokenListener: (any Callback<(String, String), Void>)?
  private var observerTasks: [String: Task<Void, Never>] = [:]
  private var settledIds: Set<String> = []

  func areLiveActivitiesEnabled() -> Bool {
    #if canImport(ActivityKit)
    if #available(iOS 16.2, *) {
      return ActivityAuthorizationInfo().areActivitiesEnabled
    }
    #endif
    return false
  }

  func setPushTokenListener(_ listener: (any Callback<(String, String), Void>)?) {
    lock.withLock { pushTokenListener = listener }
  }

  func dismissEnded() {
    #if canImport(ActivityKit)
    if #available(iOS 16.2, *) {
      for activity in Activity<LiveActivityAttributes>.activities
      where activity.content.state.name == Self.activityName && activity.activityState == .ended {
        Task { await activity.end(nil, dismissalPolicy: .immediate) }
      }
    }
    #endif
  }

  func activeIds() -> [String] {
    #if canImport(ActivityKit)
    if #available(iOS 16.2, *) {
      let activities = Activity<LiveActivityAttributes>.activities.filter {
        $0.content.state.name == Self.activityName
          && ($0.activityState == .active || $0.activityState == .stale)
      }
      for activity in activities {
        observePushTokens(for: activity)
      }
      return activities.map(\.id)
    }
    #endif
    return []
  }

  func pushToken(for activityId: String) -> String? {
    #if canImport(ActivityKit)
    if #available(iOS 16.2, *) {
      guard
        let activity = Activity<LiveActivityAttributes>.activities.first(where: {
          $0.id == activityId
        }),
        let tokenData = activity.pushToken
      else { return nil }
      return Self.hex(tokenData)
    }
    #endif
    return nil
  }

  func start(propsJson: String, staleDateMs: Double) async -> String? {
    #if canImport(ActivityKit)
    if #available(iOS 16.2, *) {
      guard ActivityAuthorizationInfo().areActivitiesEnabled else { return nil }
      dismissEnded()
      let state = LiveActivityAttributes.ContentState(name: Self.activityName, props: propsJson)
      let staleDate: Date? = staleDateMs > 0 ? Date(timeIntervalSince1970: staleDateMs / 1000.0) : nil
      do {
        let activity = try Activity.request(
          attributes: LiveActivityAttributes(url: nil),
          content: ActivityContent(state: state, staleDate: staleDate),
          pushType: .token
        )
        observePushTokens(for: activity)
        return activity.id
      } catch {
        return nil
      }
    }
    #endif
    return nil
  }

  func update(activityId: String, propsJson: String, staleDateMs: Double) async {
    #if canImport(ActivityKit)
    if #available(iOS 16.2, *) {
      guard
        let activity = Activity<LiveActivityAttributes>.activities.first(where: {
          $0.id == activityId
        })
      else { return }
      let state = LiveActivityAttributes.ContentState(name: Self.activityName, props: propsJson)
      let staleDate: Date? = staleDateMs > 0 ? Date(timeIntervalSince1970: staleDateMs / 1000.0) : nil
      await activity.update(ActivityContent(state: state, staleDate: staleDate))
    }
    #endif
  }

  /// iOS marks an island it has just put on the screen, and the first update after that closes it,
  /// even one someone opened by hand. An update that changes nothing uses the mark up unnoticed.
  public func settleNewIslands() {
    #if canImport(ActivityKit)
    if #available(iOS 16.2, *) {
      let activities = Activity<LiveActivityAttributes>.activities.filter { activity in
        activity.content.state.name == Self.activityName && activity.activityState == .active
          && lock.withLock { !settledIds.contains(activity.id) }
      }
      guard !activities.isEmpty else { return }
      let time = UIApplication.shared.beginBackgroundTask()
      Task { @MainActor in
        // The island appears as the app leaves the screen.
        try? await Task.sleep(for: .seconds(1))
        for activity in activities {
          lock.withLock { _ = settledIds.insert(activity.id) }
          var state = activity.content.state
          state.props = (state.props ?? "") + " "
          await activity.update(
            ActivityContent(state: state, staleDate: activity.content.staleDate))
        }
        UIApplication.shared.endBackgroundTask(time)
      }
    }
    #endif
  }

  /// Plays an answer on the card before the host confirms it. Returns how to take it back.
  public func showAnswer(_ answer: String, to requestId: String) async
    -> (@Sendable () async -> Void)?
  {
    #if canImport(ActivityKit)
    if #available(iOS 16.2, *) {
      for activity in Activity<LiveActivityAttributes>.activities {
        guard let card = Self.object(activity.content.state.props),
          let asked = card["now"] as? [String: Any], let sequence = card["sequence"] as? Int,
          answer == "retry"
            ? asked["scene"] as? String == "failed" : asked["requestId"] as? String == requestId
        else { continue }
        let before = activity.content
        var working = asked
        working["scene"] = "work"
        working["others"] = [Any]()
        for key in ["detail", "requestId", "requestThreadId", "requestKind", "choices"] {
          working[key] = nil
        }
        if answer == "retry" { working["startedAt"] = Self.now() }
        let state = Self.state(
          card, now: working, was: asked, sequence: sequence + 1, tapped: answer)
        await activity.update(
          ActivityContent(state: state, staleDate: Date().addingTimeInterval(10 * 60)))
        let played = working
        return {
          // Anything newer than the answer already says how things are.
          guard activity.content.state == state else { return }
          await activity.update(
            ActivityContent(
              state: Self.state(card, now: asked, was: played, sequence: sequence + 2, tapped: nil),
              staleDate: before.staleDate))
        }
      }
    }
    #endif
    return nil
  }

  #if canImport(ActivityKit)
  @available(iOS 16.2, *)
  private static func state(
    _ card: [String: Any], now: [String: Any], was: [String: Any], sequence: Int, tapped: String?
  ) -> LiveActivityAttributes.ContentState {
    var card = card
    card["now"] = now
    card["was"] = was
    card["sequence"] = sequence
    card["sentAt"] = Self.now()
    card["tapped"] = tapped
    let data = try? JSONSerialization.data(withJSONObject: card)
    return LiveActivityAttributes.ContentState(
      name: activityName, props: data.map { String(decoding: $0, as: UTF8.self) })
  }
  #endif

  private static func now() -> String {
    Date().ISO8601Format(.init(includingFractionalSeconds: true))
  }

  private static func object(_ json: String?) -> [String: Any]? {
    guard let json else { return nil }
    return (try? JSONSerialization.jsonObject(with: Data(json.utf8))) as? [String: Any]
  }

  func endAll() async {
    #if canImport(ActivityKit)
    if #available(iOS 16.2, *) {
      let activities = Activity<LiveActivityAttributes>.activities.filter {
        $0.content.state.name == Self.activityName
      }
      for activity in activities {
        cancelObserver(for: activity.id)
        await activity.end(nil, dismissalPolicy: .immediate)
      }
    }
    #endif
  }

  #if canImport(ActivityKit)
  @available(iOS 16.2, *)
  private func observePushTokens(for activity: Activity<LiveActivityAttributes>) {
    let activityId = activity.id
    let alreadyObserving = lock.withLock { observerTasks[activityId] != nil }
    guard !alreadyObserving else { return }

    let task = Task { [weak self] in
      for await tokenData in activity.pushTokenUpdates {
        guard let self else { return }
        let token = Self.hex(tokenData)
        let listener = self.lock.withLock { self.pushTokenListener }
        listener?.callAndForget(activityId, token)
      }
      self?.cancelObserver(for: activityId)
    }
    lock.withLock { observerTasks[activityId] = task }
  }
  #endif

  private func cancelObserver(for activityId: String) {
    let task = lock.withLock { observerTasks.removeValue(forKey: activityId) }
    task?.cancel()
  }

  private static func hex(_ data: Data) -> String {
    data.map { String(format: "%02x", $0) }.joined()
  }
}

/// Manages iOS Home Screen Quick Actions (`UIApplicationShortcutItem`).
enum T3AppShortcutsManager {
  static func setShortcuts(_ items: [AppShortcutItem]) {
    let snapshot = items
    DispatchQueue.main.async {
      UIApplication.shared.shortcutItems = snapshot.map { item in
        let symbolName = item.icon.isEmpty
          ? (item.id == "new-task" ? "square.and.pencil" : "text.bubble")
          : item.icon
        let icon = UIApplicationShortcutIcon(systemImageName: symbolName)
        return UIApplicationShortcutItem(
          type: item.id,
          localizedTitle: item.title,
          localizedSubtitle: item.subtitle.isEmpty ? nil : item.subtitle,
          icon: icon,
          userInfo: ["href": item.href as NSSecureCoding]
        )
      }
    }
  }
}
