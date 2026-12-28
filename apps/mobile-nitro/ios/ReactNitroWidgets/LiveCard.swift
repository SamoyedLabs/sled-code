import ActivityKit
import Foundation
import WidgetKit

/// `RelayLiveCard`: everything the card shows at one moment.
struct LiveCard: Decodable, Hashable, Sendable {
  enum Scene: String, Decodable, Sendable {
    case work, many, approve, ask, secret, failed, done, lost
  }

  struct Step: Decodable, Hashable, Sendable {
    var kind: String
    var `repeat`: Bool?
  }

  struct Other: Decodable, Hashable, Sendable {
    var title: String
    var phase: String
    var step: Step?
    var deepLink: String

    var isWorking: Bool { phase == "running" || phase == "starting" }

    var url: URL? { WidgetAppGroup.deepLinkURL(from: deepLink) }
  }

  var scene: Scene
  var environmentId: String
  var threadId: String
  var title: String
  var projectTitle: String
  var deepLink: String
  var startedAt: String?
  var step: Step?
  var previousStep: Step?
  var detail: String?
  var requestId: String?
  /// A subagent's own chat, when the request is one of its.
  var requestThreadId: String?
  var requestKind: String?
  var choices: [String]?
  var others: [Other]
  /// How many chats there are in all. The card has room for four.
  var count: Int?
  /// The name of the device it all runs on. Nil when that is more than one.
  var host: String?

  /// Work goes on until the host says otherwise, so only these can lose their host.
  var isMoving: Bool { scene == .work || scene == .many }

  func isSameChat(as other: LiveCard) -> Bool {
    environmentId == other.environmentId && threadId == other.threadId
  }

  /// Where a tap beside the buttons goes. Several chats have no single one to open.
  var url: URL? { WidgetAppGroup.deepLinkURL(from: scene == .many ? "/threads" : deepLink) }

  /// A row for each chat, when the card shows several.
  var rows: [Other] {
    guard scene == .many else { return [] }
    let lead = Other(title: title, phase: "running", step: step, deepLink: deepLink)
    return Array(([lead] + others).prefix(4))
  }

  var began: Date? { startedAt.flatMap(LiveCardContent.date) }
}

/// `RelayLiveActivityContent`: the card, and the one it replaces.
struct LiveCardContent: Decodable, Hashable, Sendable {
  var now: LiveCard
  var was: LiveCard?
  var sequence: Int
  var rolls: Int
  var sentAt: String
  /// Which button on this phone caused the change. Only the app itself writes it.
  var tapped: String?

  static func date(_ iso: String) -> Date? {
    (try? Date.ISO8601FormatStyle(includingFractionalSeconds: true).parse(iso))
      ?? (try? Date.ISO8601FormatStyle().parse(iso))
  }
}

/// One change of the card as a font: the dog, its badge and the buttons. See `LiveCardFilmView`.
enum LiveCardFilm: String, Sendable {
  case start = "Start"
  case step = "Step"
  case lose = "Hunt"
  case find = "Found"
  case spread = "Group"
  case gather = "Merge"
  case request = "Raise"
  case requestFromMany = "Prompt"
  case approved = "Yes"
  case denied = "Deny"
  case requestGone = "Settle"
  case ask = "Ask"
  case askOne = "AskOne"
  case answeredFirst = "PickedL"
  case answeredSecond = "Picked"
  case questionGone = "Heard"
  case questionOneGone = "HeardOne"
  case secret = "Secret"
  case secretGone = "Hush"
  case fail = "Drop"
  case retry = "Shake"
  case finish = "Finish"

  /// Seconds until the first line of words follows the dog.
  var late: Double {
    switch self {
    case .start, .requestGone, .questionGone, .questionOneGone, .secretGone: 0.094
    case .step: 0.211
    case .lose, .find: 0.300
    case .spread: 0.592
    case .gather: 0.401
    case .request: 0.206
    case .requestFromMany: 0.451
    case .approved: 0.400
    case .denied: 0.256
    case .ask, .askOne, .secret: 0.214
    case .answeredFirst, .answeredSecond: 0.330
    case .fail: 0.246
    case .retry: 0.352
    case .finish: 0.262
    }
  }

  /// The request whose buttons are in the film, on their way in or out. Those films also come in a
  /// tall form, with the buttons lower down to leave room for long words.
  func request(in moment: LiveCardMoment) -> LiveCard? {
    switch self {
    case .request, .requestFromMany, .ask, .askOne: moment.now
    case .approved, .denied, .requestGone, .answeredFirst, .answeredSecond, .questionGone,
      .questionOneGone:
      moment.was
    default: nil
    }
  }

  /// The film that ends in a card's scene. Used at rest, where only its last picture matters.
  static func resting(in card: LiveCard) -> LiveCardFilm {
    switch card.scene {
    case .work: .step
    case .many: .spread
    case .approve: .request
    case .ask: LiveCardChoices.pair(card) == nil ? .askOne : .ask
    case .secret: .secret
    case .failed: .fail
    case .done: .finish
    case .lost: .lose
    }
  }

  /// Nil when the dog has nothing to react to.
  static func playing(from was: LiveCard, to now: LiveCard, tapped: String?) -> LiveCardFilm? {
    if was.scene == now.scene {
      // Another card of the same kind only swaps its words, unless its buttons differ.
      switch now.scene {
      case .work where !was.isSameChat(as: now): return .start
      case .work: return was.step == now.step ? nil : .step
      case .ask: return resting(in: was) == resting(in: now) ? nil : resting(in: now)
      default: return nil
      }
    }
    switch (was.scene, now.scene) {
    case (.lost, .work): return .find
    case (.many, .work): return .gather
    case (.approve, .work):
      return tapped == "approve" ? .approved : tapped == "deny" ? .denied : .requestGone
    case (.ask, .work):
      if LiveCardChoices.pair(was) == nil { return .questionOneGone }
      return tapped == "choice:0" ? .answeredFirst : tapped == "choice:1" ? .answeredSecond : .questionGone
    case (.secret, .work): return .secretGone
    case (.failed, .work): return .retry
    case (_, .work): return .start
    case (.many, .approve): return .requestFromMany
    default: return resting(in: now)
    }
  }
}

