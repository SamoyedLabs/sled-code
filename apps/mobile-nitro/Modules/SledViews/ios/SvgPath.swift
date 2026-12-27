internal import CoreGraphics
internal import Foundation

/// SVG path data as a CGPath. As in browsers, an error ends the path and keeps what came before it.
enum SvgPath {
  static func parse(_ data: String) -> CGPath {
    var scanner = Scanner(bytes: Array(data.utf8))
    let path = CGMutablePath()
    var current = CGPoint.zero
    var start = CGPoint.zero
    // The last control point, for the smooth commands that mirror it.
    var cubic: CGPoint?
    var quadratic: CGPoint?
    var command: UInt8 = 0

    while true {
      if let next = scanner.command() {
        command = next
      } else if scanner.isAtEnd || command == 0 || command | 0x20 == UInt8(ascii: "z") {
        return path
      }
      // A path starts with a move.
      if path.isEmpty, command | 0x20 != UInt8(ascii: "m") { return path }
      let relative = command >= UInt8(ascii: "a")
      let base = relative ? current : .zero
      func point() -> CGPoint? {
        guard let x = scanner.number(), let y = scanner.number() else { return nil }
        return CGPoint(x: base.x + x, y: base.y + y)
      }
      func mirrored(_ control: CGPoint?) -> CGPoint {
        guard let control else { return current }
        return CGPoint(x: 2 * current.x - control.x, y: 2 * current.y - control.y)
      }
      var nextCubic: CGPoint?
      var nextQuadratic: CGPoint?

      switch command | 0x20 {
      case UInt8(ascii: "m"):
        guard let to = point() else { return path }
        path.move(to: to)
        current = to
        start = to
        // More points after a move are lines.
        command = relative ? UInt8(ascii: "l") : UInt8(ascii: "L")
      case UInt8(ascii: "l"):
        guard let to = point() else { return path }
        path.addLine(to: to)
        current = to
      case UInt8(ascii: "h"):
        guard let x = scanner.number() else { return path }
        current.x = base.x + x
        path.addLine(to: current)
      case UInt8(ascii: "v"):
        guard let y = scanner.number() else { return path }
        current.y = base.y + y
        path.addLine(to: current)
      case UInt8(ascii: "c"):
        guard let first = point(), let second = point(), let to = point() else { return path }
        path.addCurve(to: to, control1: first, control2: second)
        nextCubic = second
        current = to
      case UInt8(ascii: "s"):
        guard let second = point(), let to = point() else { return path }
        path.addCurve(to: to, control1: mirrored(cubic), control2: second)
        nextCubic = second
        current = to
      case UInt8(ascii: "q"):
        guard let control = point(), let to = point() else { return path }
        path.addQuadCurve(to: to, control: control)
        nextQuadratic = control
        current = to
      case UInt8(ascii: "t"):
        guard let to = point() else { return path }
        let control = mirrored(quadratic)
        path.addQuadCurve(to: to, control: control)
        nextQuadratic = control
        current = to
      case UInt8(ascii: "a"):
        guard let rx = scanner.number(), let ry = scanner.number(), let turn = scanner.number(),
          let large = scanner.flag(), let sweep = scanner.flag(), let to = point()
        else { return path }
        addArc(
          to: path, from: current, end: to, rx: abs(rx), ry: abs(ry), turn: turn * .pi / 180,
          large: large, sweep: sweep)
        current = to
      case UInt8(ascii: "z"):
        path.closeSubpath()
        current = start
      default:
        return path
      }
      cubic = nextCubic
      quadratic = nextQuadratic
    }
  }

