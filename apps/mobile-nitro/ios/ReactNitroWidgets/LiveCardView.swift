import AppIntents
import SwiftUI
import UIKit
import WidgetKit

// The card is designed on a 412 x 148 canvas, the size it has on the largest phones, and scales
// down from there. Places are measured from the canvas's left edge and its middle.
private let canvas = CGSize(width: 412, height: 148)
private let rightEdge: CGFloat = 391
/// iOS starts a film a moment after the words' own animations begin.
private let filmLag = 0.045

private enum LiveCardInk {
  static let blue = Color(hex: "#71caff")
  static let purple = Color(hex: "#b6a2ff")
  static let amber = Color(hex: "#ffca66")
  static let violet = Color(hex: "#a8adff")
  static let mint = Color(hex: "#65e6af")
  static let red = Color(hex: "#ff827b")
  static let quiet = Color(hex: "#c5cad6")

  static func tone(_ scene: LiveCard.Scene) -> Color {
    switch scene {
    case .work, .many: blue
    case .approve: amber
    case .ask, .secret: violet
    case .failed: red
    case .done: mint
    case .lost: purple
    }
  }

  static func tone(phase: String) -> Color {
    switch phase {
    case "waiting_for_approval": amber
    case "waiting_for_input": violet
    case "failed": red
    case "completed": mint
    default: blue
    }
  }
}

private enum LiveCardType {
  static func width(_ text: String, _ size: CGFloat, _ weight: UIFont.Weight = .semibold) -> CGFloat {
    (text as NSString).size(withAttributes: [.font: UIFont.systemFont(ofSize: size, weight: weight)]).width
  }

  /// Shrinks a little for words that run long. Past that they end in "…". Smaller letters stand
  /// further apart, so this measures them at the size they have on this screen.
  static func size(
    _ text: String, _ size: CGFloat, _ weight: UIFont.Weight = .semibold, within limit: CGFloat,
    z: CGFloat
  ) -> CGFloat {
    var fit = size
    for _ in 0..<2 where width(text, fit * z, weight) > limit * z {
      fit *= (limit - 1) * z / width(text, fit * z, weight)
    }
    return max(size * 0.78, fit)
  }

  static func isOneLine(
    command text: String, _ size: CGFloat, within limit: CGFloat, z: CGFloat
  ) -> Bool {
    let font = UIFont.monospacedSystemFont(ofSize: size * z, weight: .medium)
    return (text as NSString).size(withAttributes: [.font: font]).width <= limit * z
  }

  static func isOneLine(
    _ text: String, _ size: CGFloat, _ weight: UIFont.Weight = .semibold, within limit: CGFloat,
    z: CGFloat
  ) -> Bool {
    !text.contains("\n") && width(text, size * z, weight) <= limit * z
  }
}

/// Where the words of a card go: as much room above the first line as below the last thing.
private enum LiveCardLayout {
  /// The middle of the buttons, which the film draws, and half their height.
  static func buttons(_ scene: LiveCard.Scene, isTall: Bool) -> CGFloat {
    scene == .approve ? isTall ? 34 : 26.5 : isTall ? 22 : 14
  }
  static let half: CGFloat = 20

  /// From the top of the capitals in the first line to the foot of the last one.
  static func height(_ size: CGFloat, lines: Int = 1) -> CGFloat {
    size * (0.705 + 1.193 * CGFloat(lines - 1))
  }

  static func commandLines(_ card: LiveCard, isIsland: Bool, z: CGFloat) -> Int {
    let font = UIFont.monospacedSystemFont(ofSize: 12 * z, weight: .medium)
    let room = CGSize(width: 265 * z, height: .greatestFiniteMagnitude)
    let height = (command(card) as NSString).boundingRect(
      with: room, options: .usesLineFragmentOrigin, attributes: [.font: font], context: nil
    ).height
    return min(max(1, Int((height / font.lineHeight).rounded())), isIsland ? 2 : 3)
  }

  static func command(_ card: LiveCard) -> String {
    (card.detail ?? card.title).replacingOccurrences(of: "\n", with: " ")
  }

  static func isShortRequest(_ card: LiveCard, z: CGFloat) -> Bool {
    card.requestKind != "command"
      || LiveCardType.isOneLine(command: command(card), 14.5, within: 242, z: z)
  }

  static func isShortQuestion(_ card: LiveCard, z: CGFloat) -> Bool {
    LiveCardType.isOneLine(card.detail ?? card.title, 18, within: 265, z: z)
  }

  static func isTall(_ card: LiveCard, isIsland: Bool, z: CGFloat) -> Bool {
    switch card.scene {
    case .ask: !isShortQuestion(card, z: z)
    // The camera takes the top of an open island, so two lines are already long there.
    case .approve:
      !isShortRequest(card, z: z)
        && commandLines(card, isIsland: isIsland, z: z) > (isIsland ? 1 : 2)
    default: false
    }
  }
}

enum LiveCardChoices {
  static let first = CGRect(x: 126, y: 0, width: 119, height: 44)
  static let second = CGRect(x: 253, y: 0, width: 138, height: 44)

  /// Both answers, when each fits a button. Otherwise the card has one button that opens the chat.
  static func pair(_ card: LiveCard) -> (String, String)? {
    guard card.requestId != nil, let choices = card.choices, choices.count == 2,
      LiveCardType.width(choices[0], 13) <= first.width - 18,
      LiveCardType.width(choices[1], 13) <= second.width - 18
    else { return nil }
    return (choices[0], choices[1])
  }
}

