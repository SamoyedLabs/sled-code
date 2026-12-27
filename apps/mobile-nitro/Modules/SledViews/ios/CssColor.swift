internal import Foundation
internal import UIKit

/// The CSS colors the app's screens use: hex, `rgb()`, `hsl()` (both with an optional alpha), `black`,
/// `white` and `transparent`. Nil for anything else, `none` and an empty string included.
func cssColor(_ value: String) -> UIColor? {
  let text = value.trimmingCharacters(in: .whitespaces).lowercased()
  switch text {
  case "black": return .black
  case "white": return .white
  case "transparent": return .clear
  default: break
  }
  if text.hasPrefix("#") {
    var hex = String(text.dropFirst())
    if hex.count == 3 || hex.count == 4 { hex = hex.map { "\($0)\($0)" }.joined() }
    if hex.count == 6 { hex += "ff" }
    guard hex.count == 8, let rgba = UInt32(hex, radix: 16) else { return nil }
    return UIColor(
      red: CGFloat((rgba >> 24) & 0xff) / 255, green: CGFloat((rgba >> 16) & 0xff) / 255,
      blue: CGFloat((rgba >> 8) & 0xff) / 255, alpha: CGFloat(rgba & 0xff) / 255)
  }
  guard let open = text.firstIndex(of: "("), text.hasSuffix(")") else { return nil }
  let parts = text[text.index(after: open)..<text.index(before: text.endIndex)]
    .split(whereSeparator: { ", /".contains($0) })
  guard parts.count == 3 || parts.count == 4 else { return nil }
  /// A number, or a percentage of `whole`.
  func component(_ index: Int, whole: Double) -> Double? {
    let part = parts[index]
    guard part.hasSuffix("%") else {
      return Double(part.hasSuffix("deg") ? part.dropLast(3) : part)
    }
    return Double(part.dropLast()).map { $0 / 100 * whole }
  }
  guard let first = component(0, whole: 255),
    let alpha = parts.count == 4 ? component(3, whole: 1) : 1
  else { return nil }
  if text.hasPrefix("rgb") {
    guard let green = component(1, whole: 255), let blue = component(2, whole: 255) else {
      return nil
    }
    return UIColor(red: first / 255, green: green / 255, blue: blue / 255, alpha: alpha)
  }
  guard text.hasPrefix("hsl"), first.isFinite, let saturation = component(1, whole: 1),
    let lightness = component(2, whole: 1)
  else { return nil }
  let hue = (first.truncatingRemainder(dividingBy: 360) + 360).truncatingRemainder(dividingBy: 360)
  func channel(_ offset: Double) -> Double {
    let k = (offset + hue / 30).truncatingRemainder(dividingBy: 12)
    return lightness - saturation * min(lightness, 1 - lightness) * max(-1, min(k - 3, 9 - k, 1))
  }
  return UIColor(red: channel(0), green: channel(8), blue: channel(4), alpha: alpha)
}