  /// The endpoint-to-center conversion of SVG 2, appendix B.2.4, drawn as cubic curves.
  private static func addArc(
    to path: CGMutablePath, from: CGPoint, end: CGPoint, rx: CGFloat, ry: CGFloat, turn: CGFloat,
    large: Bool, sweep: Bool
  ) {
    if from == end { return }
    guard rx > 0, ry > 0 else {
      path.addLine(to: end)
      return
    }
    let cosine = cos(turn)
    let sine = sin(turn)
    let halfX = (from.x - end.x) / 2
    let halfY = (from.y - end.y) / 2
    let x1 = cosine * halfX + sine * halfY
    let y1 = -sine * halfX + cosine * halfY
    // Radii too small to reach grow until they do.
    let reach = (x1 * x1) / (rx * rx) + (y1 * y1) / (ry * ry)
    let grow = reach > 1 ? sqrt(reach) : 1
    let rx = rx * grow
    let ry = ry * grow
    let spread = rx * rx * y1 * y1 + ry * ry * x1 * x1
    let factor =
      sqrt(max(0, (rx * rx * ry * ry - spread) / spread)) * (large == sweep ? -1 : 1)
    let cx1 = factor * rx * y1 / ry
    let cy1 = -factor * ry * x1 / rx
    let first = atan2((y1 - cy1) / ry, (x1 - cx1) / rx)
    let last = atan2((-y1 - cy1) / ry, (-x1 - cx1) / rx)
    var sweepAngle = last - first
    if sweep, sweepAngle < 0 { sweepAngle += 2 * .pi }
    if !sweep, sweepAngle > 0 { sweepAngle -= 2 * .pi }

    let toPage = CGAffineTransform(
      a: rx * cosine, b: rx * sine, c: -ry * sine, d: ry * cosine,
      tx: cosine * cx1 - sine * cy1 + (from.x + end.x) / 2,
      ty: sine * cx1 + cosine * cy1 + (from.y + end.y) / 2)
    let count = max(1, Int(ceil(abs(sweepAngle) / (.pi / 2) - 1e-6)))
    let step = sweepAngle / CGFloat(count)
    let handle = 4 / 3 * tan(step / 4)
    for index in 0..<count {
      let a = first + step * CGFloat(index)
      let b = a + step
      let control1 = CGPoint(x: cos(a) - handle * sin(a), y: sin(a) + handle * cos(a))
      let control2 = CGPoint(x: cos(b) + handle * sin(b), y: sin(b) - handle * cos(b))
      let to = index == count - 1 ? end : CGPoint(x: cos(b), y: sin(b)).applying(toPage)
      path.addCurve(
        to: to, control1: control1.applying(toPage), control2: control2.applying(toPage))
    }
  }

  private struct Scanner {
    let bytes: [UInt8]
    var index = 0

    var isAtEnd: Bool { index >= bytes.count }

    private mutating func skipSeparators() {
      while index < bytes.count, [0x20, 0x09, 0x0A, 0x0C, 0x0D, 0x2C].contains(bytes[index]) {
        index += 1
      }
    }

    private static func isDigit(_ byte: UInt8) -> Bool { byte >= 0x30 && byte <= 0x39 }

    mutating func command() -> UInt8? {
      skipSeparators()
      guard index < bytes.count else { return nil }
      let letter = bytes[index] | 0x20
      guard letter >= UInt8(ascii: "a"), letter <= UInt8(ascii: "z") else { return nil }
      index += 1
      return bytes[index - 1]
    }

    /// An arc's flag is one digit, and the next number may follow it directly.
    mutating func flag() -> Bool? {
      skipSeparators()
      guard index < bytes.count, bytes[index] == 0x30 || bytes[index] == 0x31 else { return nil }
      index += 1
      return bytes[index - 1] == 0x31
    }

    mutating func number() -> CGFloat? {
      skipSeparators()
      let start = index
      var end = index
      func byte(_ at: Int) -> UInt8? { at < bytes.count ? bytes[at] : nil }
      func skipDigits() -> Bool {
        let first = end
        while let next = byte(end), Self.isDigit(next) { end += 1 }
        return end > first
      }
      if byte(end) == UInt8(ascii: "-") || byte(end) == UInt8(ascii: "+") { end += 1 }
      var hasDigits = skipDigits()
      if byte(end) == UInt8(ascii: ".") {
        end += 1
        hasDigits = skipDigits() || hasDigits
      }
      guard hasDigits else { return nil }
      let mantissa = end
      if let next = byte(end), next | 0x20 == UInt8(ascii: "e") {
        end += 1
        if byte(end) == UInt8(ascii: "-") || byte(end) == UInt8(ascii: "+") { end += 1 }
        if !skipDigits() { end = mantissa }
      }
      guard let value = Double(String(decoding: bytes[start..<end], as: UTF8.self)), value.isFinite
      else { return nil }
      index = end
      return CGFloat(value)
    }
  }
}