private enum LiveCardMotion {
  @MainActor static var isReduced: Bool { UIAccessibility.isReduceMotionEnabled }
}

// MARK: - Fonts that move

/// Each change of the card is a font of pictures: the dog, its badge, the ball and the buttons.
/// The reading of a running clock is one glyph of it, so iOS plays the film without the extension.
@available(iOS 18.0, *)
private struct LiveCardFilmView: View {
  enum Size { case card, dog, dogForTenSeconds }

  let film: LiveCardFilm
  var isTall = false
  let height: CGFloat
  let born: Date
  var size: Size = .card
  @Environment(\.isLuminanceReduced) private var isDimmed

  private var clock: Text {
    // A dimmed screen spells clocks out in words. The font keeps its resting picture for that.
    if isDimmed || LiveCardMotion.isReduced { return Text(verbatim: size == .card ? "z" : "y") }
    switch size {
    case .card:
      return Text(
        .currentDate,
        format: .stopwatch(startingAt: born, showsHours: false, maxPrecision: .milliseconds(10)))
    case .dog:
      return Text(.durationOffset(to: born), format: liveCardTicks(perSecond: 60))
    case .dogForTenSeconds:
      return Text(
        .currentDate,
        format: .timer(
          countingUpIn: born..<born.addingTimeInterval(10), showsHours: false,
          maxPrecision: .milliseconds(10)))
    }
  }

  var body: some View {
    let width = size == .card ? height * canvas.width / canvas.height : height
    clock
      .font(.custom("SledCard\(film.rawValue)\(isTall ? "Tall" : "")-Regular", fixedSize: height))
      .lineLimit(1)
      .multilineTextAlignment(.trailing)
      // The clock's digits take no room, but iOS wants a little to spare before it lays them out.
      .frame(width: width * 1.1, height: height, alignment: .trailing)
      .frame(width: width, height: height, alignment: .trailing)
      .clipped()
      // The decimal sign tells the font which size this is.
      .environment(\.locale, Locale(identifier: size == .card ? "en_US" : "fr_FR"))
      .accessibilityHidden(true)
      // These stay last. Under any other modifier, iOS fades the old picture into the new one.
      .contentTransition(.identity)
      .animation(.linear(duration: 0.014), value: born)
      .modifier(LiveCardWakes())
  }
}

@available(iOS 18.0, *)
private func liveCardTicks(perSecond: Double) -> Duration.UnitsFormatStyle {
  .init(
    allowedUnits: [.seconds], width: .narrow,
    fractionalPart: .show(length: 2, rounded: .down, increment: 1 / perSecond))
}

/// A band of light that runs over the current step's words.
@available(iOS 18.0, *)
private struct LiveCardShine: View {
  let born: Date
  let z: CGFloat
  @Environment(\.isLuminanceReduced) private var isDimmed

  var body: some View {
    let clock =
      isDimmed || LiveCardMotion.isReduced
      ? Text(verbatim: "0,00")
      : Text(.durationOffset(to: born), format: liveCardTicks(perSecond: 30))
    clock
      .font(.custom("SledCardShine-Regular", fixedSize: 141 * z))
      .lineLimit(1)
      .multilineTextAlignment(.trailing)
      .frame(width: 155 * z, height: 141 * z, alignment: .trailing)
      .frame(width: 141 * z, height: 141 * z, alignment: .trailing)
      .clipped()
      .environment(\.locale, Locale(identifier: "fr_FR"))
      .contentTransition(.identity)
      .blur(radius: 9 * z)
      .frame(width: 141 * z, height: 25 * z)
      .clipped()
  }
}

/// A small dog beside the main one, for each other chat.
@available(iOS 18.0, *)
private struct LiveCardPup: View {
  let phase: String
  let born: Date
  let height: CGFloat
  @Environment(\.isLuminanceReduced) private var isDimmed

  private var font: String {
    switch phase {
    case "failed": "SledCardMiniFail-Regular"
    case "completed": "SledCardMiniDone-Regular"
    case "waiting_for_approval", "waiting_for_input": "SledCardMiniAsk-Regular"
    default: "SledCardMiniWork-Regular"
    }
  }

  var body: some View {
    let clock =
      isDimmed || LiveCardMotion.isReduced
      ? Text(verbatim: "y") : Text(.durationOffset(to: born), format: liveCardTicks(perSecond: 60))
    clock
      .font(.custom(font, fixedSize: height))
      .lineLimit(1)
      .multilineTextAlignment(.trailing)
      .frame(width: height * 1.1, height: height, alignment: .trailing)
      .frame(width: height, height: height, alignment: .trailing)
      .clipped()
      .environment(\.locale, Locale(identifier: "fr_FR"))
      .contentTransition(.identity)
      .accessibilityHidden(true)
  }
}

private struct LiveCardIcon: View {
  static let tick = "X"
  static let command = "P"

  let character: String
  let size: CGFloat

  var body: some View {
    Text(verbatim: character)
      .font(.custom("SledCardIcons-Regular", fixedSize: size))
      .frame(width: size, height: size)
      .accessibilityHidden(true)
  }
}

// MARK: - Words that move

private struct LiveCardPose {
  var x: CGFloat = 0
  var y: CGFloat = 0
  var sx: CGFloat = 1
  var sy: CGFloat = 1
}

/// How a line comes and goes.
private struct LiveCardWay {
  var from = LiveCardPose()
  var to = LiveCardPose()
  var move: Animation
  var appear: Animation
  var leave: Animation
  var anchor = UnitPoint.leading

