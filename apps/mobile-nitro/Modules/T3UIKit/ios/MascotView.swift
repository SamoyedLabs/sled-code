import UIKit

/// apps/mobile's MascotMark, animated by Core Animation so the header costs JavaScript nothing.
final class MascotView: UIView {
  static let size: CGFloat = 32
  private static let dogSize = size * 0.9375
  private static let eyes: [(name: String, frame: CGRect)] = [
    ("eye-left", CGRect(x: 0.370016, y: 0.421053, width: 0.098086, height: 0.129187)),
    ("eye-right", CGRect(x: 0.616427, y: 0.377193, width: 0.094099, height: 0.117225)),
  ]

  /// `sleeping`, `working`, `attention`, `error` or `offline`.
  var activity = "sleeping" { didSet { if activity != oldValue { restart() } } }
  /// Changes when a run finishes, which makes a sleeping dog hop once.
  var completionKey: String? {
    didSet { if let completionKey, completionKey != oldValue { celebrate() } }
  }

  private let dog = CALayer()
  private let leftEar = MascotView.part("ear-left", pivot: CGPoint(x: 0.30303, y: 0.342903))
  private let rightEar = MascotView.part("ear-right", pivot: CGPoint(x: 0.69059, y: 0.287879))
  private let closedMouth = MascotView.part("closed-mouth")
  private let closedEyes = MascotView.part("closed")
  private let tongue = MascotView.part("tongue")
  private let pant = MascotView.part("pant-mouth", pivot: CGPoint(x: 0.61, y: 0.64))
  private let openEyes: [CALayer]
  /// What floats beside the dog: Zs, a speech bubble or exclamation marks.
  private let extras = UIView()

