import ImageIO
import Intents
import UIKit
import UserNotifications

/// Puts the project's or bot's icon where a messaging app shows the sender, so iOS badges it with the app's own.
final class NotificationService: UNNotificationServiceExtension {
  override func didReceive(
    _ request: UNNotificationRequest,
    withContentHandler contentHandler: @escaping (UNNotificationContent) -> Void
  ) {
    let content = request.content
    contentHandler(withIcon(content) ?? content)
  }
}

private enum Status: String {
  case approval, input, completed, failed

  var color: UIColor {
    switch self {
    case .approval: .systemOrange
    case .input: .systemIndigo
    case .completed: .systemGreen
    case .failed: .systemRed
    }
  }
}

private func withIcon(_ content: UNNotificationContent) -> UNNotificationContent? {
  guard let data = content.userInfo["body"] as? [String: Any] else { return nil }
  let status = (data["status"] as? String).flatMap(Status.init(rawValue:))
  guard let picture = Icon.saved(for: data)?.picture() ?? Icon.sent(with: data)?.picture(),
    let png = status.map({ Icon.mark(picture, with: $0.color) }) ?? picture.pngData()
  else { return nil }

  let conversation = data["threadId"] as? String ?? content.threadIdentifier
  let sender = INPerson(
    personHandle: INPersonHandle(value: conversation, type: .unknown),
    nameComponents: nil,
    displayName: content.title,
    image: INImage(imageData: png),
    contactIdentifier: nil,
    customIdentifier: conversation
  )
  let intent = INSendMessageIntent(
    recipients: nil,
    outgoingMessageType: .outgoingMessageText,
    content: content.body,
    speakableGroupName: nil,
    conversationIdentifier: conversation,
    serviceName: nil,
    sender: sender,
    attachments: nil
  )
  return try? content.updating(from: intent)
}

private struct Icon: Decodable {
  let image: Data?
  let text: String?
  let symbol: String?
  let color: String?

  private static let side: CGFloat = 180
  private static let bounds = CGRect(x: 0, y: 0, width: side, height: side)

  /// Written by the app: see `createNotificationProjectIcons` in `packages/client-runtime`.
  static func saved(for data: [String: Any]) -> Icon? {
    guard let environmentId = data["environmentId"] as? String,
      let projectId = data["projectId"] as? String,
      let group = Bundle.main.object(forInfoDictionaryKey: "T3AppGroup") as? String,
      let container = FileManager.default.containerURL(
        forSecurityApplicationGroupIdentifier: group)
    else { return nil }
    let name = "\(environmentId).\(projectId)".replacingOccurrences(
      of: "[^A-Za-z0-9._-]", with: "_", options: .regularExpression)
    let file = container.appendingPathComponent("project-icons/\(name).json")
    return (try? Data(contentsOf: file)).flatMap {
      try? JSONDecoder().decode(Icon.self, from: $0)
    }
  }

  /// Covers a project this phone has not loaded, and a bot.
  static func sent(with data: [String: Any]) -> Icon? {
    guard let icon = data["icon"] as? [String: String] else { return nil }
    return Icon(image: nil, text: icon["text"], symbol: icon["symbol"], color: icon["color"])
  }

  func picture() -> UIImage? {
    let background = color.flatMap(UIColor.init(hex:))
    if let image { return Self.draw(image) }
    if let text { return Self.draw(text, on: background) }
    if let symbol { return Self.draw(symbol: symbol, on: background ?? .systemGray) }
    return nil
  }

  private static func render(
    opaque: Bool = true, _ draw: (UIGraphicsImageRendererContext) -> Void
  ) -> UIImage {
    let format = UIGraphicsImageRendererFormat()
    format.scale = 1
    format.opaque = opaque
    return UIGraphicsImageRenderer(bounds: bounds, format: format).image(actions: draw)
  }

  /// iOS crops to the full circle, so the picture shrinks toward the app badge to leave the dot room.
  static func mark(_ picture: UIImage, with color: UIColor) -> Data? {
    let shrunk = CGRect(x: 18, y: 18, width: 160, height: 160)
    let dot = CGRect(x: 19, y: 19, width: 46, height: 46)
    return render(opaque: false) { context in
      context.cgContext.saveGState()
      UIBezierPath(ovalIn: shrunk).addClip()
      picture.draw(in: shrunk)
      context.cgContext.restoreGState()
      context.cgContext.setBlendMode(.clear)
      context.cgContext.fillEllipse(in: dot.insetBy(dx: -7, dy: -7))
      context.cgContext.setBlendMode(.normal)
      color.setFill()
      context.cgContext.fillEllipse(in: dot)
    }.pngData()
  }