  /// Folds open from its top edge, and folds away the same way.
  static func turns(_ at: Double, out: Double = 0) -> LiveCardWay {
    LiveCardWay(
      from: LiveCardPose(y: -14, sy: 0.06), to: LiveCardPose(y: -7, sy: 0.3),
      move: .spring(response: 0.278, dampingFraction: 0.63).delay(at + filmLag),
      appear: .easeOut(duration: 0.084).delay(at + filmLag),
      leave: .easeIn(duration: 0.1).delay(out + filmLag))
  }

  static func lands(_ at: Double) -> LiveCardWay {
    LiveCardWay(
      from: LiveCardPose(y: 18, sx: 0.89, sy: 0.89), to: LiveCardPose(y: -10, sy: 0.3),
      move: .spring(response: 0.376, dampingFraction: 0.49).delay(at + filmLag),
      appear: .easeOut(duration: 0.2).delay(at + filmLag),
      leave: .easeIn(duration: 0.1).delay(filmLag))
  }

  /// Words inside a button come once it has opened and leave before it closes.
  static func shows(_ at: Double, over duration: Double = 0.12) -> LiveCardWay {
    LiveCardWay(
      move: .linear(duration: 0.01),
      appear: .easeInOut(duration: duration).delay(at + filmLag + 0.03),
      leave: .linear(duration: 0.02))
  }
}

/// iOS only times the moves of views that were there before an update; one that arrives with it
/// just fades in. So every line of every scene is always there, empty until it is wanted.
private struct LiveCardSlot: ViewModifier {
  let isOn: Bool
  let isLeaving: Bool
  let beat: String
  let way: LiveCardWay
  var home = LiveCardPose()
  var strength: Double = 1

  func body(content: Content) -> some View {
    let pose = isOn ? home : isLeaving ? way.to : way.from
    let base = isOn ? LiveCardPose() : home
    let still = LiveCardMotion.isReduced
    ZStack {
      // Laying out hidden words delays every change.
      if isOn || isLeaving {
        content.transition(.identity)
      } else {
        Color.clear.frame(width: 1, height: 1).transition(.identity)
      }
    }
    // Words that go from one line to two are there at once. Only the line as a whole moves.
    .animation(.linear(duration: 0.01), value: beat)
    .geometryGroup()
    .scaleEffect(x: pose.sx * base.sx, y: pose.sy * base.sy, anchor: way.anchor)
    .offset(x: pose.x + base.x, y: pose.y + base.y)
    .animation(still ? nil : isOn ? way.move : isLeaving ? way.leave : nil, value: beat)
    .compositingGroup()
    .opacity(isOn ? strength : 0)
    .animation(still ? nil : isOn ? way.appear : isLeaving ? way.leave : nil, value: beat)
  }
}

/// Words that wait for a button to open. If the screen dims meanwhile, both are simply there.
private struct LiveCardSettles: ViewModifier {
  @Environment(\.isLuminanceReduced) private var isDimmed

  func body(content: Content) -> some View { content.id(isDimmed).transition(.identity) }
}

/// The still picture of a dimmed screen and the moving one change places while the light does.
private struct LiveCardWakes: ViewModifier {
  @Environment(\.isLuminanceReduced) private var isDimmed

  func body(content: Content) -> some View {
    content.id(isDimmed).transition(.opacity.animation(.easeInOut(duration: 0.4)))
  }
}

extension View {
  /// Puts a line on the canvas by its left edge (or its middle).
  fileprivate func put(_ x: CGFloat, _ y: CGFloat, _ z: CGFloat, _ side: Alignment = .leading)
    -> some View
  {
    fixedSize()
      .frame(width: 0, height: 0, alignment: side)
      .geometryGroup()
      .offset(x: x * z, y: (canvas.height / 2 + y) * z)
      // A longer request moves the buttons at once, so its words may not slide there after them.
      .animation(.linear(duration: 0.01), value: y)
  }
}

/// One step: the one under way, or the one before it, which is over and says so.
@available(iOS 18.0, *)
private struct LiveCardStepRow: View {
  let line: LiveCardText.Line
  let isCurrent: Bool
  let born: Date
  let z: CGFloat

  var body: some View {
    let words = isCurrent ? line.doing : line.did
    let longest = line.doing.count > line.did.count ? line.doing : line.did
    let size = LiveCardType.size(longest, 18, within: 224, z: z)
    HStack(spacing: 10 * z) {
      LiveCardIcon(character: isCurrent ? line.icon : LiveCardIcon.tick, size: 22 * z)
        .foregroundStyle(isCurrent ? LiveCardInk.blue : .white)
      Text(verbatim: words)
        .fixedSize()
        .overlay {
          if isCurrent {
            Text(verbatim: words).fixedSize().foregroundStyle(LiveCardInk.blue)
              .mask { LiveCardShine(born: born, z: z) }
              .accessibilityHidden(true)
          }
        }
        .font(.system(size: size * z, weight: isCurrent ? .semibold : .regular))
    }
    .contentTransition(.identity)
  }
}

/// One of several chats. Its dog jumps out of the big one, lands, and knocks its card
/// open. On the way out the card rolls up behind the dog, which jumps back in.
@available(iOS 18.0, *)
private struct LiveCardOtherView: View {
  let other: LiveCard.Other?
  /// What it is doing, or how it ended.
  let status: String
  let icon: String
  let index: Int
  /// Where its card sits: the left edge, the middle, the width.
  let place: CGRect
  let isOn: Bool
  let isLeaving: Bool
  let moment: LiveCardMoment
  let z: CGFloat