  init() {
    let size = Self.size
    let dogSize = Self.dogSize
    openEyes = Self.eyes.map { name, frame in
      let eye = CALayer()
      eye.contents = Self.image(name)
      eye.frame = CGRect(
        x: frame.minX * dogSize, y: frame.minY * dogSize,
        width: frame.width * dogSize, height: frame.height * dogSize)
      return eye
    }
    super.init(frame: CGRect(x: 0, y: 0, width: size * 1.25, height: size))
    isUserInteractionEnabled = false
    dog.frame = CGRect(x: 0, y: size - dogSize, width: dogSize, height: dogSize)
    let layers =
      [leftEar, rightEar, Self.part("fur"), closedMouth] + openEyes + [closedEyes, tongue, pant]
    layers.forEach(dog.addSublayer)
    layer.addSublayer(dog)
    extras.frame = bounds
    addSubview(extras)
    let center = NotificationCenter.default
    for name in [
      UIApplication.willEnterForegroundNotification,
      UIAccessibility.reduceMotionStatusDidChangeNotification,
    ] {
      center.addObserver(self, selector: #selector(restart), name: name, object: nil)
    }
    restart()
  }

  required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

  override var intrinsicContentSize: CGSize { CGSize(width: Self.size * 1.25, height: Self.size) }

  /// Core Animation drops a layer's animations when it leaves the window.
  override func didMoveToWindow() {
    super.didMoveToWindow()
    if window != nil { restart() }
  }

  private static func image(_ name: String) -> CGImage? {
    #if DEBUG
    UIImage(named: "MascotDev/\(name)")?.cgImage
    #else
    UIImage(named: "Mascot/\(name)")?.cgImage
    #endif
  }

  private static func part(_ name: String, pivot: CGPoint = CGPoint(x: 0.5, y: 0.5)) -> CALayer {
    let part = CALayer()
    part.contents = image(name)
    part.contentsGravity = .resizeAspect
    part.anchorPoint = pivot
    part.bounds = CGRect(x: 0, y: 0, width: dogSize, height: dogSize)
    part.position = CGPoint(x: pivot.x * dogSize, y: pivot.y * dogSize)
    return part
  }

  /// Sets a layer property to `value(0)` and, while the dog moves, repeats it over `duration`.
  private func play(
    _ layer: CALayer, _ keyPath: String, _ duration: Double = 0,
    _ value: (Double) -> Double
  ) {
    layer.setValue(value(0), forKeyPath: keyPath)
    layer.removeAnimation(forKey: keyPath)
    guard duration > 0, !UIAccessibility.isReduceMotionEnabled else { return }
    let animation = CAKeyframeAnimation(keyPath: keyPath)
    animation.values = (0...60).map { value(Double($0) / 60) }
    animation.calculationMode = .linear
    animation.duration = duration
    animation.repeatCount = .infinity
    layer.add(animation, forKey: keyPath)
  }

  @objc private func restart() {
    CATransaction.begin()
    CATransaction.setDisableActions(true)
    defer { CATransaction.commit() }
    let size = Double(Self.dogSize)
    let turn = 2 * Double.pi
    let degrees = Double.pi / 180
    let sleeping = activity == "sleeping"
    let attention = activity == "attention"
    let working = activity == "working"
    let error = activity == "error"

    dog.opacity = activity == "offline" ? 0.5 : 1
    play(dog, "transform.translation.y", sleeping ? 3.2 : attention ? 1.2 : 0) { p in
      sleeping
        ? size * (0.01 - sin(p * turn) * 0.015)
        : attention ? -0.015 * size * (1 - cos(p * turn)) : 0
    }
    play(dog, "transform.rotation.z", attention ? 1.2 : working ? 4.8 : 0) { p in
      let angle =
        attention
        ? -3 * cos(p * turn) : working ? sin(p * turn) * 1.5 : error ? -8 : sleeping ? 8 : 0
      return angle * degrees
    }
    play(dog, "transform.scale.y", sleeping ? 3.2 : 0) { p in
      sleeping ? 1 + sin(p * turn) * 0.02 : 1
    }
    play(leftEar, "transform.rotation.z", attention ? 1.2 : 0) { p in
      (attention ? -1 - cos(p * turn) * 13 : sleeping ? -9 : error ? -16 : 0) * degrees
    }
    play(rightEar, "transform.rotation.z", attention ? 1.2 : working ? 3 : 0) { p in
      let angle =
        attention
        ? 1 + cos(p * turn) * 13 : sleeping ? 9 : error ? 16 : working ? sin(p * turn) * 7 : 0
      return angle * degrees
    }
    for eye in openEyes {
      eye.opacity = sleeping ? 0 : 1
      play(eye, "transform.translation.x", working ? 3 : 0) { p in
        working ? sin(p * turn) * size * 0.016 : 0
      }
      play(eye, "transform.scale.y", working || attention ? 3 : 0) { p in
        error ? 0.8 : p > 0.44 && p < 0.52 ? min(1, abs(p - 0.48) / 0.04) : 1
      }
    }
    closedEyes.opacity = sleeping ? 1 : 0
    tongue.opacity = 0
    closedMouth.opacity = attention ? 0 : 1
    pant.opacity = attention ? 1 : 0
    play(pant, "transform.translation.y", attention ? 0.6 : 0) { p in
      attention ? (1 - cos(p * turn)) * size * 0.005 : 0
    }
    play(pant, "transform.scale.y", attention ? 0.6 : 0) { p in 1.015 - cos(p * turn) * 0.115 }

    extras.subviews.forEach { $0.removeFromSuperview() }
    if sleeping { addSleepLetters() }
    if working { addSpeechBubble() }
    if attention { addExclamationMarks() }
  }

  private func addText(_ text: String, fontSize: CGFloat, color: UIColor) -> UILabel {
    let label = UILabel()
    label.text = text
    label.font = .systemFont(ofSize: fontSize, weight: .bold)
    label.textColor = color
    label.sizeToFit()
    extras.addSubview(label)
    return label
  }

  private func addSleepLetters() {
    let size = Self.size
    let moves = !UIAccessibility.isReduceMotionEnabled
    for index in 0..<3 {
      let step = CGFloat(index)
      let letter = addText(
        index == 2 ? "Z" : "z", fontSize: size * (0.23 + step * 0.035), color: .secondaryLabel)
      letter.frame.origin = CGPoint(
        x: size * (0.8375 + step * 0.125), y: size * (0.33 - step * 0.205))
      guard moves else { continue }
      let phase = { (p: Double) -> Double in
        (p - Double(index) * 0.21875 + 1).truncatingRemainder(dividingBy: 1)
      }
      play(letter.layer, "opacity", 3.2) { p in
        let q = phase(p)
        if q < 0.15 || q >= 0.9 { return 0 }
        return q < 0.28 ? (q - 0.15) / 0.13 : q < 0.65 ? 1 : (0.9 - q) / 0.25
      }
      play(letter.layer, "transform.translation.y", 3.2) { p in
        Double(size) * (0.03 - phase(p) * 0.16)
      }
      play(letter.layer, "transform.scale", 3.2) { p in 0.8 + phase(p) * 0.35 }
    }
  }

  private func addSpeechBubble() {
    let size = Self.size
    let bubble = UIImageView(image: UIImage(named: "Mascot/speech-bubble"))
    bubble.frame = CGRect(
      x: size * 1.26 - size * 0.64, y: -size * 0.04, width: size * 0.64, height: size * 0.533333)
    extras.addSubview(bubble)
    let dot = size * 0.055
    for index in 0..<3 {
      let view = UIView(
        frame: CGRect(
          x: bubble.bounds.midX + CGFloat(index - 1) * dot * 2 - dot / 2,
          y: bubble.bounds.height * 0.36 - dot / 2, width: dot, height: dot))
      view.layer.cornerRadius = dot / 2
      view.backgroundColor = UIColor(red: 0.278, green: 0.333, blue: 0.412, alpha: 1)
      bubble.addSubview(view)
      guard !UIAccessibility.isReduceMotionEnabled else { continue }
      let pulse = { (p: Double) -> Double in
        let q = (p - Double(index) * 0.116667 + 1).truncatingRemainder(dividingBy: 1)
        return q < 0.5 ? sin(q * 2 * .pi) : 0
      }
      play(view.layer, "opacity", 1.2) { 0.4 + pulse($0) * 0.6 }
      play(view.layer, "transform.translation.y", 1.2) { -pulse($0) * Double(size) * 0.0165 }
    }
  }

  private func addExclamationMarks() {
    let size = Self.size
    let color = UIColor { traits in
      traits.userInterfaceStyle == .dark
        ? UIColor(red: 0.91, green: 0.737, blue: 0.4, alpha: 1)
        : UIColor(red: 0.549, green: 0.361, blue: 0.071, alpha: 1)
    }
    for (fontSize, x, y, angle) in [(0.46, 0.84, -0.04, -9.0), (0.34, 1.12, -0.07, 9.0)] {
      let mark = addText("!", fontSize: size * fontSize, color: color)
      mark.frame.origin = CGPoint(x: size * x, y: size * y)
      mark.transform = CGAffineTransform(rotationAngle: angle * .pi / 180)
    }
    play(extras.layer, "transform.translation.y", 1.2) { p in
      -(1 - cos(p * 2 * .pi)) / 2 * Double(size) * 0.025
    }
  }

  private func celebrate() {
    guard activity == "sleeping", window != nil, !UIAccessibility.isReduceMotionEnabled else {
      return
    }
    func once(_ layer: CALayer, _ keyPath: String, _ values: [Double], _ times: [NSNumber]) {
      let animation = CAKeyframeAnimation(keyPath: keyPath)
      animation.values = values
      animation.keyTimes = times
      animation.duration = 0.85
      layer.add(animation, forKey: "celebrate.\(keyPath)")
    }
    let size = Double(Self.dogSize)
    once(
      dog, "position.y",
      [0, 0.025, -0.095, 0, 0].map { Double(dog.position.y) + $0 * size },
      [0, 0.15, 0.45, 0.8, 1])
    for eye in openEyes { once(eye, "opacity", [1, 1], [0, 1]) }
    once(closedEyes, "opacity", [0, 0], [0, 1])
    once(tongue, "opacity", [0, 0, 1, 1, 0, 0], [0, 0.49, 0.5, 0.85, 0.86, 1])
  }
}
