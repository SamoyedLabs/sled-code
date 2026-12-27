import UIKit

/// apps/mobile's StartupSplash. Core Animation runs it, so JavaScript starting up can't stall it.
final class StartupSplash: UIView, CAAnimationDelegate {
  private static let size: CGFloat = 200
  private static let duration = 1.08
  #if DEBUG
  private static let folder = "StartupDev"
  #else
  private static let folder = "Startup"
  #endif

  private let dog = CALayer()

  init(frame: CGRect, background: UIColor?) {
    super.init(frame: frame)
    backgroundColor = background
    isUserInteractionEnabled = false
    accessibilityElementsHidden = true
    autoresizingMask = [.flexibleWidth, .flexibleHeight]
    dog.bounds = CGRect(x: 0, y: 0, width: Self.size, height: Self.size)
    layer.addSublayer(dog)

    let leftEar = add("ear-left", CGPoint(x: 0.30303, y: 0.342903))
    let rightEar = add("ear-right", CGPoint(x: 0.69059, y: 0.287879))
    add("fur")
    let tongue = add("tongue", CGPoint(x: 0.622807, y: 0.633174))
    tongue.opacity = 0
    add("mouth")
    let nose = add("nose", CGPoint(x: 0.606061, y: 0.555024))
    let eyes = [
      add("eye-left", CGPoint(x: 0.419059, y: 0.485646)),
      add("eye-right", CGPoint(x: 0.663477, y: 0.435805)),
    ]

    let reduced = UIAccessibility.isReduceMotionEnabled
    let fade = CAKeyframeAnimation(keyPath: "opacity")
    fade.values = [1, 1, 0]
    fade.keyTimes = [0, NSNumber(value: reduced ? 0 : 880.0 / 1080), 1]
    fade.duration = reduced ? 0.12 : Self.duration
    fade.isRemovedOnCompletion = false
    fade.fillMode = .forwards
    fade.delegate = self
    layer.add(fade, forKey: "fade")
    if reduced { return }

    let bounce: [Double] = [0, 90, 230, 360, 440]
    move(dog, "transform.translation.y", bounce, [0, 6.25, -11.72, 1.56, 0])
    let settle = bounce + [880, 1080]
    move(dog, "transform.scale.x", settle, [1, 1.035, 0.98, 1.015, 1, 1, 1.06])
    move(dog, "transform.scale.y", settle, [1, 0.965, 1.025, 0.985, 1, 1, 1.06])
    let degrees = Double.pi / 180
    move(
      leftEar, "transform.rotation.z", [100, 250, 450, 500, 560, 700],
      [0, -12, 0, 0, -7, 0].map { $0 * degrees })
    move(
      rightEar, "transform.rotation.z", [120, 270, 470, 500, 560, 700],
      [0, 12, 0, 0, 7, 0].map { $0 * degrees })
    for eye in eyes { move(eye, "transform.scale.y", [30, 90, 180], [1, 0.06, 1]) }
    let sniff: [Double] = [420, 470, 520, 570, 620]
    move(nose, "transform.translation.y", sniff, [0, -0.98, 0, -0.98, 0])
    move(nose, "transform.scale", sniff, [1, 1.05, 1, 1.05, 1])
    let lick: [Double] = [620, 720, 800, 880]
    move(tongue, "opacity", lick, [0, 1, 1, 0])
    move(tongue, "transform.scale.y", lick, [0.01, 1, 1, 0.01])
  }

  required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

  override func layoutSubviews() {
    super.layoutSubviews()
    CATransaction.begin()
    CATransaction.setDisableActions(true)
    dog.position = CGPoint(x: bounds.midX, y: bounds.midY)
    CATransaction.commit()
  }

  func animationDidStop(_ animation: CAAnimation, finished: Bool) { removeFromSuperview() }

  @discardableResult
  private func add(_ name: String, _ pivot: CGPoint = CGPoint(x: 0.5, y: 0.5)) -> CALayer {
    let part = CALayer()
    part.contents = UIImage(named: "\(Self.folder)/\(name)")?.cgImage
    part.contentsGravity = .resizeAspect
    part.anchorPoint = pivot
    part.frame = dog.bounds
    dog.addSublayer(part)
    return part
  }

  /// Holds the first and last value outside `times`, which are milliseconds.
  private func move(_ layer: CALayer, _ keyPath: String, _ times: [Double], _ values: [Double]) {
    let animation = CAKeyframeAnimation(keyPath: keyPath)
    animation.values = [values[0]] + values + [values[values.count - 1]]
    animation.keyTimes = ([0] + times + [1080]).map { NSNumber(value: $0 / 1080) }
    animation.duration = Self.duration
    layer.add(animation, forKey: keyPath)
  }
}