  private var isSlim: Bool { place.height < 34 }
  private var pup: CGFloat { min(isSlim ? 26 : 36, place.height - 1) }
  private var arrivesFromElsewhere: Bool { moment.was.scene != .many }
  private var flight: Double { index % 2 == 0 ? 0.33 : 0.396 }
  private var lands: Double {
    arrivesFromElsewhere ? [0.641, 0.561, 0.714, 0.634][index] : flight + 0.05
  }
  private var takeOff: Double { lands - flight + filmLag }
  private var leaves: Double { (index % 2 == 0 ? 0 : 0.062) + (index < 2 ? 0 : 0.03) + filmLag }
  private var isSettled: Bool { isOn && isLeaving }

  private func timed(_ arriving: Animation, _ leaving: Animation) -> Animation? {
    if LiveCardMotion.isReduced { return nil }
    if isSettled { return .spring(response: 0.36, dampingFraction: 0.72) }
    return isOn ? arriving : isLeaving ? leaving : nil
  }

  var body: some View {
    let tone = LiveCardInk.tone(phase: other?.phase ?? "running")
    let beat = moment.beat
    let title = other?.title ?? ""
    let away = CGPoint(x: 64, y: isLeaving ? -11 : 5)
    ZStack(alignment: .leading) {
      ZStack {
        if other != nil {
          RoundedRectangle(cornerRadius: (isSlim ? 11 : 15) * z, style: .continuous)
            .fill(
              LinearGradient(
                colors: [tone.opacity(0.19), tone.opacity(0.12)], startPoint: .top, endPoint: .bottom)
            )
            .strokeBorder(
              LinearGradient(
                colors: [tone.opacity(0.34), tone.opacity(0)], startPoint: .top, endPoint: .center)
            )
            .transition(.identity)
        } else {
          Color.clear.transition(.identity)
        }
      }
      .frame(width: place.width * z, height: place.height * z)
      .geometryGroup()
      .scaleEffect(x: isOn ? 1 : 38 / max(38, place.width), y: isOn ? 1 : 0.7, anchor: .leading)
      .animation(
        timed(
          .spring(response: 0.27, dampingFraction: 0.66).delay(lands + filmLag),
          .easeInOut(duration: 0.124).delay(leaves)), value: beat
      )
      .compositingGroup()
      .opacity(isOn ? 1 : 0)
      .animation(
        timed(
          .easeOut(duration: 0.07).delay(lands + filmLag),
          .easeIn(duration: 0.05).delay(leaves + 0.124)), value: beat
      )
      .offset(x: place.minX * z, y: place.minY * z)
      .animation(timed(.linear(duration: 0.01), .linear(duration: 0.01)), value: beat)
      ZStack {
        if let other {
          LiveCardPup(phase: other.phase, born: moment.born, height: pup * z).transition(.identity)
        } else {
          Color.clear.frame(width: 1, height: 1).transition(.identity)
        }
      }
      .geometryGroup()
      .frame(width: pup * z, height: pup * z)
      .rotationEffect(.degrees(isOn ? 0 : index < 2 ? -36 : 28))
      .scaleEffect(isOn ? 1 : isLeaving ? 0.41 : 0.53)
      .animation(
        timed(
          .spring(response: 0.34, dampingFraction: 0.5).delay(takeOff),
          .easeIn(duration: 0.2).delay(leaves + 0.1)), value: beat
      )
      .offset(x: (isOn ? place.minX + 4 : away.x - 18) * z)
      .animation(
        timed(
          .timingCurve(0.3, 0.2, 0.75, 0.95, duration: flight).delay(takeOff),
          .easeIn(duration: 0.2).delay(leaves + 0.1)), value: beat
      )
      .offset(y: (isOn ? place.minY : away.y) * z)
      .animation(
        timed(
          // It goes past its place and falls back into it: a hop, not a slide.
          .timingCurve(0.3, 2.2, 0.7, 1.8, duration: flight).delay(takeOff),
          .timingCurve(0.5, -0.9, 0.8, 0.6, duration: 0.2).delay(leaves + 0.1)), value: beat
      )
      .compositingGroup()
      .opacity(isOn ? 1 : 0)
      .animation(
        timed(.linear(duration: 0.03).delay(takeOff), .linear(duration: 0.02).delay(leaves + 0.28)),
        value: beat)
      Group {
        if isSlim {
          HStack(spacing: 8 * z) {
            Text(verbatim: title).font(.system(size: 13.5 * z, weight: .semibold))
            Spacer(minLength: 0)
            if other?.isWorking == false {
              Text(verbatim: status).font(.system(size: 12 * z, weight: .medium)).fixedSize()
                .foregroundStyle(tone)
            } else {
              LiveCardIcon(character: icon, size: 17 * z).foregroundStyle(tone)
            }
          }
        } else {
          VStack(alignment: .leading, spacing: 0) {
            Text(verbatim: title).font(.system(size: 14 * z, weight: .semibold))
            Text(verbatim: status).font(.system(size: 12.5 * z, weight: .medium))
              .foregroundStyle(tone)
          }
        }
      }
      .lineLimit(1)
      .contentTransition(.identity)
      .frame(width: (place.width - pup - 21) * z, alignment: .leading)
      .modifier(
        LiveCardSlot(
          isOn: isOn, isLeaving: isLeaving, beat: beat, way: .shows(lands + 0.1, over: 0.14))
      )
      .modifier(LiveCardSettles())
      .offset(x: (place.minX + pup + 10) * z, y: place.minY * z)
    }
    .frame(width: canvas.width * z, height: canvas.height * z, alignment: .leading)
  }
}

