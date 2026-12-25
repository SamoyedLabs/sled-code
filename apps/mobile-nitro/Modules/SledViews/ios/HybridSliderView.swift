internal import NitroModules
internal import NitroUIRenderer
internal import UIKit

final class HybridSliderView: HybridSliderViewSpec {
  typealias AllowedChildrenType = Never

  let view = StepSlider()
  let layoutNode = LayoutNode()
  var parentReference: (any HybridViewSpec)?
  var gestureRecognizers: [any HybridGestureRecognizerSpec] = []

  var minimum: Double = 0 { didSet { view.minimumValue = Float(minimum) } }
  var maximum: Double = 1 { didSet { view.maximumValue = Float(maximum) } }
  var step: Double = 0 { didSet { view.step = Float(step) } }
  var value: Double = 0 { didSet { view.committed = Float(value) } }
  var enabled = true { didSet { view.isEnabled = enabled } }
  var tintColor = "" { didSet { view.minimumTrackTintColor = cssColor(tintColor) } }
  var accessibilityTitle = "" { didSet { view.accessibilityLabel = accessibilityTitle } }
  var accessibilityValueText = "" { didSet { view.accessibilityValue = accessibilityValueText } }

  func setOnCommit(listener: (any Callback<(Double), Void>)?) throws {
    view.onCommit = listener.map { listener in { listener.callAndForget(Double($0)) } }
  }
}

final class StepSlider: UISlider {
  var step: Float = 0
  var onCommit: ((Float) -> Void)?
  /// The range can arrive after the value, and UISlider clamps to the range it has.
  var committed: Float = 0 { didSet { if !isTracking { setNeedsLayout() } } }

  override init(frame: CGRect) {
    super.init(frame: frame)
    addAction(
      UIAction { [weak self] _ in self?.commit() },
      for: [.touchUpInside, .touchUpOutside, .touchCancel])
  }

  required init?(coder: NSCoder) {
    fatalError("init(coder:) has not been implemented")
  }

  override func layoutSubviews() {
    if !isTracking, value != committed { value = committed }
    super.layoutSubviews()
  }

  override func accessibilityIncrement() { nudge(by: 1) }

  override func accessibilityDecrement() { nudge(by: -1) }

  private func nudge(by direction: Float) {
    value += direction * (step > 0 ? step : (maximumValue - minimumValue) / 10)
    commit()
  }

  private func commit() {
    let steps = step > 0 ? ((value - minimumValue) / step).rounded() * step + minimumValue : value
    let next = min(maximumValue, max(minimumValue, steps))
    value = next
    guard next != committed else { return }
    committed = next
    onCommit?(next)
  }
}