  private static func draw(_ text: String, on color: UIColor?) -> UIImage {
    let background = color ?? UIColor(white: 0.95, alpha: 1)
    return render { context in
      background.setFill()
      context.fill(bounds)
      let foreground = background.luminance > 0.55 ? UIColor(white: 0.1, alpha: 1) : .white
      func label(_ size: CGFloat) -> NSAttributedString {
        NSAttributedString(
          string: text,
          attributes: [
            .font: UIFont.systemFont(ofSize: size, weight: .bold), .foregroundColor: foreground,
          ])
      }
      let largest: CGFloat = color == nil ? 96 : 68
      let fitted = largest * min(1, side * 0.56 / max(1, label(largest).size().width))
      let drawn = label(fitted)
      let size = drawn.size()
      drawn.draw(at: CGPoint(x: (side - size.width) / 2, y: (side - size.height) / 2))
    }
  }

  private static func draw(symbol: String, on background: UIColor) -> UIImage? {
    let shape = UIImage(
      systemName: symbol, withConfiguration: UIImage.SymbolConfiguration(pointSize: 76, weight: .semibold))
    return shape.map { shape in
      render { context in
        background.setFill()
        context.fill(bounds)
        shape.withTintColor(.white).draw(
          at: CGPoint(x: (side - shape.size.width) / 2, y: (side - shape.size.height) / 2))
      }
    }
  }

  private static func draw(_ image: Data) -> UIImage? {
    // An extension that decodes a large favicon at full size runs out of memory.
    guard let source = CGImageSourceCreateWithData(image as CFData, nil),
      let thumbnail = CGImageSourceCreateThumbnailAtIndex(
        source, 0,
        [
          kCGImageSourceCreateThumbnailFromImageAlways: true,
          kCGImageSourceCreateThumbnailWithTransform: true,
          kCGImageSourceThumbnailMaxPixelSize: side,
        ] as CFDictionary)
    else { return nil }
    let icon = UIImage(cgImage: thumbnail)
    let look = Look(thumbnail)
    // iOS crops the picture to a circle, so only an icon that fills its square may touch the edges.
    let box = look.fillsSquare ? side : side * 0.68
    let ratio = look.fillsSquare
      ? box / min(icon.size.width, icon.size.height)
      : box / max(icon.size.width, icon.size.height)
    let size = CGSize(width: icon.size.width * ratio, height: icon.size.height * ratio)
    return render { context in
      UIColor(white: look.isPale ? 0.12 : 1, alpha: 1).setFill()
      context.fill(bounds)
      icon.draw(
        in: CGRect(
          x: (side - size.width) / 2, y: (side - size.height) / 2,
          width: size.width, height: size.height))
    }
  }
}

/// What a 16 by 16 copy of an icon says about how to place it.
private struct Look {
  let fillsSquare: Bool
  let isPale: Bool

  init(_ image: CGImage) {
    let side = 16
    var pixels = [UInt8](repeating: 0, count: side * side * 4)
    pixels.withUnsafeMutableBytes { buffer in
      let context = CGContext(
        data: buffer.baseAddress, width: side, height: side, bitsPerComponent: 8,
        bytesPerRow: side * 4, space: CGColorSpaceCreateDeviceRGB(),
        bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)
      context?.draw(image, in: CGRect(x: 0, y: 0, width: side, height: side))
    }
    let alpha = { (x: Int, y: Int) in pixels[(y * side + x) * 4 + 3] }
    let last = side - 1
    fillsSquare = [(0, 0), (last, 0), (0, last), (last, last)].allSatisfy { alpha($0.0, $0.1) > 250 }
    var light = 0.0
    var coverage = 0.0
    for index in stride(from: 0, to: pixels.count, by: 4) {
      light +=
        0.299 * Double(pixels[index]) + 0.587 * Double(pixels[index + 1])
        + 0.114 * Double(pixels[index + 2])
      coverage += Double(pixels[index + 3])
    }
    isPale = coverage > 0 && light / coverage > 0.85
  }
}

extension UIColor {
  fileprivate convenience init?(hex: String) {
    guard hex.count == 7, hex.hasPrefix("#"), let value = Int(hex.dropFirst(), radix: 16) else {
      return nil
    }
    self.init(
      red: CGFloat(value >> 16 & 0xff) / 255, green: CGFloat(value >> 8 & 0xff) / 255,
      blue: CGFloat(value & 0xff) / 255, alpha: 1)
  }

  fileprivate var luminance: CGFloat {
    var (red, green, blue): (CGFloat, CGFloat, CGFloat) = (0, 0, 0)
    getRed(&red, green: &green, blue: &blue, alpha: nil)
    return 0.299 * red + 0.587 * green + 0.114 * blue
  }
}