// MARK: - The card

@available(iOS 18.0, *)
private struct LiveCardWords: View {
  let moment: LiveCardMoment
  let text: LiveCardText
  let z: CGFloat
  let isIsland: Bool

  private func slot(_ scene: LiveCard.Scene, _ way: LiveCardWay) -> LiveCardSlot {
    LiveCardSlot(
      isOn: moment.now.scene == scene, isLeaving: moment.was.scene == scene, beat: moment.beat,
      way: way)
  }

  /// The card a scene's words come from. A scene on its way out keeps the words it had.
  private func card(_ scene: LiveCard.Scene) -> LiveCard {
    moment.now.scene == scene ? moment.now : moment.was
  }

  /// Room for the longest words. It stays the same, or longer ones would slide into place.
  private static let room: CGFloat = 48

  private func heading(_ words: String, _ size: CGFloat = 19, width: CGFloat = 265, lines: Int = 1)
    -> some View
  {
    Text(verbatim: words)
      .font(
        .system(
          size: (lines > 1 ? size : LiveCardType.size(words, size, within: width, z: z)) * z,
          weight: .semibold)
      )
      .lineLimit(lines)
      .contentTransition(.identity)
      .frame(width: width * z, height: Self.room * z, alignment: .leading)
  }

  private func note(
    _ words: String, _ ink: Color, _ size: CGFloat = 15, width: CGFloat = 265, lines: Int = 1
  ) -> some View {
    Text(verbatim: words)
      .font(.system(size: size * z))
      .foregroundStyle(ink)
      .lineLimit(lines)
      .contentTransition(.identity)
      .frame(width: width * z, height: Self.room * z, alignment: .leading)
  }

  private func button(_ words: String, _ ink: Color, _ scene: LiveCard.Scene, at: Double, width: CGFloat)
    -> some View
  {
    Text(verbatim: words)
      .font(.system(size: LiveCardType.size(words, 15, within: width - 18, z: z) * z, weight: .semibold))
      .foregroundStyle(ink)
      .contentTransition(.identity)
      .modifier(slot(scene, .shows(at)))
      .modifier(LiveCardSettles())
      .accessibilityHidden(true)
  }

  var body: some View {
    ZStack(alignment: .topLeading) {
      steps
      work
      lost
      many
      approve
      ask
      secret
      failed
      done
    }
    .frame(width: canvas.width * z, height: canvas.height * z, alignment: .topLeading)
  }

  private var late: Double { moment.film.late }

  /// Four places in a ring: the step under way, the one before it, the one that rolls out of view,
  /// and one that waits below to be the next. A step keeps its place in the ring as it moves up.
  private var steps: some View {
    let isOn = moment.now.scene == .work
    let isLeaving = moment.was.scene == .work
    return ForEach(0..<4, id: \.self) { place in
      let spot = ((place - moment.rolls) % 4 + 4) % 4
      let up: CGFloat = spot == 0 ? 0 : spot == 1 ? -1 : CGFloat(4 - spot)
      let side = min(abs(up), 1)
      let home = LiveCardPose(
        x: (124.5 + 0.5 * side) * z, y: (29 - 31 * up) * z, sx: 1 - 0.2222 * side, sy: 1 - 0.2222 * side)
      let wait = late + (up == 0 ? 0.048 : 0)
      let way =
        moment.rolled
        ? LiveCardWay(
          move: .spring(response: 0.4, dampingFraction: 0.72).delay(0.05 + filmLag),
          appear: .easeOut(duration: 0.2).delay(0.05 + filmLag),
          leave: .linear(duration: 0.1))
        : LiveCardWay(
          from: LiveCardPose(x: -11 * z, y: (16 + up * 15) * z, sx: 0.8, sy: 0.8),
          to: LiveCardPose(y: -10 * z, sx: 0.94, sy: 0.94),
          move: .spring(response: 0.36, dampingFraction: 0.62).delay(wait + filmLag),
          appear: .easeOut(duration: 0.17).delay(wait + 0.02 + filmLag),
          leave: .easeIn(duration: 0.11).delay(filmLag + (up == 0 ? 0.02 : 0)))
      let step = spot == 3 ? moment.steps.before : spot == 2 ? moment.steps.gone : moment.steps.now
      LiveCardStepRow(line: text.line(step), isCurrent: spot < 2, born: moment.born, z: z)
        .modifier(
          LiveCardSlot(
            isOn: isOn, isLeaving: isLeaving, beat: moment.beat, way: way, home: home,
            strength: spot == 0 ? 1 : spot == 3 && step != nil ? 0.5 : 0)
        )
        .accessibilityHidden(spot != 0)
        .put(0, 0, z)
    }
  }

  @ViewBuilder private var work: some View {
    let card = card(.work)
    Text(verbatim: card.title)
      .font(.system(size: 13.5 * z, weight: .semibold))
      .foregroundStyle(Color(hex: "#dde4ed"))
      .contentTransition(.identity)
      .frame(width: (card.began == nil ? 265 : 204) * z, alignment: .leading)
      .modifier(slot(.work, .shows(late, over: 0.2)))
      .put(126, -34, z)
    ZStack {
      if let began = card.began {
        Text(began, style: .timer)
          .font(.system(size: 13 * z, weight: .medium).monospacedDigit())
          .multilineTextAlignment(.trailing)
          .foregroundStyle(LiveCardInk.blue)
          .frame(width: 110 * z, alignment: .trailing)
          .modifier(LiveCardWakes())
      }
    }
    .modifier(slot(.work, .shows(0.25, over: 0.25)))
    .put(rightEdge, -34, z, .trailing)
  }

