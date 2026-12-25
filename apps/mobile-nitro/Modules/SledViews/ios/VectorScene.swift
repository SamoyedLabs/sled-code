internal import CoreGraphics
internal import Foundation
internal import NitroModules
internal import UIKit

/// The parsed scene of a VectorView; `VectorView.nitro.ts` describes its JSON.
struct VectorScene {
  let viewBox: CGRect?
  let nodes: [VectorNode]

  init(json: String) throws {
    guard let root = try? JSONSerialization.jsonObject(with: Data(json.utf8)) as? [String: Any]
    else { throw RuntimeError("Invalid vector scene") }
    let box = (root["viewBox"] as? [NSNumber])?.map { CGFloat($0.doubleValue) } ?? []
    viewBox =
      box.count == 4 && box[2] > 0 && box[3] > 0
      ? CGRect(x: box[0], y: box[1], width: box[2], height: box[3]) : nil
    nodes = VectorNode.parse(root["nodes"])
  }

  /// SVG's `xMidYMid meet`: the largest viewBox that fits, centered.
  func transform(in size: CGSize) -> CGAffineTransform {
    guard let viewBox else { return .identity }
    let scale = min(size.width / viewBox.width, size.height / viewBox.height)
    return CGAffineTransform(
      a: scale, b: 0, c: 0, d: scale, tx: (size.width - viewBox.width * scale) / 2 - viewBox.minX * scale,
      ty: (size.height - viewBox.height * scale) / 2 - viewBox.minY * scale)
  }

  func contentBounds(_ transform: CGAffineTransform) -> CGRect {
    nodes.reduce(CGRect.null) { $0.union($1.bounds(transform)) }
  }
}

struct VectorNode {
  private enum Content {
    case group(clip: CGPath?, children: [VectorNode])
    case path(VectorPath)
    case image(name: String, frame: CGRect, fits: Bool)
  }

  private let transform: CGAffineTransform
  private let opacity: CGFloat
  private let content: Content

  static func parse(_ json: Any?) -> [VectorNode] {
    (json as? [[String: Any]] ?? []).compactMap(VectorNode.init)
  }

  private init?(_ json: [String: Any]) {
    let matrix = numbers(json["m"])
    transform =
      matrix.count == 6
      ? CGAffineTransform(
        a: matrix[0], b: matrix[1], c: matrix[2], d: matrix[3], tx: matrix[4], ty: matrix[5])
      : .identity
    opacity = min(1, max(0, number(json["o"]) ?? 1))
    switch json["t"] as? String {
    case "g":
      content = .group(
        clip: (json["clip"] as? String).map(SvgPath.parse), children: Self.parse(json["c"]))
    case "p":
      content = .path(VectorPath(json))
    case "i":
      guard let name = json["src"] as? String else { return nil }
      content = .image(
        name: name,
        frame: CGRect(
          x: number(json["x"]) ?? 0, y: number(json["y"]) ?? 0, width: number(json["w"]) ?? 0,
          height: number(json["h"]) ?? 0),
        fits: json["fit"] as? String == "meet")
    default: return nil
    }
  }

  func draw(in context: CGContext, images: [String: UIImage]) {
    guard opacity > 0 else { return }
    context.saveGState()
    defer { context.restoreGState() }
    context.concatenate(transform)
    if case .group(let clip?, _) = content {
      context.addPath(clip)
      context.clip()
    }
    // A layer, so that overlapping parts of the node do not show through each other.
    if opacity < 1 {
      context.setAlpha(opacity)
      context.beginTransparencyLayer(auxiliaryInfo: nil)
    }
    switch content {
    case .group(_, let children):
      for child in children { child.draw(in: context, images: images) }
    case .path(let path):
      path.draw(in: context)
    case .image(let name, let frame, let fits):
      guard let image = images[name], image.size.width > 0, image.size.height > 0 else { break }
      var target = frame
      if fits {
        let scale = min(frame.width / image.size.width, frame.height / image.size.height)
        let size = CGSize(width: image.size.width * scale, height: image.size.height * scale)
        target = CGRect(
          x: frame.midX - size.width / 2, y: frame.midY - size.height / 2, width: size.width,
          height: size.height)
      }
      image.draw(in: target)
    }
    if opacity < 1 { context.endTransparencyLayer() }
  }

  func bounds(_ parent: CGAffineTransform) -> CGRect {
    let transform = transform.concatenating(parent)
    switch content {
    case .group(let clip, let children):
      let inner = children.reduce(CGRect.null) { $0.union($1.bounds(transform)) }
      guard let clip else { return inner }
      return clip.isEmpty
        ? .null : inner.intersection(clip.boundingBoxOfPath.applying(transform))
    case .path(let path): return path.paintedBounds?.applying(transform) ?? .null
    case .image(_, let frame, _): return frame.applying(transform)
    }
  }
}

private struct VectorPath {
  private static let miterLimit: CGFloat = 4