/// What the card shows, and the change that brought it there.
struct LiveCardMoment: Sendable {
  var now: LiveCard
  var was: LiveCard
  var film: LiveCardFilm
  /// When the film began. Long ago means it is at rest.
  var born: Date
  /// The same for as long as nothing new plays.
  var beat: String
  var rolls: Int
  /// The step list moved on by one.
  var rolled: Bool
  var steps: Steps

  /// The step under way, the one above it, and the one that just rolled out of view.
  struct Steps: Sendable {
    var now: LiveCard.Step?
    var before: LiveCard.Step?
    var gone: LiveCard.Step?
  }

  // iOS builds the card and the island up to 0.4 s apart, and may build them again much later,
  // so the start of a change is remembered here for every size of it.
  nonisolated(unsafe) private static var shown: [String: LiveCardMoment] = [:]
  private static let lock = NSLock()

  static func current(_ context: ActivityViewContext<LiveActivityAttributes>) -> LiveCardMoment? {
    lock.withLock {
      let last = shown[context.activityID]
      guard
        let content = WidgetAppGroup.decodeJSON(LiveCardContent.self, from: context.state.props)
      else { return last }
      var now = content.now
      let isLost = context.isStale && now.isMoving
      if isLost { now.scene = .lost }
      let beat = "\(content.sequence).\(now.scene.rawValue)"
      if var last, last.beat == beat {
        // The relay repeats what a button here already played, with fresher words.
        last.now = now
        if now.scene == .work { last.steps.now = now.step }
        shown[context.activityID] = last
        return last
      }

      // What is on the screen beats what the sender believes: a push can get lost.
      let was = last?.now ?? (isLost ? content.now : content.was ?? now)
      let today = Date()
      let sent = LiveCardContent.date(content.sentAt) ?? .distantPast
      let isFresh = isLost ? last != nil : today.timeIntervalSince(sent) < 5
      let film = LiveCardFilm.playing(from: was, to: now, tapped: content.tapped)
      let born =
        film == nil
        ? last?.born ?? sent.addingTimeInterval(-60)
        : isFresh ? today : min(sent, today.addingTimeInterval(-60))
      let rolled =
        was.scene == .work && now.scene == .work && was.isSameChat(as: now) && was.step != now.step
      let before = last?.steps ?? Steps(now: was.step, before: was.previousStep)
      let steps =
        now.scene != .work
        ? before
        : rolled
          ? Steps(
            now: now.step,
            before: before.now ?? now.previousStep ?? LiveCard.Step(kind: "start"),
            gone: before.before)
          : Steps(now: now.step, before: now.previousStep)
      let moment = LiveCardMoment(
        now: now,
        was: was,
        film: film ?? last?.film ?? .resting(in: now),
        born: born,
        beat: beat,
        rolls: content.rolls,
        rolled: rolled,
        steps: steps
      )
      shown[context.activityID] = moment
      return moment
    }
  }
}

/// The card's words in the app's language. The app writes them before it starts a card.
struct LiveCardText: Decodable, Sendable {
  struct Step: Decodable, Sendable {
    /// A character of the icon font.
    var icon: String
    /// While it is under way, then once it is over.
    var doing: String
    var did: String
    var doingAgain: String?
    var didAgain: String?
  }

  var steps: [String: Step]
  var starting: Step
  var working: String
  var chats: String
  var failed: String
  var done: String
  var needsOK: String
  var asking: String
  var aSecret: String
  var secrets: String
  var cannotConnectTo: String
  var yourDevices: String
  var canIRun: String
  var canIRead: String
  var canIChange: String
  var canIDoThis: String
  var deny: String
  var approve: String
  var answer: String
  var tryAgain: String

  static func load() -> LiveCardText? { WidgetAppGroup.readJSON(LiveCardText.self, forKind: "LiveCardText") }

  struct Line: Hashable {
    var icon: String
    var doing: String
    var did: String
  }

  func line(_ step: LiveCard.Step?) -> Line {
    // A newer host can send a kind this app has no words for.
    let known = step.map { steps[$0.kind] ?? steps["tool"] ?? starting } ?? starting
    let again = step?.repeat == true
    return Line(
      icon: known.icon,
      doing: again ? known.doingAgain ?? known.doing : known.doing,
      did: again ? known.didAgain ?? known.did : known.did
    )
  }

  func status(_ phase: String) -> String {
    switch phase {
    case "waiting_for_approval": needsOK
    case "waiting_for_input": asking
    case "failed": failed
    case "completed": done
    default: working
    }
  }

  func status(_ chat: LiveCard.Other?) -> String {
    guard let chat, !chat.isWorking else { return line(chat?.step).doing }
    return status(chat.phase)
  }

  func status(_ card: LiveCard) -> String {
    switch card.scene {
    case .work, .many: working
    case .approve: needsOK
    case .ask: asking
    case .secret: card.requestKind == "secrets" ? secrets : aSecret
    case .failed: failed
    case .done: done
    case .lost: "\(cannotConnectTo) \(card.host ?? yourDevices)"
    }
  }

  func request(_ kind: String?) -> String {
    switch kind {
    case "command": canIRun
    case "file-read": canIRead
    case "file-change": canIChange
    default: canIDoThis
    }
  }
}