  @ViewBuilder private var lost: some View {
    // A name can be anything: "Studio", or a server's whole address. A long one takes two lines.
    let host = card(.lost).host ?? text.yourDevices
    let isShort = LiveCardType.isOneLine(host, 19 * 0.78, within: 227, z: z)
    note(text.cannotConnectTo, Color(hex: "#d0c3ff"), width: 227)
      .modifier(slot(.lost, .turns(late))).put(164, isShort ? -13.2 : -21.2, z)
    heading(host, isShort ? 19 : 16, width: 227, lines: isShort ? 1 : 2)
      .modifier(slot(.lost, .turns(late + 0.096))).put(164, isShort ? 11.8 : 11.3, z)
  }

  @ViewBuilder private var many: some View {
    let card = card(.many)
    Text(verbatim: "\(card.count ?? card.rows.count) \(text.chats)")
      .font(.system(size: 13.5 * z, weight: .semibold))
      .foregroundStyle(Color(hex: "#dde4ed"))
      .contentTransition(.identity)
      .frame(width: 108 * z)
      .modifier(slot(.many, .turns(late)))
      .put(60, 45, z, .center)
    let shown = moment.now.rows
    let before = moment.was.rows
    let places = Self.places(shown.isEmpty ? before.count : shown.count, isIsland: isIsland)
    ForEach(0..<4, id: \.self) { index in
      let other = index < shown.count ? shown[index] : index < before.count ? before[index] : nil
      LiveCardOtherView(
        other: other, status: text.status(other), icon: text.line(other?.step).icon, index: index,
        place: index < places.count ? places[index] : Self.places(4, isIsland: isIsland)[index],
        isOn: index < shown.count, isLeaving: index < before.count, moment: moment, z: z)
    }
  }

  /// One row for each chat. In an open island they fit between the camera and where iOS cuts it off.
  static func places(_ count: Int, isIsland: Bool) -> [CGRect] {
    let rows = min(count, 4)
    let height: CGFloat =
      isIsland ? rows == 4 ? 23 : rows == 3 ? 31 : 44 : rows == 4 ? 30 : rows == 3 ? 41 : 48
    let gap: CGFloat = rows == 4 ? isIsland ? 3 : 4 : isIsland ? 4 : 5
    let middle: CGFloat = isIsland ? rows == 4 ? 5 : 4 : 0
    return (0..<rows).map {
      CGRect(
        x: 126, y: (CGFloat($0) - CGFloat(rows - 1) / 2) * (height + gap) + middle,
        width: 265, height: height)
    }
  }

  @ViewBuilder private var approve: some View {
    let card = card(.approve)
    let isCommand = card.requestKind == "command"
    let asked = LiveCardLayout.command(card)
    let isShort = LiveCardLayout.isShortRequest(card, z: z)
    let lines = isShort ? 1 : LiveCardLayout.commandLines(card, isIsland: isIsland, z: z)
    let buttons = LiveCardLayout.buttons(
      .approve, isTall: LiveCardLayout.isTall(card, isIsland: isIsland, z: z))
    let tall = LiveCardLayout.height(isShort ? 14.5 : 12, lines: lines)
    let middle = buttons - LiveCardLayout.half - (isShort ? 15 : 12) - tall / 2
    let size: CGFloat = isShort ? 19 : 17
    heading(text.request(card.requestKind), size)
      .modifier(slot(.approve, .turns(late)))
      .put(
        126, middle - tall / 2 - (isShort ? 14 : 9) - LiveCardLayout.height(size) / 2, z)
    HStack(spacing: 6 * z) {
      if isCommand, isShort { LiveCardIcon(character: LiveCardIcon.command, size: 17 * z) }
      Text(verbatim: asked)
        .font(
          .system(
            size: (isShort ? 14.5 : 12) * z, weight: .medium,
            design: isCommand ? .monospaced : .default)
        )
        .lineLimit(lines)
        .truncationMode(.middle)
        .contentTransition(.identity)
        .privacySensitive()
    }
    .foregroundStyle(Color(hex: "#ffcf84"))
    .frame(width: 265 * z, height: Self.room * z, alignment: .leading)
    .modifier(slot(.approve, .turns(late + 0.096, out: 0.024)))
    .put(126, middle, z)
    button(text.deny, Color(hex: "#fcfcff"), .approve, at: late + 0.406, width: 108)
      .put(180, buttons, z, .center)
    button(text.approve, Color(hex: "#271807"), .approve, at: late + 0.406, width: 149)
      .put(316.5, buttons, z, .center)
  }