  private let path: CGPath
  private let fill: VectorPaint?
  private let fillRule: CGPathFillRule
  private let stroke: VectorPaint?
  private let width: CGFloat
  private let cap: CGLineCap
  private let join: CGLineJoin
  private let dash: [CGFloat]
  private let dashOffset: CGFloat

  init(_ json: [String: Any]) {
    path = SvgPath.parse(json["d"] as? String ?? "")
    fill = VectorPaint(json["fill"])
    fillRule = json["fillRule"] as? String == "evenodd" ? .evenOdd : .winding
    width = max(0, number(json["width"]) ?? 1)
    stroke = width > 0 ? VectorPaint(json["stroke"]) : nil
    cap =
      switch json["cap"] as? String {
      case "round": .round
      case "square": .square
      default: .butt
      }
    join =
      switch json["join"] as? String {
      case "round": .round
      case "bevel": .bevel
      default: .miter
      }
    let lengths = numbers(json["dash"])
    let isDashed = lengths.allSatisfy { $0 >= 0 } && lengths.contains { $0 > 0 }
    // SVG repeats an odd list, so that gaps and dashes alternate.
    dash = isDashed ? (lengths.count % 2 == 0 ? lengths : lengths + lengths) : []
    dashOffset = number(json["dashOffset"]) ?? 0
  }

  var paintedBounds: CGRect? {
    guard !path.isEmpty else { return nil }
    let reach = stroke == nil ? 0 : width / 2 * (join == .miter ? Self.miterLimit : 1.5)
    return path.boundingBoxOfPath.insetBy(dx: -reach, dy: -reach)
  }

  func draw(in context: CGContext) {
    guard !path.isEmpty else { return }
    let box = path.boundingBoxOfPath
    switch fill {
    case .color(let color)?:
      context.setFillColor(color)
      context.addPath(path)
      context.fillPath(using: fillRule)
    case .gradient(let gradient)?:
      context.saveGState()
      context.addPath(path)
      context.clip(using: fillRule)
      gradient.draw(in: context, box: box)
      context.restoreGState()
    case nil: break
    }
    guard let stroke else { return }
    context.saveGState()
    defer { context.restoreGState() }
    context.setLineWidth(width)
    context.setLineCap(cap)
    context.setLineJoin(join)
    context.setMiterLimit(Self.miterLimit)
    if !dash.isEmpty { context.setLineDash(phase: dashOffset, lengths: dash) }
    context.addPath(path)
    switch stroke {
    case .color(let color):
      context.setStrokeColor(color)
      context.strokePath()
    case .gradient(let gradient):
      context.replacePathWithStrokedPath()
      context.clip()
      gradient.draw(in: context, box: box)
    }
  }
}

private enum VectorPaint {
  case color(CGColor)
  case gradient(VectorGradient)

  init?(_ json: Any?) {
    if let text = json as? String {
      guard let color = cssColor(text) else { return nil }
      self = .color(color.cgColor)
    } else if let object = json as? [String: Any], let gradient = VectorGradient(object) {
      self = .gradient(gradient)
    } else {
      return nil
    }
  }
}

private struct VectorGradient {
  private let start: CGPoint
  private let end: CGPoint
  private let gradient: CGGradient

  init?(_ json: [String: Any]) {
    start = CGPoint(x: number(json["x1"]) ?? 0, y: number(json["y1"]) ?? 0)
    end = CGPoint(x: number(json["x2"]) ?? 1, y: number(json["y2"]) ?? 0)
    var locations: [CGFloat] = []
    var colors: [CGColor] = []
    for case let stop as [Any] in json["stops"] as? [Any] ?? [] where stop.count == 2 {
      guard let offset = number(stop[0]), let color = (stop[1] as? String).flatMap(cssColor) else {
        continue
      }
      // SVG moves a stop that goes back up to the one before it.
      locations.append(min(1, max(locations.last ?? 0, offset)))
      colors.append(color.cgColor)
    }
    guard let first = colors.first else { return nil }
    if colors.count == 1 {
      colors = [first, first]
      locations = [0, 1]
    }
    guard
      let gradient = CGGradient(
        colorsSpace: CGColorSpace(name: CGColorSpace.sRGB), colors: colors as CFArray,
        locations: locations)
    else { return nil }
    self.gradient = gradient
  }

  /// Fills the clip. The points are fractions of the box, which also skews the gradient as SVG does.
  func draw(in context: CGContext, box: CGRect) {
    context.concatenate(
      CGAffineTransform(
        a: max(box.width, 0.001), b: 0, c: 0, d: max(box.height, 0.001), tx: box.minX, ty: box.minY))
    context.drawLinearGradient(
      gradient, start: start, end: end, options: [.drawsBeforeStartLocation, .drawsAfterEndLocation])
  }
}

private func number(_ json: Any?) -> CGFloat? {
  guard let value = (json as? NSNumber)?.doubleValue, value.isFinite else { return nil }
  return CGFloat(value)
}

private func numbers(_ json: Any?) -> [CGFloat] {
  (json as? [Any] ?? []).compactMap(number)
}