  @ViewBuilder private var ask: some View {
    let card = card(.ask)
    let question = card.detail ?? card.title
    let isShort = LiveCardLayout.isShortQuestion(card, z: z)
    let pair = LiveCardChoices.pair(card)
    let buttons = LiveCardLayout.buttons(.ask, isTall: !isShort)
    let tall = LiveCardLayout.height(isShort ? 18 : 16, lines: isShort ? 1 : 2)
    heading(question, isShort ? 18 : 16, lines: isShort ? 1 : 2)
      .privacySensitive()
      .modifier(slot(.ask, .turns(late)))
      .put(126, buttons - LiveCardLayout.half - 14.5 - tall / 2, z)
    button(pair?.0 ?? "", Color(hex: "#e0e0ff"), .ask, at: 0.722, width: 119)
      .put(LiveCardChoices.first.midX, buttons, z, .center)
    button(pair?.1 ?? "", Color(hex: "#e0e0ff"), .ask, at: 0.858, width: 138)
      .put(LiveCardChoices.second.midX, buttons, z, .center)
    button(pair == nil ? text.answer : "", Color(hex: "#e0e0ff"), .ask, at: 0.722, width: 265)
      .put(258.5, buttons, z, .center)
  }

  /// The box of ink below it belongs to the film. A tap anywhere opens the chat, where you type it.
  private var secret: some View {
    heading(text.status(card(.secret)), 20)
      .modifier(slot(.secret, .turns(late))).put(124.6, -31.5, z)
  }

  @ViewBuilder private var failed: some View {
    let card = card(.failed)
    heading(card.title).modifier(slot(.failed, .turns(late))).put(126, -39.3, z)
    note(card.detail ?? text.failed, Color(hex: "#ffc1bc"), width: 265)
      .privacySensitive()
      .modifier(slot(.failed, .turns(late + 0.096, out: 0.024))).put(126, -13.3, z)
    button(text.tryAgain, Color(hex: "#2b0a07"), .failed, at: 0.944, width: 164).put(236.5, 27, z)
  }

  @ViewBuilder private var done: some View {
    let card = card(.done)
    let said = card.detail ?? text.done
    let isShort = LiveCardType.isOneLine(said, 15, .regular, within: 265, z: z)
    heading(card.title).modifier(slot(.done, .lands(late)))
      .put(126, isShort ? -12 : -22, z)
    note(said, LiveCardInk.quiet, lines: isShort ? 1 : 2)
      .privacySensitive()
      .modifier(slot(.done, .lands(late + 0.102))).put(126, isShort ? 14 : 13, z)
  }
}

/// The parts of the card that react to a finger. Everything else opens the chat.
@available(iOS 18.0, *)
private struct LiveCardButtons: View {
  let card: LiveCard
  let text: LiveCardText
  let z: CGFloat
  let isIsland: Bool

  private func button(_ answer: String, _ label: String, _ place: CGRect) -> some View {
    Button(
      intent: LiveCardIntent(
        environmentId: card.environmentId, threadId: card.requestThreadId ?? card.threadId,
        requestId: card.requestId ?? "", answer: answer)
    ) {
      Color.white.opacity(0.001).frame(width: place.width * z, height: place.height * z)
    }
    .buttonStyle(.plain)
    .accessibilityLabel(Text(verbatim: label))
    .put(place.midX, place.minY, z, .center)
  }

  /// iOS lets a button catch a finger 20 pt away, so a tap on the command above "Approve" would
  /// approve it. A link lies over everything but the buttons and takes those taps to the chat.
  @ViewBuilder private func opensChat(above top: CGFloat) -> some View {
    if let url = card.url {
      let height = canvas.height / 2 + top - 4
      let areas = [
        CGRect(x: 0, y: 0, width: canvas.width, height: height),
        CGRect(x: 0, y: height, width: 118, height: canvas.height - height),
      ]
      ForEach(areas, id: \.minY) { area in
        Link(destination: url) {
          Color.white.opacity(0.001).frame(width: area.width * z, height: area.height * z)
        }
        .accessibilityHidden(true)
        .offset(x: area.minX * z, y: area.minY * z)
      }
    }
  }

  var body: some View {
    let middle = LiveCardLayout.buttons(
      card.scene, isTall: LiveCardLayout.isTall(card, isIsland: isIsland, z: z))
    ZStack(alignment: .topLeading) {
      // A request of a kind this app cannot answer opens the chat instead.
      if card.scene == .approve, card.requestId != nil, card.requestKind != nil {
        opensChat(above: middle - 23)
        button("deny", text.deny, CGRect(x: 126, y: middle, width: 108, height: 46))
        button("approve", text.approve, CGRect(x: 242, y: middle, width: 149, height: 46))
      }
      if card.scene == .ask, let pair = LiveCardChoices.pair(card) {
        opensChat(above: middle - 22)
        button("choice:0", pair.0, LiveCardChoices.first.offsetBy(dx: 0, dy: middle))
        button("choice:1", pair.1, LiveCardChoices.second.offsetBy(dx: 0, dy: middle))
      }
      if card.scene == .failed {
        opensChat(above: 3)
        button("retry", text.tryAgain, CGRect(x: 126, y: 27, width: 265, height: 48))
      }
      if card.scene == .many {
        let places = LiveCardWords.places(card.rows.count, isIsland: isIsland)
        ForEach(Array(zip(places, card.rows).enumerated()), id: \.offset) { _, item in
          if let url = item.1.url {
            Link(destination: url) {
              Color.white.opacity(0.001)
                .frame(width: item.0.width * z, height: item.0.height * z)
            }
            .accessibilityLabel(Text(verbatim: "\(item.1.title), \(text.status(item.1))"))
            .put(item.0.midX, item.0.minY, z, .center)
          }
        }
      }
    }
    .transition(.identity)
    .frame(width: canvas.width * z, height: canvas.height * z, alignment: .topLeading)
  }
}

@available(iOS 18.0, *)
struct LiveCardView: View {
  static let width = canvas.width
  static let aspectRatio = canvas.width / canvas.height

  let moment: LiveCardMoment
  let text: LiveCardText
  let z: CGFloat
  var isIsland = false

  var body: some View {
    let request = moment.film.request(in: moment)
    ZStack(alignment: .topLeading) {
      LiveCardFilmView(
        film: moment.film,
        isTall: request.map { LiveCardLayout.isTall($0, isIsland: isIsland, z: z) } ?? false,
        height: canvas.height * z, born: moment.born)
      LiveCardWords(moment: moment, text: text, z: z, isIsland: isIsland)
      LiveCardButtons(card: moment.now, text: text, z: z, isIsland: isIsland)
    }
    .frame(width: canvas.width * z, height: canvas.height * z, alignment: .topLeading)
    .foregroundStyle(.white)
    .lineLimit(1)
  }
}

// MARK: - The closed island

@available(iOS 18.0, *)
struct LiveCardDog: View {
  let moment: LiveCardMoment
  let height: CGFloat
  /// iOS also draws the smallest island while nobody sees it, so its clock stops by itself.
  var isBrief = false

  var body: some View {
    LiveCardFilmView(
      film: moment.film, height: height, born: moment.born, size: isBrief ? .dogForTenSeconds : .dog)
  }
}

/// The right end of the island: the time while it works, or one symbol. The width never changes,
/// because that would close an island someone opened by hand.
@available(iOS 18.0, *)
struct LiveCardSign: View {
  static let width: CGFloat = 45

  let moment: LiveCardMoment
  let text: LiveCardText

  private func slot(_ scene: LiveCard.Scene) -> LiveCardSlot {
    let at = min(max(moment.film.late, 0.11), 0.45)
    // A failure drops in, like the dog's badge. The others hop up.
    let from =
      scene == .failed
      ? LiveCardPose(y: -6, sx: 0.8, sy: 0.8) : LiveCardPose(y: 5, sx: 0.4, sy: 0.4)
    return LiveCardSlot(
      isOn: moment.now.scene == scene, isLeaving: moment.was.scene == scene, beat: moment.beat,
      way: LiveCardWay(
        from: from, to: LiveCardPose(y: 3, sx: 0.6, sy: 0.6),
        move: .spring(response: 0.3, dampingFraction: 0.48).delay(at + filmLag),
        appear: .easeOut(duration: 0.08).delay(at + filmLag),
        leave: .easeIn(duration: 0.1).delay(max(0, at - 0.13) + filmLag), anchor: .center))
  }

  private func symbol(_ character: String, _ scene: LiveCard.Scene) -> some View {
    LiveCardIcon(character: character, size: 21)
      .foregroundStyle(LiveCardInk.tone(scene)).modifier(slot(scene))
      // An empty slot is one point wide. A fixed size keeps a symbol from sliding in from there.
      .frame(width: 21, height: 21).padding(.trailing, 5)
  }

  var body: some View {
    let worked = moment.now.scene == .work ? moment.now : moment.was
    ZStack(alignment: .trailing) {
      ZStack {
        if let began = worked.began {
          Text(
            .currentDate,
            format: .timer(
              countingUpIn: began..<Date.distantFuture, maxPrecision: .seconds(1))
          )
          .font(.system(size: 14, weight: .semibold).monospacedDigit())
          // Past an hour the time is wider than its room.
          .lineLimit(1).minimumScaleFactor(0.6)
          .multilineTextAlignment(.trailing)
          .contentTransition(.identity)
        } else {
          LiveCardIcon(character: "M", size: 21).padding(.trailing, 3)
        }
      }
      .frame(width: Self.width - 3, alignment: .trailing)
      .foregroundStyle(LiveCardInk.blue).modifier(slot(.work))
      .frame(width: Self.width - 3).padding(.trailing, 3)
      symbol("M", .many)
      symbol("L", .lost)
      symbol("Y", .approve)
      symbol("Q", .ask)
      symbol("K", .secret)
      symbol("F", .failed)
      symbol("X", .done)
    }
    .frame(width: Self.width, alignment: .trailing)
    .accessibilityElement(children: .ignore)
    .accessibilityLabel(Text(verbatim: "\(moment.now.title), \(text.status(moment.now))"))
  }
}

// MARK: - Everywhere else

/// The card in plain words, for a watch, a car, and iOS 17.
struct LiveCardPlainView: View {
  let card: LiveCard
  let text: LiveCardText
  var isSmall = false

  var body: some View {
    HStack(alignment: .firstTextBaseline, spacing: 7) {
      VStack(alignment: .leading, spacing: 2) {
        Text(verbatim: card.title).font(.system(size: isSmall ? 13 : 16, weight: .semibold))
        Text(verbatim: card.scene == .work ? text.line(card.step).doing : text.status(card))
          .font(.system(size: isSmall ? 12 : 14, weight: .medium))
          .foregroundStyle(LiveCardInk.tone(card.scene))
        if !isSmall, card.scene != .work, let detail = card.detail {
          Text(verbatim: detail).font(.system(size: 14)).foregroundStyle(.secondary).lineLimit(2)
            .privacySensitive()
        }
      }
      .lineLimit(1)
      Spacer(minLength: 6)
      if card.scene == .work, let began = card.began {
        Text(began, style: .timer).font(.system(size: isSmall ? 12 : 14).monospacedDigit())
          .multilineTextAlignment(.trailing).foregroundStyle(.secondary)
          .frame(maxWidth: 64, alignment: .trailing)
      }
    }
    .padding(isSmall ? 10 : 16)
  }
}
